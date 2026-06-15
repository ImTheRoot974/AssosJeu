import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import * as admin from 'firebase-admin';
import { defineSecret } from 'firebase-functions/params';
import { getMessaging } from 'firebase-admin/messaging';
import { FieldValue } from 'firebase-admin/firestore';

// Lazy-loaded heavy dependencies to avoid deployment timeout
let _XMLParser: typeof import('fast-xml-parser').XMLParser;
async function lazyXMLParser() {
  if (!_XMLParser) _XMLParser = (await import('fast-xml-parser')).XMLParser;
  return _XMLParser;
}

let _fetch: typeof import('undici').fetch;
async function lazyFetch() {
  if (!_fetch) _fetch = (await import('undici')).fetch;
  return _fetch;
}

let _cheerio: typeof import('cheerio');
async function lazyCheerio() {
  if (!_cheerio) _cheerio = await import('cheerio');
  return _cheerio;
}

admin.initializeApp();
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });
const bggToken = defineSecret('BGG_TOKEN');
const gameUpcKey = defineSecret('GAMEUPC_KEY');
let googleAccessTokenCache: { token: string; expiresAt: number } | null = null;

function normalizeEAN(ean: string): string {
  return (ean || '').replace(/\D+/g, '');
}

function getBggHeaders(): Record<string, string> {
  const token = bggToken.value() || process.env.BGG_TOKEN;
  const headers: Record<string, string> = { accept: 'application/xml' };
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

async function fetchBggXml(url: string): Promise<string> {
  const fetch = await lazyFetch();
  const res = await fetch(url, { headers: getBggHeaders() });
  if (!res.ok) {
    throw new Error(`BGG API error ${res.status}`);
  }
  return res.text();
}

function getGoogleProjectId(): string {
  const projectId =
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    admin.app().options.projectId;

  if (!projectId) throw new Error('Google Cloud project id introuvable');
  return projectId;
}

async function getGoogleAccessToken(): Promise<string> {
  if (googleAccessTokenCache && googleAccessTokenCache.expiresAt > Date.now() + 60_000) {
    return googleAccessTokenCache.token;
  }

  const fetch = await lazyFetch();
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } },
  );
  if (!res.ok) throw new Error(`Metadata token error ${res.status}`);

  const data = (await res.json()) as { access_token: string; expires_in: number };
  googleAccessTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return data.access_token;
}

async function callTranslationApi<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const projectId = getGoogleProjectId();
  const token = await getGoogleAccessToken();
  const fetch = await lazyFetch();
  const res = await fetch(
    `https://translation.googleapis.com/v3/projects/${projectId}/locations/global:${path}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Translation API error ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

async function translateEnglishDescriptionToFrench(
  description?: string,
): Promise<string | undefined> {
  const text = description?.trim();
  if (!text) return undefined;

  try {
    const detected = await callTranslationApi<{
      languages?: Array<{ languageCode?: string; confidence?: number }>;
    }>('detectLanguage', {
      content: text,
      mimeType: 'text/plain',
    });
    const language = detected.languages?.[0];
    if (language?.languageCode !== 'en') return text;

    const translated = await callTranslationApi<{
      translations?: Array<{ translatedText?: string }>;
    }>('translateText', {
      contents: [text],
      mimeType: 'text/plain',
      sourceLanguageCode: 'en',
      targetLanguageCode: 'fr',
    });

    return translated.translations?.[0]?.translatedText?.trim() || text;
  } catch (err) {
    logger.warn('Description translation skipped', { error: String(err) });
    return text;
  }
}

async function searchBGGByName(name: string): Promise<string | null> {
  const candidates = await searchBGGCandidatesByName(name, 1);
  return candidates[0]?.bggId ?? null;
}

async function fetchBGGThing(bggId: string) {
  const things = await fetchBGGThings([bggId], true);
  return things[0] || null;
}

async function fetchBGGThings(bggIds: string[], stats = false): Promise<any[]> {
  const ids = unique(bggIds.map((id) => String(id).trim()).filter(Boolean));
  if (!ids.length) return [];

  const url = `https://boardgamegeek.com/xmlapi2/thing?id=${ids.join(',')}&stats=${
    stats ? '1' : '0'
  }`;
  const xml = await fetchBggXml(url);
  const XMLParser = await lazyXMLParser();
  const parser = new XMLParser({ ignoreAttributes: false, cdataPropName: '_cdata' });
  const data = parser.parse(xml);
  const items = data?.items?.item;
  if (!items) return [];
  return Array.isArray(items) ? items : [items];
}

type GameCandidate = {
  bggId?: string;
  myLudoId?: string;
  title: string;
  year?: number;
  image?: string | null;
  confidence?: number;
  source: 'gameupc' | 'bgg' | 'myludo';
};

async function mapBGGToDoc(ean: string, bgg: any, ownerUid: string, includeTimestamps = true) {
  const names = bgg.name;
  const primary = (
    Array.isArray(names) ? names.find((n: any) => n['@_type'] === 'primary') : names
  )?.['@_value'];
  const title =
    cleanTitle(primary || (Array.isArray(names) ? names[0]['@_value'] : names?.['@_value'])) || '';
  const year = parseInt(bgg.yearpublished?.['@_value'] ?? '0', 10) || null;
  const minPlayers = parseInt(bgg.minplayers?.['@_value'] ?? '0', 10) || null;
  const maxPlayers = parseInt(bgg.maxplayers?.['@_value'] ?? '0', 10) || null;
  const playtime = parseInt(bgg.playingtime?.['@_value'] ?? '0', 10) || null;
  const minAge = parseInt(bgg.minage?.['@_value'] ?? '0', 10) || null;
  const image = bgg.image ?? null;
  const links = Array.isArray(bgg.link) ? bgg.link : bgg.link ? [bgg.link] : [];
  const designers = links
    .filter((l: any) => l['@_type'] === 'boardgamedesigner')
    .map((l: any) => l['@_value']);
  const publishers = links
    .filter((l: any) => l['@_type'] === 'boardgamepublisher')
    .map((l: any) => l['@_value']);

  const doc: any = {
    ownerUid,
    ean,
    bggId: String(bgg['@_id'] ?? ''),
    title,
    titleFr: title,
    description: await translateEnglishDescriptionToFrench(decodeHtmlEntities(bgg.description)),
    year,
    playersMin: minPlayers ?? undefined,
    playersMax: maxPlayers ?? undefined,
    age: minAge ? `${minAge}+` : undefined,
    playtime: playtime ? `${playtime} min` : undefined,
    authors: designers,
    designers,
    publishers,
    images: image ? [image] : undefined,
    coverUrl: image,
  };
  if (includeTimestamps) {
    doc.createdAt = FieldValue.serverTimestamp();
    doc.updatedAt = FieldValue.serverTimestamp();
  }
  return doc;
}

// --- Types (d'après ton retour Postman) ----------------------------
type GameUpcVersion = {
  version_id: number;
  name?: string;
  published?: string;
  language?: string; // "French", "Italian", ...
  language_id?: number; // 2187 = French (BGG), 2181 = English, etc.
  thumbnail_url?: string;
  image_url?: string;
  update_url?: string;
  confidence?: number;
};

type GameUpcBggInfo = {
  id: number; // <= bggId principal
  name?: string;
  published?: string;
  thumbnail_url?: string;
  image_url?: string;
  page_url?: string;
  data_url?: string;
  update_url?: string;
  version_status?: string; // "choose_from_versions" etc.
  confidence?: number;
  versions?: GameUpcVersion[];
};

type GameUpcResponse = {
  upc?: string;
  name?: string; // nom "générique" du produit
  searched_for?: string;
  bgg_info_status?: string; // "verified" ...
  bgg_info?: GameUpcBggInfo[];
};

// --- Résultat souhaité pour notre app ------------------------------
type EanResolved = {
  title: string;
  image?: string | null;
  bggId?: string | null;
  candidates?: GameCandidate[];
} | null;

// --- Utils ---------------------------------------------------------
function cleanTitle(t?: string | null): string | null {
  if (!t) return null;
  return decodeHtmlEntities(t).replace(/\s+/g, ' ').trim() || null;
}

function decodeHtmlEntities(value?: string | null): string {
  if (!value) return '';
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
  };

  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const isHex = entity[1]?.toLowerCase() === 'x';
      const code = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function getBggTitle(bgg: any): string {
  const names = bgg?.name;
  const primary = (
    Array.isArray(names) ? names.find((n: any) => n['@_type'] === 'primary') : names
  )?.['@_value'];
  return primary || (Array.isArray(names) ? names[0]?.['@_value'] : names?.['@_value']) || '';
}

function getBggYear(bgg: any): number | undefined {
  const year = parseInt(bgg?.yearpublished?.['@_value'] ?? '0', 10);
  return year || undefined;
}

function dedupeCandidates(candidates: GameCandidate[]): GameCandidate[] {
  const byKey = new Map<string, GameCandidate>();
  for (const candidate of candidates) {
    const key =
      (candidate.source === 'myludo' ? candidate.myLudoId : candidate.bggId) ||
      `${candidate.source}-${candidate.title}-${candidate.year ?? ''}`;
    const existing = byKey.get(key);
    if (!existing || (candidate.confidence ?? 0) > (existing.confidence ?? 0)) {
      byKey.set(key, candidate);
    }
  }
  return [...byKey.values()].slice(0, 10);
}

function pruneUndefined<T extends Record<string, any>>(obj: T): T {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      const arr = value
        .map((item) =>
          item && typeof item === 'object' && !Array.isArray(item) ? pruneUndefined(item) : item,
        )
        .filter((item) => item !== undefined);
      if (arr.length) out[key] = arr;
      continue;
    }
    if (value && typeof value === 'object' && !isFirestoreSentinel(value)) {
      out[key] = pruneUndefined(value);
      continue;
    }
    out[key] = value;
  }
  return out as T;
}

function isFirestoreSentinel(value: unknown): boolean {
  return !!value && typeof value === 'object' && /FieldValue/i.test(value.constructor?.name ?? '');
}

async function canManageCatalogUid(uid?: string): Promise<boolean> {
  if (!uid) return false;

  const user = await admin.auth().getUser(uid);
  const claims = user.customClaims ?? {};
  if (claims.admin === true || claims.catalogAdmin === true) return true;

  const adminDoc = await db.collection('catalogAdmins').doc(uid).get();
  return adminDoc.exists;
}

function stringOrUndefined(value: unknown): string | undefined {
  const text = String(value ?? '').trim();
  return text || undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === '' || value == null) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function stringArrayOrEmpty(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return unique(value.map((item) => String(item ?? '').trim()).filter(Boolean)).slice(0, 80);
}

function sanitizeCatalogPatch(input: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const requiredStringFields = ['title'];
  const clearableStringFields = ['titleFr', 'description', 'age', 'playtime', 'coverUrl', 'ean'];
  const numberFields = ['year', 'playersMin', 'playersMax'];
  const arrayFields = ['authors', 'designers', 'publishers', 'images', 'boxContents', 'url'];

  for (const field of requiredStringFields) {
    const value = stringOrUndefined(input[field]);
    if (value !== undefined) patch[field] = value;
  }

  for (const field of clearableStringFields) {
    if (!(field in input)) continue;
    const value = String(input[field] ?? '').trim();
    patch[field] = field === 'ean' ? normalizeEAN(value) : value;
  }

  for (const field of numberFields) {
    const value = numberOrUndefined(input[field]);
    if (value !== undefined) patch[field] = value;
  }

  for (const field of arrayFields) {
    const value = stringArrayOrEmpty(input[field]);
    if (value !== undefined) patch[field] = value;
  }

  return patch;
}

async function commitDeleteRefs(refs: FirebaseFirestore.DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 450) {
    const batch = db.batch();
    for (const ref of refs.slice(i, i + 450)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

async function docsByFieldIn(
  collectionName: string,
  field: string,
  values: string[],
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  for (let i = 0; i < values.length; i += 10) {
    const chunk = values.slice(i, i + 10);
    if (!chunk.length) continue;
    const snap = await db.collection(collectionName).where(field, 'in', chunk).get();
    docs.push(...snap.docs);
  }
  return docs;
}

async function findCatalogGameByEAN(ean: string, ownerUid: string): Promise<any | null> {
  const normalized = normalizeEAN(ean);
  if (!normalized) return null;

  return findCatalogGameById(normalized, ownerUid);
}

async function findCatalogGameById(catalogId: string, ownerUid: string): Promise<any | null> {
  const id = String(catalogId ?? '').trim();
  if (!id) return null;

  const snap = await db.collection('gameCatalog').doc(id).get();
  if (!snap.exists) return null;

  return buildPreviewFromCatalog(id, snap.data() ?? {}, ownerUid);
}

function buildPreviewFromCatalog(catalogId: string, catalog: any, ownerUid: string): any {
  const doc: any = {
    ...catalog,
    ownerUid,
    catalogId,
  };
  delete doc.catalogUpdatedAt;

  return pruneUndefined(doc);
}

async function saveCatalogGame(
  catalogId: string,
  doc: any,
  source: string,
): Promise<string | null> {
  const id = String(catalogId ?? '').trim();
  if (!id || !doc?.title) return null;
  const catalogRef = db.collection('gameCatalog').doc(id);
  const existing = await catalogRef.get();
  if (existing.exists) return id;

  const rest = { ...doc };
  delete rest.ownerUid;
  delete rest.createdAt;
  delete rest.updatedAt;
  delete rest.id;
  delete rest.catalogId;

  const payload = pruneUndefined({
    ...rest,
    catalogId: id,
    catalogSource: source,
    catalogUpdatedAt: FieldValue.serverTimestamp(),
  });

  try {
    await catalogRef.create(payload);
  } catch (err: any) {
    if (err?.code === 6 || String(err?.message ?? '').includes('ALREADY_EXISTS')) return id;
    throw err;
  }

  return id;
}

function catalogIdForMyLudo(myLudoId: string): string {
  return `myludo_${String(myLudoId).trim()}`;
}

function catalogIdForBgg(bggId: string): string {
  return `bgg_${String(bggId).trim()}`;
}

async function findExistingGameByCatalogId(ownerUid: string, catalogId: string) {
  const dup = await db
    .collection('games')
    .where('ownerUid', '==', ownerUid)
    .where('catalogId', '==', catalogId)
    .limit(1)
    .get();

  return dup.empty ? null : { id: dup.docs[0].id, ...dup.docs[0].data() };
}

async function addUserGameFromCatalog(ownerUid: string, catalogPreview: any) {
  const catalogId = String(catalogPreview?.catalogId ?? '').trim();
  if (!catalogId) throw new Error('catalogId manquant');

  const existing = await findExistingGameByCatalogId(ownerUid, catalogId);
  if (existing) return existing;

  const ref = await db.collection('games').add(
    pruneUndefined({
      ownerUid,
      catalogId,
      ean: normalizeEAN(catalogPreview.ean ?? ''),
      favorite: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }),
  );

  return { id: ref.id, ...catalogPreview, ownerUid, favorite: false };
}

function mapBggThingToCandidate(bgg: any, source: 'gameupc' | 'bgg'): GameCandidate | null {
  const bggId = String(bgg?.['@_id'] ?? '');
  const title = cleanTitle(getBggTitle(bgg));
  if (!bggId || !title) return null;
  return {
    bggId,
    title,
    year: getBggYear(bgg),
    image: bgg.image ?? bgg.thumbnail ?? null,
    source,
  };
}

type MyLudoSession = {
  csrf: string;
  cookie: string;
};

type MyLudoSearchItem = {
  id?: string;
  code?: string;
  title?: string;
  subtitle?: string;
  edition?: number | string;
  image?: Record<string, string | undefined>;
};

type MyLudoGame = MyLudoSearchItem & {
  age?: string;
  age_min?: string;
  barcodes?: string[];
  content?: string;
  description?: string;
  players_min?: string;
  players_max?: string;
  time_min?: string;
  time_max?: string;
  duration?: number | string;
  images?: Array<{ image?: Record<string, string | undefined> }>;
  people?: Record<string, { title?: string; roles?: string[] }>;
};

function asArray<T>(value: T[] | T | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOrUndefined(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return undefined;
  return undefined;
}

async function createMyLudoSession(): Promise<MyLudoSession | null> {
  try {
    const fetch = await lazyFetch();
    const res = await fetch('https://www.myludo.fr/', {
      headers: { accept: 'text/html', 'user-agent': defaultCrawlerUserAgent() },
    });
    if (!res.ok) return null;

    const html = await res.text();
    const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? '';
    const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    if (!csrf || !cookie) return null;

    return { csrf, cookie };
  } catch (err) {
    logger.warn('MyLudo session unavailable', { error: String(err) });
    return null;
  }
}

function defaultCrawlerUserAgent(): string {
  return 'Mozilla/5.0 (compatible; LudoBox/1.0; +https://ludobox.app)';
}

async function fetchMyLudoJson<T>(
  session: MyLudoSession,
  path: string,
  params: URLSearchParams,
  referer = 'https://www.myludo.fr/',
): Promise<T | null> {
  try {
    const fetch = await lazyFetch();
    const res = await fetch(`https://www.myludo.fr/${path}?${params.toString()}`, {
      headers: {
        accept: 'application/json',
        cookie: session.cookie,
        referer,
        'user-agent': defaultCrawlerUserAgent(),
        'x-csrf-token': session.csrf,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    logger.warn('MyLudo request failed', { path, error: String(err) });
    return null;
  }
}

function getMyLudoImage(item?: MyLudoSearchItem | MyLudoGame | null): string | null {
  return item?.image?.jpg || item?.image?.S300 || item?.image?.S160 || item?.image?.S80 || null;
}

function getMyLudoUrl(game: MyLudoSearchItem | MyLudoGame): string | undefined {
  if (!game.id || !game.code) return undefined;
  return `https://www.myludo.fr/#!/game/${game.code}-${game.id}`;
}

function mapMyLudoCandidate(item: MyLudoSearchItem): GameCandidate | null {
  const myLudoId = String(item.id ?? '').trim();
  const title = cleanTitle(item.title);
  if (!myLudoId || !title) return null;

  const year =
    typeof item.edition === 'number'
      ? item.edition
      : parseInt(String(item.edition ?? ''), 10) || undefined;

  return {
    myLudoId,
    title,
    year,
    image: getMyLudoImage(item),
    source: 'myludo',
  };
}

async function searchMyLudoCandidatesByName(name: string, limit = 8): Promise<GameCandidate[]> {
  const q = cleanTitle(name);
  if (!q) return [];

  const session = await createMyLudoSession();
  if (!session) return [];

  const data = await fetchMyLudoJson<{ list?: MyLudoSearchItem[] }>(
    session,
    'views/search/datas.php',
    new URLSearchParams({
      type: 'search',
      tab: 'games',
      words: q,
      page: '1',
      order: 'bymagic',
    }),
  );

  return (data?.list ?? [])
    .slice(0, limit)
    .map(mapMyLudoCandidate)
    .filter((candidate): candidate is GameCandidate => !!candidate);
}

async function fetchMyLudoGameById(myLudoId: string): Promise<MyLudoGame | null> {
  const id = String(myLudoId ?? '').trim();
  if (!id) return null;

  const session = await createMyLudoSession();
  if (!session) return null;

  const game = await fetchMyLudoJson<MyLudoGame>(
    session,
    'views/game/datas.php',
    new URLSearchParams({ type: 'game', id }),
  );
  if (!game) return null;

  const info = await fetchMyLudoJson<Partial<MyLudoGame>>(
    session,
    'views/game/datas.php',
    new URLSearchParams({ type: 'info', id }),
    game.code ? `https://www.myludo.fr/#!/game/${game.code}-${id}` : 'https://www.myludo.fr/',
  );
  return { ...game, ...(info ?? {}) };
}

async function fetchMyLudoGameByEAN(ean: string): Promise<MyLudoGame | null> {
  const normalized = normalizeEAN(ean);
  if (!normalized) return null;

  const session = await createMyLudoSession();
  if (!session) return null;

  const data = await fetchMyLudoJson<{ success?: boolean; link?: string }>(
    session,
    'views/search/datas.php',
    new URLSearchParams({ type: 'barcode', link: '1', code: normalized }),
  );
  const id = data?.success ? data.link?.match(/-(\d+)$/)?.[1] : null;
  return id ? fetchMyLudoGameById(id) : null;
}

async function mapMyLudoToDoc(
  game: MyLudoGame,
  ean: string,
  ownerUid: string,
  includeTimestamps = true,
) {
  const images = unique(
    [
      getMyLudoImage(game),
      ...asArray(game.images).map((media) => media.image?.jpg || media.image?.jpg360),
    ].filter((url): url is string => !!url),
  );

  const playersMin = parseInt(String(game.players_min ?? ''), 10) || undefined;
  const playersMax = parseInt(String(game.players_max ?? ''), 10) || playersMin;
  const timeMin = parseInt(String(game.time_min ?? ''), 10) || undefined;
  const timeMax = parseInt(String(game.time_max ?? ''), 10) || timeMin;
  const year =
    typeof game.edition === 'number'
      ? game.edition
      : parseInt(String(game.edition ?? ''), 10) || undefined;
  const age = game.age || (game.age_min ? `${game.age_min}+` : undefined);
  const people = mapMyLudoPeople(game.people);
  const description = await htmlToPlainText(game.description);
  const boxContents = await htmlToListItems(game.content);
  const normalizedEan = normalizeEAN(ean) || normalizeEAN(asArray(game.barcodes)[0] ?? '');

  const doc: any = {
    ownerUid,
    ean: normalizedEan || undefined,
    title: cleanTitle(game.title) ?? 'Jeu',
    titleFr: cleanTitle(game.title) ?? undefined,
    year,
    playersMin,
    playersMax,
    age,
    playtime:
      timeMin && timeMax && timeMin !== timeMax
        ? `${timeMin}-${timeMax} min`
        : timeMin
          ? `${timeMin} min`
          : undefined,
    description,
    boxContents: boxContents.length ? boxContents : undefined,
    authors: people.authors.length ? people.authors : undefined,
    designers: people.designers.length ? people.designers : undefined,
    publishers: people.publishers.length ? people.publishers : undefined,
    images: images.length ? images : undefined,
    coverUrl: images[0],
    myLudoId: game.id ? String(game.id) : undefined,
    url: getMyLudoUrl(game) ? [getMyLudoUrl(game)] : undefined,
  };

  if (includeTimestamps) {
    doc.createdAt = FieldValue.serverTimestamp();
    doc.updatedAt = FieldValue.serverTimestamp();
  }
  return pruneUndefined(doc);
}

async function htmlToPlainText(html?: unknown): Promise<string | undefined> {
  const value = textOrUndefined(html)?.trim();
  if (!value) return undefined;
  const cheerio = await lazyCheerio();
  const $ = cheerio.load(`<div>${value}</div>`);
  const text = $('div').first().text();
  return (
    text
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || undefined
  );
}

async function htmlToListItems(html?: unknown): Promise<string[]> {
  const value = textOrUndefined(html)?.trim();
  if (!value) return [];

  const cheerio = await lazyCheerio();
  const $ = cheerio.load(`<div>${value}</div>`);
  const items = $('li')
    .toArray()
    .map((li) =>
      $(li)
        .text()
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  if (items.length) return unique(items);

  $('br').replaceWith('\n');
  $('p, div').append('\n');
  const text = $.root()
    .text()
    .replace(/\u00a0/g, ' ');
  return unique(
    text
      .split(/\n|•/g)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean),
  );
}

function mapMyLudoPeople(people?: MyLudoGame['people']): {
  authors: string[];
  designers: string[];
  publishers: string[];
} {
  const authors: string[] = [];
  const designers: string[] = [];
  const publishers: string[] = [];

  for (const [fallbackName, person] of Object.entries(people ?? {})) {
    if (!person || typeof person !== 'object') continue;
    const name = cleanTitle(textOrUndefined(person.title) || fallbackName);
    if (!name) continue;

    const roles = asArray(person.roles);
    for (const role of roles) {
      const roleText = textOrUndefined(role);
      if (!roleText) continue;

      const normalized = roleText
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

      if (normalized.includes('auteur')) authors.push(name);
      if (
        normalized.includes('illustrateur') ||
        normalized.includes('graphiste') ||
        normalized.includes('artiste')
      ) {
        designers.push(name);
      }
      if (normalized.includes('editeur')) publishers.push(name);
    }
  }

  return {
    authors: unique(authors),
    designers: unique(designers),
    publishers: unique(publishers),
  };
}

async function searchBGGCandidatesByName(name: string, limit = 8): Promise<GameCandidate[]> {
  const q = cleanTitle(name);
  if (!q) return [];

  const url = `https://boardgamegeek.com/xmlapi2/search?query=${encodeURIComponent(
    q,
  )}&type=boardgame,boardgameexpansion`;
  const xml = await fetchBggXml(url);
  const XMLParser = await lazyXMLParser();
  const parser = new XMLParser({ ignoreAttributes: false });
  const data = parser.parse(xml);
  const itemsRaw = data?.items?.item;
  const items = itemsRaw ? (Array.isArray(itemsRaw) ? itemsRaw : [itemsRaw]) : [];
  const ids = items
    .map((item: any) => String(item?.['@_id'] ?? ''))
    .filter(Boolean)
    .slice(0, limit);

  const things = await fetchBGGThings(ids, false);
  const byId = new Map(things.map((thing) => [String(thing?.['@_id'] ?? ''), thing]));
  return ids
    .map((id) => {
      const thing = byId.get(id);
      if (thing) return mapBggThingToCandidate(thing, 'bgg');

      const item = items.find((it: any) => String(it?.['@_id'] ?? '') === id);
      const title = cleanTitle(
        Array.isArray(item?.name) ? item.name[0]?.['@_value'] : item?.name?.['@_value'],
      );
      if (!title) return null;
      const year = parseInt(item?.yearpublished?.['@_value'] ?? '0', 10) || undefined;
      return { bggId: id, title, year, source: 'bgg' as const };
    })
    .filter((candidate): candidate is GameCandidate => !!candidate);
}

function pickBestVersion(versions: GameUpcVersion[] | undefined): GameUpcVersion | null {
  if (!versions?.length) return null;
  // 1) Priorité FR, sinon EN, sinon meilleure confiance
  const byLang = (id?: number) => versions.find((v) => v.language_id === id) || null;
  return (
    byLang(2187) || // French
    byLang(2181) || // English
    versions.slice().sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0] ||
    null
  );
}

function pickBestBggInfo(arr: GameUpcBggInfo[] | undefined): {
  bggId: number | null;
  title: string | null;
  image: string | null;
} {
  if (!arr?.length) return { bggId: null, title: null, image: null };

  // Trie par confiance décroissante
  const sorted = arr.slice().sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
  for (const item of sorted) {
    const baseTitle = cleanTitle(item.name);
    const baseImg = item.image_url || item.thumbnail_url || null;
    const bggId = item.id ?? null;

    // Si l’API demande de choisir une version, on tente d’en sélectionner une "pertinente"
    if (item.version_status === 'choose_from_versions') {
      const bestVersion = pickBestVersion(item.versions);
      if (bestVersion) {
        const vTitle = cleanTitle(bestVersion.name) ?? baseTitle;
        const vImg = bestVersion.image_url || bestVersion.thumbnail_url || baseImg;
        return { bggId, title: vTitle ?? baseTitle ?? null, image: vImg ?? baseImg };
      }
    }

    // Sinon, on prend l’item tel quel
    if (bggId) return { bggId, title: baseTitle, image: baseImg };
  }

  // Fallback: premier élément même si pas d’id (peu probable)
  const first = sorted[0];
  return {
    bggId: first?.id ?? null,
    title: cleanTitle(first?.name),
    image: first?.image_url || first?.thumbnail_url || null,
  };
}

// --- Provider GameUPC ----------------------------------------------
async function resolveNameFromEAN(eanRaw: string): Promise<EanResolved> {
  const ean = normalizeEAN(eanRaw);
  if (!ean) return null;

  try {
    const apiKey = gameUpcKey.value() || process.env.GAMEUPC_KEY || '';
    if (!apiKey) return null;
    const url = `https://api.gameupc.com/test/upc/${encodeURIComponent(ean)}`;
    const fetch = await lazyFetch();
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'x-api-key': apiKey },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GameUpcResponse;
    const candidates: GameCandidate[] = [];

    // 1) Si on a des infos BGG vérifiées / avec confiance
    if (data?.bgg_info?.length) {
      for (const item of data.bgg_info) {
        const bggId = item.id ? String(item.id) : '';
        const baseTitle = cleanTitle(item.name) ?? cleanTitle(data.name);
        if (!bggId || !baseTitle) continue;

        candidates.push({
          bggId,
          title: baseTitle,
          image: item.image_url || item.thumbnail_url || null,
          confidence: item.confidence,
          source: 'gameupc',
        });

        for (const version of item.versions ?? []) {
          const title = cleanTitle(version.name) ?? baseTitle;
          candidates.push({
            bggId,
            title,
            image: version.image_url || version.thumbnail_url || item.image_url || null,
            confidence: version.confidence ?? item.confidence,
            source: 'gameupc',
          });
        }
      }

      const picked = pickBestBggInfo(data.bgg_info);
      const titleFromBgg = picked.title;
      const imageFromBgg = picked.image;
      const bggId = picked.bggId ? String(picked.bggId) : null;

      // Titre final : BGG > fallback "name" produit > null
      const title = cleanTitle(titleFromBgg) ?? cleanTitle(data.name);
      if (title) {
        const searchCandidates =
          candidates.length <= 1 ? await searchBGGCandidatesByName(title, 6) : [];
        return {
          title,
          image: imageFromBgg ?? null,
          bggId,
          candidates: dedupeCandidates([...candidates, ...searchCandidates]),
        };
      }
    }

    // 2) Sans bgg_info exploitable : on tente au moins le name du produit
    const fallbackTitle = cleanTitle(data?.name);
    if (fallbackTitle) {
      return {
        title: fallbackTitle,
        image: null,
        bggId: null,
        candidates: await searchBGGCandidatesByName(fallbackTitle, 8),
      };
    }

    return null;
  } catch {
    return null;
  }
}

async function findExistingGameByEAN(ownerUid: string, ean: string) {
  const catalog = await findCatalogGameByEAN(ean, ownerUid);
  if (catalog?.catalogId) {
    const existingByCatalog = await findExistingGameByCatalogId(ownerUid, catalog.catalogId);
    if (existingByCatalog) return existingByCatalog;
  }

  const dup = await db
    .collection('games')
    .where('ownerUid', '==', ownerUid)
    .where('ean', '==', ean)
    .limit(1)
    .get();

  return dup.empty ? null : { id: dup.docs[0].id, ...dup.docs[0].data() };
}

async function buildCatalogPreviewFromBGG(ean: string, ownerUid: string, bggId: string) {
  const catalogId = normalizeEAN(ean) || catalogIdForBgg(bggId);
  const existingCatalog = await findCatalogGameById(catalogId, ownerUid);
  if (existingCatalog) return existingCatalog;

  const bgg = await fetchBGGThing(bggId);
  if (!bgg) throw new Error(`BGG ${bggId} introuvable`);
  const doc = await mapBGGToDoc(ean, bgg, ownerUid, false);
  await saveCatalogGame(catalogId, { ...doc, catalogId }, 'bgg');
  return buildPreviewFromCatalog(catalogId, doc, ownerUid);
}

async function buildGameDocFromEAN(ean: string, ownerUid: string) {
  const catalogGame = await findCatalogGameByEAN(ean, ownerUid);
  if (catalogGame) return { doc: catalogGame, candidates: [] };

  const myLudoGame = await fetchMyLudoGameByEAN(ean);
  if (myLudoGame) {
    const catalogId = normalizeEAN(ean) || catalogIdForMyLudo(myLudoGame.id ?? '');
    const doc = await mapMyLudoToDoc(myLudoGame, ean, ownerUid, false);
    await saveCatalogGame(catalogId, { ...doc, catalogId }, 'myludo');
    return { doc: buildPreviewFromCatalog(catalogId, doc, ownerUid), candidates: [] };
  }

  const base = await resolveNameFromEAN(ean);

  let title = base?.title ?? null;
  let bggId: string | null = base?.bggId ?? null;
  const coverUrl: string | null = base?.image ?? null;

  // Si pas d’ID BGG mais on a un titre → fallback recherche BGG par nom
  if (!bggId && title) {
    bggId = await searchBGGByName(title);
  }

  // Si malgré tout on n’a aucun titre → on garde un placeholder
  if (!title) title = 'Jeu (à compléter)';

  let doc: any = {
    ownerUid,
    ean,
    bggId: bggId ?? null,
    title,
    coverUrl,
    images: coverUrl ? [coverUrl] : undefined,
  };
  if (bggId) {
    doc = await buildCatalogPreviewFromBGG(ean, ownerUid, bggId);
  } else {
    const catalogId = normalizeEAN(ean);
    await saveCatalogGame(catalogId, { ...doc, catalogId }, 'gameupc');
    doc = buildPreviewFromCatalog(catalogId, doc, ownerUid);
  }

  return { doc, candidates: base?.candidates ?? [] };
}

export const previewGameByEAN = onCall(
  {
    secrets: [bggToken, gameUpcKey],
    region: 'europe-west1',
    timeoutSeconds: 120,
    memory: '512MiB',
    invoker: 'public',
  },
  async (request) => {
    const ean = normalizeEAN((request.data as { ean: string }).ean);
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!ean) throw new HttpsError('invalid-argument', 'EAN manquant.');

    const existing = await findExistingGameByEAN(uid, ean);
    if (existing) return { existingId: existing.id, game: existing };

    const { doc: game, candidates } = await buildGameDocFromEAN(ean, uid);
    return {
      game,
      candidates,
      needsChoice: candidates.length > 1,
    };
  },
);

export const previewGameByBGG = onCall(
  {
    secrets: [bggToken],
    region: 'europe-west1',
    timeoutSeconds: 120,
    memory: '512MiB',
    invoker: 'public',
  },
  async (request) => {
    const ean = normalizeEAN((request.data as { ean?: string }).ean ?? '');
    const bggId = String((request.data as { bggId?: string }).bggId ?? '').trim();
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!bggId) throw new HttpsError('invalid-argument', 'BGG ID manquant.');

    const game = await buildCatalogPreviewFromBGG(ean, uid, bggId);
    return { game };
  },
);

export const previewGameByMyLudo = onCall(
  { region: 'europe-west1', timeoutSeconds: 120, memory: '512MiB', invoker: 'public' },
  async (request) => {
    const ean = normalizeEAN((request.data as { ean?: string }).ean ?? '');
    const myLudoId = String((request.data as { myLudoId?: string }).myLudoId ?? '').trim();
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!myLudoId) throw new HttpsError('invalid-argument', 'MyLudo ID manquant.');

    const catalogId = normalizeEAN(ean) || catalogIdForMyLudo(myLudoId);
    const existingCatalog = await findCatalogGameById(catalogId, uid);
    if (existingCatalog) return { game: existingCatalog };

    const myLudoGame = await fetchMyLudoGameById(myLudoId);
    if (!myLudoGame) throw new HttpsError('not-found', 'Jeu MyLudo introuvable.');

    const catalogDoc = await mapMyLudoToDoc(myLudoGame, ean, uid, false);
    await saveCatalogGame(catalogId, { ...catalogDoc, catalogId }, 'myludo');
    return { game: buildPreviewFromCatalog(catalogId, catalogDoc, uid) };
  },
);

export const searchGameCandidates = onCall(
  {
    secrets: [bggToken],
    region: 'europe-west1',
    timeoutSeconds: 120,
    memory: '512MiB',
    invoker: 'public',
  },
  async (request) => {
    const query = cleanTitle(String((request.data as { query?: string }).query ?? ''));
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Login requis.');
    }
    if (!query) throw new HttpsError('invalid-argument', 'Recherche manquante.');

    const myLudoCandidates = await searchMyLudoCandidatesByName(query, 6);
    const bggCandidates = await searchBGGCandidatesByName(query, 8);
    return { candidates: dedupeCandidates([...myLudoCandidates, ...bggCandidates]).slice(0, 10) };
  },
);

export const canManageCatalog = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    return { canManage: await canManageCatalogUid(uid) };
  },
);

function profileDisplayName(
  profile: FirebaseFirestore.DocumentData | undefined,
  fallback: string,
): string {
  const displayName = String(profile?.displayName ?? '').trim();
  if (displayName) return displayName;
  const email = String(profile?.email ?? '').trim();
  return email ? email.split('@')[0] : fallback;
}

export const addFriendByUid = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');

    const friendUid = String((request.data as { friendUid?: string }).friendUid ?? '').trim();
    if (!friendUid) throw new HttpsError('invalid-argument', 'Code ami invalide.');
    if (friendUid === uid) {
      throw new HttpsError('invalid-argument', "Tu ne peux pas t'ajouter toi-meme.");
    }

    const [meSnap, friendSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('users').doc(friendUid).get(),
    ]);
    if (!meSnap.exists) {
      throw new HttpsError('failed-precondition', 'Profil utilisateur introuvable.');
    }
    if (!friendSnap.exists) {
      throw new HttpsError('not-found', 'Aucun utilisateur LudoBox ne correspond a ce code ami.');
    }

    const [a, b] = [uid, friendUid].sort();
    const friendshipRef = db.collection('friendships').doc(`${a}_${b}`);
    const friendshipSnap = await friendshipRef.get();
    if (friendshipSnap.exists) return { ok: true, status: 'already-friends' };

    const inverseRequestRef = db.collection('friendRequests').doc(`${friendUid}_${uid}`);
    const inverseRequestSnap = await inverseRequestRef.get();
    if (inverseRequestSnap.exists && inverseRequestSnap.get('status') === 'pending') {
      await db.runTransaction(async (tx) => {
        tx.set(
          friendshipRef,
          {
            users: [a, b],
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        tx.update(inverseRequestRef, {
          status: 'accepted',
          respondedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      await sendPushToUser(
        friendUid,
        "Demande d'ami acceptee",
        `${profileDisplayName(meSnap.data(), 'Un utilisateur')} a accepte ta demande d'ami.`,
        '/profile',
      );
      return { ok: true, status: 'accepted' };
    }

    const requestRef = db.collection('friendRequests').doc(`${uid}_${friendUid}`);
    const requestSnap = await requestRef.get();
    if (requestSnap.exists && requestSnap.get('status') === 'pending') {
      return { ok: true, status: 'pending' };
    }

    await requestRef.set(
      pruneUndefined({
        fromUid: uid,
        toUid: friendUid,
        users: [uid, friendUid],
        status: 'pending',
        createdAt: requestSnap.exists ? requestSnap.get('createdAt') : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }),
      { merge: true },
    );
    await sendPushToUser(
      friendUid,
      "Nouvelle demande d'ami",
      `${profileDisplayName(meSnap.data(), 'Un utilisateur')} souhaite t'ajouter sur LudoBox.`,
      '/profile',
    );

    return { ok: true, status: 'pending' };
  },
);

export const acceptFriendRequest = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');

    const requestId = String((request.data as { requestId?: string }).requestId ?? '').trim();
    if (!requestId) throw new HttpsError('invalid-argument', 'Demande manquante.');

    const requestRef = db.collection('friendRequests').doc(requestId);
    const requestSnap = await requestRef.get();
    if (!requestSnap.exists) throw new HttpsError('not-found', 'Demande introuvable.');

    const reqData = requestSnap.data() ?? {};
    if (reqData.toUid !== uid) {
      throw new HttpsError('permission-denied', "Cette demande ne t'est pas destinee.");
    }
    if (reqData.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'Cette demande a deja ete traitee.');
    }

    const fromUid = String(reqData.fromUid ?? '').trim();
    const [a, b] = [uid, fromUid].sort();
    const friendshipRef = db.collection('friendships').doc(`${a}_${b}`);

    await db.runTransaction(async (tx) => {
      tx.set(
        friendshipRef,
        {
          users: [a, b],
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      tx.update(requestRef, {
        status: 'accepted',
        respondedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    const meSnap = await db.collection('users').doc(uid).get();
    await sendPushToUser(
      fromUid,
      "Demande d'ami acceptee",
      `${profileDisplayName(meSnap.data(), 'Un utilisateur')} a accepte ta demande d'ami.`,
      '/profile',
    );

    return { ok: true };
  },
);

export const declineFriendRequest = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');

    const requestId = String((request.data as { requestId?: string }).requestId ?? '').trim();
    if (!requestId) throw new HttpsError('invalid-argument', 'Demande manquante.');

    const requestRef = db.collection('friendRequests').doc(requestId);
    const requestSnap = await requestRef.get();
    if (!requestSnap.exists) throw new HttpsError('not-found', 'Demande introuvable.');

    const reqData = requestSnap.data() ?? {};
    if (reqData.toUid !== uid) {
      throw new HttpsError('permission-denied', "Cette demande ne t'est pas destinee.");
    }
    if (reqData.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'Cette demande a deja ete traitee.');
    }

    await requestRef.update({
      status: 'declined',
      respondedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const meSnap = await db.collection('users').doc(uid).get();
    await sendPushToUser(
      String(reqData.fromUid ?? ''),
      "Demande d'ami refusee",
      `${profileDisplayName(meSnap.data(), 'Un utilisateur')} a refuse ta demande d'ami.`,
      '/',
    );

    return { ok: true };
  },
);

export const updateCatalogGame = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!(await canManageCatalogUid(uid))) {
      throw new HttpsError('permission-denied', 'Droit admin requis.');
    }

    const catalogId = String((request.data as { catalogId?: string }).catalogId ?? '').trim();
    const rawPatch = ((request.data as { patch?: Record<string, unknown> }).patch ?? {}) as Record<
      string,
      unknown
    >;
    if (!catalogId) throw new HttpsError('invalid-argument', 'Catalogue manquant.');

    const patch = sanitizeCatalogPatch(rawPatch);
    if (!Object.keys(patch).length) {
      throw new HttpsError('invalid-argument', 'Aucune modification a enregistrer.');
    }

    await db
      .collection('gameCatalog')
      .doc(catalogId)
      .set(
        pruneUndefined({
          ...patch,
          catalogUpdatedAt: FieldValue.serverTimestamp(),
          catalogEditedBy: uid,
        }),
        { merge: true },
      );

    return { ok: true };
  },
);

export const createCatalogGame = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!(await canManageCatalogUid(uid))) {
      throw new HttpsError('permission-denied', 'Droit admin requis.');
    }

    const rawPatch = ((request.data as { patch?: Record<string, unknown> }).patch ?? {}) as Record<
      string,
      unknown
    >;
    const patch = sanitizeCatalogPatch(rawPatch);
    if (!stringOrUndefined(patch.title)) {
      throw new HttpsError('invalid-argument', 'Titre requis.');
    }

    const ean = normalizeEAN(String(patch.ean ?? ''));
    const catalogId = ean || `manual_${db.collection('gameCatalog').doc().id}`;
    const ref = db.collection('gameCatalog').doc(catalogId);
    const existing = await ref.get();
    if (existing.exists) {
      throw new HttpsError('already-exists', 'Cette fiche catalogue existe deja.');
    }

    await ref.set(
      pruneUndefined({
        ...patch,
        ean: ean || undefined,
        catalogId,
        catalogSource: 'manual',
        catalogUpdatedAt: FieldValue.serverTimestamp(),
        catalogCreatedAt: FieldValue.serverTimestamp(),
        catalogEditedBy: uid,
      }),
    );

    return { catalogId };
  },
);

export const deleteCatalogGame = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!(await canManageCatalogUid(uid))) {
      throw new HttpsError('permission-denied', 'Droit admin requis.');
    }

    const catalogId = String((request.data as { catalogId?: string }).catalogId ?? '').trim();
    if (!catalogId) throw new HttpsError('invalid-argument', 'Catalogue manquant.');

    const catalogRef = db.collection('gameCatalog').doc(catalogId);
    const catalogSnap = await catalogRef.get();
    if (!catalogSnap.exists) {
      throw new HttpsError('not-found', 'Fiche catalogue introuvable.');
    }

    const gameSnap = await db.collection('games').where('catalogId', '==', catalogId).get();
    const gameDocs = gameSnap.docs;
    const gameIds = gameDocs.map((docSnap) => docSnap.id);
    const loanDocs = gameIds.length ? await docsByFieldIn('loans', 'gameId', gameIds) : [];
    const activeLoanDocs = gameIds.length
      ? await docsByFieldIn('activeLoans', 'gameId', gameIds)
      : [];

    await commitDeleteRefs([
      ...loanDocs.map((docSnap) => docSnap.ref),
      ...activeLoanDocs.map((docSnap) => docSnap.ref),
      ...gameDocs.map((docSnap) => docSnap.ref),
      catalogRef,
    ]);

    return {
      ok: true,
      deleted: {
        catalog: 1,
        games: gameDocs.length,
        loans: loanDocs.length,
        activeLoans: activeLoanDocs.length,
      },
    };
  },
);

export const deleteUserGame = onCall(
  { region: 'europe-west1', invoker: 'public' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');

    const gameId = String((request.data as { gameId?: string }).gameId ?? '').trim();
    if (!gameId) throw new HttpsError('invalid-argument', 'Jeu manquant.');

    const gameRef = db.collection('games').doc(gameId);
    const gameSnap = await gameRef.get();
    if (!gameSnap.exists) {
      throw new HttpsError('not-found', 'Jeu introuvable.');
    }

    const game = gameSnap.data() ?? {};
    if (game.ownerUid !== uid) {
      throw new HttpsError('permission-denied', "Ce jeu n'appartient pas a cet utilisateur.");
    }

    const [loanSnap, activeLoanSnap] = await Promise.all([
      db.collection('loans').where('gameId', '==', gameId).get(),
      db.collection('activeLoans').where('gameId', '==', gameId).get(),
    ]);

    await commitDeleteRefs([
      ...loanSnap.docs.map((docSnap) => docSnap.ref),
      ...activeLoanSnap.docs.map((docSnap) => docSnap.ref),
      gameRef,
    ]);

    return {
      ok: true,
      deleted: {
        games: 1,
        loans: loanSnap.docs.length,
        activeLoans: activeLoanSnap.docs.length,
      },
    };
  },
);

// Add game by EAN (Callable)
export const addGameByEAN = onCall(
  {
    secrets: [bggToken, gameUpcKey],
    region: 'europe-west1',
    timeoutSeconds: 120,
    memory: '512MiB',
    invoker: 'public',
  },
  async (request) => {
    const ean = normalizeEAN((request.data as { ean: string }).ean);
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Login requis.');
    if (!ean) throw new HttpsError('invalid-argument', 'EAN manquant.');

    const existing = await findExistingGameByEAN(uid, ean);
    if (existing) return existing;

    const { doc } = await buildGameDocFromEAN(ean, uid);
    return addUserGameFromCatalog(uid, doc);
  },
);

// Push helper
async function sendPushToUser(uid: string, title: string, body: string, route = '/') {
  const userRef = db.collection('users').doc(uid);
  const snap = await userRef.get();
  const tokens: string[] = snap.get('fcmTokens') || [];
  if (!tokens.length) return;
  const link = publicAppUrl(route);

  // Important: payload data-only.
  // Sur Android Chrome / PWA installee, un payload contenant "notification"
  // est intercepte par Chrome et ouvre le lien dans le navigateur, sans
  // declencher notre service worker. Avec un payload data-only, le SW
  // recoit l'event "push", affiche la notification lui-meme et controle
  // entierement le comportement au clic (ouverture dans la PWA).
  const result = await getMessaging().sendEachForMulticast({
    tokens,
    data: {
      title,
      body,
      route,
      link,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-72x72.png',
    },
    webpush: {
      headers: {
        // High priority pour que Chrome reveille le SW immediatement.
        Urgency: 'high',
      },
      fcmOptions: { link },
    },
    android: {
      priority: 'high',
    },
  });

  const invalidTokens = result.responses
    .map((response, index) => (response.success ? null : tokens[index]))
    .filter((token): token is string => !!token);
  if (invalidTokens.length) {
    await userRef.update({ fcmTokens: FieldValue.arrayRemove(...invalidTokens) });
  }
}

function publicAppUrl(route = '/'): string {
  const baseUrl =
    String(process.env.APP_URL ?? '').trim() || `https://${getGoogleProjectId()}.web.app`;
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedRoute = `/${String(route || '/').replace(/^\/+/, '')}`;
  return `${normalizedBase}${normalizedRoute}`;
}

// Loan reminders (scheduled daily at 08:00 Europe/Paris)
export const remindLoans = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'Europe/Paris', region: 'europe-west1' },
  async () => {
    const now = admin.firestore.Timestamp.now();
    const inTwoDays = admin.firestore.Timestamp.fromMillis(
      now.toMillis() + 2 * 24 * 60 * 60 * 1000,
    );

    const q = await db
      .collection('loans')
      .where('status', '==', 'ongoing')
      .where('dueDate', '<=', inTwoDays)
      .get();

    for (const d of q.docs) {
      const loan = d.data();
      const title = 'Rappel de prêt';
      const body = `« ${loan.gameTitle ?? 'Un jeu'} » doit bientôt être rendu par ${
        loan.friendName ?? 'ton ami'
      }.`;
      await sendPushToUser(loan.ownerUid, title, body);
    }
    logger.info('remindLoans', { count: q.size });
  },
);

function unique<T>(arr: T[]) {
  return Array.from(new Set(arr));
}
