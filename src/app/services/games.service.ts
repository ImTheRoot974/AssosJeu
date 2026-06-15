import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Firestore,
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  serverTimestamp,
  addDoc,
  updateDoc,
  orderBy,
  limit,
  startAt,
  endAt,
} from '@angular/fire/firestore';
import { Functions, httpsCallableData } from '@angular/fire/functions';
import { Auth, authState } from '@angular/fire/auth';
import { firstValueFrom } from 'rxjs';
import { GameData } from '../shared/model/game.model';

type Game = { id: string } & Record<string, unknown>;
export type GameCandidate = {
  bggId?: string;
  myLudoId?: string;
  title: string;
  year?: number;
  image?: string | null;
  confidence?: number;
  source: 'gameupc' | 'bgg' | 'myludo';
};

export type GamePreviewByEAN = {
  game: GameData;
  existingId?: string;
  candidates?: GameCandidate[];
  needsChoice?: boolean;
};

export type CatalogGame = GameData & {
  catalogId: string;
  catalogUpdatedAt?: unknown;
  catalogEditedBy?: string;
};

type UserGameDoc = {
  id: string;
  ownerUid?: string;
  catalogId?: string;
  favorite?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
  ean?: string;
} & Record<string, unknown>;

@Injectable({ providedIn: 'root' })
export class GamesService {
  private env = inject(EnvironmentInjector);
  private withCtx = <T>(fn: () => Promise<T>) => runInInjectionContext(this.env, fn);
  private db = inject(Firestore);
  private fx = inject(Functions);
  private auth = inject(Auth);

  private static readonly CACHE_KEY = 'ludobox_games_cache';
  private cachedGames: Game[] | null = null;
  private cachedUid: string | null = null;

  /** Clear the in-memory and localStorage game cache. Call after any mutation (add, delete, update, import). */
  invalidateCache(): void {
    this.cachedGames = null;
    this.cachedUid = null;
    this.cachedCanManage = null;
    try {
      localStorage.removeItem(GamesService.CACHE_KEY);
    } catch {
      /* SSR safe */
    }
  }

  private loadCache(): void {
    try {
      const raw = localStorage.getItem(GamesService.CACHE_KEY);
      if (!raw) return;
      const { uid, games } = JSON.parse(raw);
      if (uid && games) {
        this.cachedUid = uid;
        this.cachedGames = games;
      }
    } catch {
      localStorage.removeItem(GamesService.CACHE_KEY);
    }
  }

  private saveCache(): void {
    try {
      if (this.cachedGames && this.cachedUid) {
        localStorage.setItem(
          GamesService.CACHE_KEY,
          JSON.stringify({ uid: this.cachedUid, games: this.cachedGames }),
        );
      }
    } catch {
      /* quota exceeded – ignore */
    }
  }

  private async getUid(): Promise<string | null> {
    return this.withCtx(async () => {
      const user = await firstValueFrom(authState(this.auth));
      return user?.uid ?? null;
    });
  }

  async addByEAN(ean: string): Promise<any> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ ean: string }, any>(this.fx, 'addGameByEAN');
      return await call({ ean });
    });
  }

  async previewByEAN(ean: string): Promise<GamePreviewByEAN> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ ean: string }, GamePreviewByEAN>(
        this.fx,
        'previewGameByEAN',
      );
      return await firstValueFrom(call({ ean }));
    });
  }

  async previewByBGG(ean: string, bggId: string): Promise<{ game: GameData }> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ ean: string; bggId: string }, { game: GameData }>(
        this.fx,
        'previewGameByBGG',
      );
      return await firstValueFrom(call({ ean, bggId }));
    });
  }

  async previewByMyLudo(ean: string, myLudoId: string): Promise<{ game: GameData }> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ ean: string; myLudoId: string }, { game: GameData }>(
        this.fx,
        'previewGameByMyLudo',
      );
      return await firstValueFrom(call({ ean, myLudoId }));
    });
  }

  async searchCandidates(queryText: string): Promise<GameCandidate[]> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ query: string }, { candidates: GameCandidate[] }>(
        this.fx,
        'searchGameCandidates',
      );
      const res = await firstValueFrom(call({ query: queryText }));
      return res.candidates ?? [];
    });
  }

  private cachedCanManage: boolean | null = null;

  async canManageCatalog(): Promise<boolean> {
    if (this.cachedCanManage !== null) return this.cachedCanManage;
    return this.withCtx(async () => {
      const call = httpsCallableData<void, { canManage: boolean }>(this.fx, 'canManageCatalog');
      const res = await firstValueFrom(call());
      this.cachedCanManage = !!res.canManage;
      return this.cachedCanManage;
    });
  }

  async searchCatalog(term: string): Promise<CatalogGame[]> {
    return this.withCtx(async () => {
      const normalized = term.trim();
      const byId = new Map<string, CatalogGame>();
      const catalogRef = collection(this.db, 'gameCatalog');

      if (normalized) {
        const direct = await getDoc(doc(this.db, 'gameCatalog', normalized));
        if (direct.exists()) {
          byId.set(direct.id, { ...(direct.data() as any), catalogId: direct.id });
        }

        const digits = normalized.replace(/\D+/g, '');
        if (digits) {
          const eanSnap = await getDocs(query(catalogRef, where('ean', '==', digits), limit(12)));
          for (const item of eanSnap.docs) {
            byId.set(item.id, { ...(item.data() as any), catalogId: item.id });
          }
        }

        const titleSnap = await getDocs(
          query(
            catalogRef,
            orderBy('title'),
            startAt(normalized),
            endAt(`${normalized}\uf8ff`),
            limit(16),
          ),
        );
        for (const item of titleSnap.docs) {
          byId.set(item.id, { ...(item.data() as any), catalogId: item.id });
        }
      } else {
        const snap = await getDocs(query(catalogRef, orderBy('title'), limit(20)));
        for (const item of snap.docs) {
          byId.set(item.id, { ...(item.data() as any), catalogId: item.id });
        }
      }

      return [...byId.values()].sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
    });
  }

  async updateCatalogGame(catalogId: string, patch: Partial<CatalogGame>): Promise<void> {
    return this.withCtx(async () => {
      const call = httpsCallableData<
        { catalogId: string; patch: Partial<CatalogGame> },
        { ok: true }
      >(this.fx, 'updateCatalogGame');
      await firstValueFrom(call({ catalogId, patch }));
    });
  }

  async createCatalogGame(patch: Partial<CatalogGame>): Promise<{ catalogId: string }> {
    return this.withCtx(async () => {
      const call = httpsCallableData<{ patch: Partial<CatalogGame> }, { catalogId: string }>(
        this.fx,
        'createCatalogGame',
      );
      return await firstValueFrom(call({ patch }));
    });
  }

  async deleteCatalogGame(catalogId: string): Promise<{
    deleted: { catalog: number; games: number; loans: number; activeLoans: number };
  }> {
    return this.withCtx(async () => {
      const call = httpsCallableData<
        { catalogId: string },
        {
          ok: true;
          deleted: { catalog: number; games: number; loans: number; activeLoans: number };
        }
      >(this.fx, 'deleteCatalogGame');
      return await firstValueFrom(call({ catalogId }));
    });
  }

  async deleteUserGame(gameId: string): Promise<{
    deleted: { games: number; loans: number; activeLoans: number };
  }> {
    return this.withCtx(async () => {
      const call = httpsCallableData<
        { gameId: string },
        { ok: true; deleted: { games: number; loans: number; activeLoans: number } }
      >(this.fx, 'deleteUserGame');
      const result = await firstValueFrom(call({ gameId }));
      this.invalidateCache();
      return result;
    });
  }

  async mine(forceRefresh = false): Promise<Game[]> {
    const uid = await this.getUid();
    if (!uid) return [];
    if (!this.cachedGames) this.loadCache();
    if (!forceRefresh && this.cachedGames && this.cachedUid === uid) {
      return this.cachedGames;
    }
    const games = await this.byOwner(uid);
    this.cachedGames = games;
    this.cachedUid = uid;
    this.saveCache();
    return games;
  }

  async byOwner(ownerUid: string): Promise<Game[]> {
    if (!ownerUid) return [];
    return this.withCtx(async () => {
      const colRef = collection(this.db, 'games');
      const q = query(colRef, where('ownerUid', '==', ownerUid));
      const snap = await getDocs(q);
      const games = snap.docs.map((d) => ({ ...(d.data() as any), id: d.id })) as UserGameDoc[];
      return this.hydrateCatalogGames(games);
    });
  }

  async byId(id: string): Promise<GameData | null> {
    return this.withCtx(async () => {
      const dref = doc(this.db, 'games', id);
      const d = await getDoc(dref); // ou getDocFromServer(dref)
      if (!d.exists()) return null;
      const [game] = await this.hydrateCatalogGames([{ ...(d.data() as any), id: d.id }]);
      return (game as GameData) ?? null;
    });
  }

  async UpdateGame(gameId: string, data: GameData) {
    const uid = await this.getUid();
    if (!uid) throw new Error('Login requis.');

    if (data.catalogId) {
      throw new Error('Les fiches du catalogue ne sont pas modifiables.');
    }

    const { id: _drop, ...noId } = data;
    const payload: Partial<GameData> = { ...noId, updatedAt: serverTimestamp() };
    const clean = (o: any) =>
      Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

    await this.withCtx(async () => {
      const ref = doc(this.db, 'games', gameId);
      await updateDoc(ref, clean(payload));
    });

    this.invalidateCache();
    return this.byId(gameId);
  }

  async setFavorite(gameId: string, favorite: boolean): Promise<void> {
    const uid = await this.getUid();
    if (!uid) throw new Error('Login requis.');

    await this.withCtx(async () => {
      const ref = doc(this.db, 'games', gameId);
      await updateDoc(ref, {
        favorite,
        updatedAt: serverTimestamp(),
      });
    });
    this.invalidateCache();
  }

  async importAndSave(data: GameData) {
    const uid = await this.getUid();
    if (!uid) throw new Error('Login requis.');
    return this.withCtx(async () => {
      const colRef = collection(this.db, 'games');

      if (data.catalogId) {
        const duplicateQuery = query(
          colRef,
          where('ownerUid', '==', uid),
          where('catalogId', '==', data.catalogId),
        );
        const duplicate = await getDocs(duplicateQuery);
        if (!duplicate.empty) {
          return this.byId(duplicate.docs[0].id);
        }

        const payload = this.pruneUndefined({
          ownerUid: uid,
          catalogId: data.catalogId,
          ean: data.ean,
          favorite: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const docRef = await addDoc(colRef, payload as any);
        this.invalidateCache();
        return this.byId(docRef.id);
      }

      const { id: _drop, ...noId } = data;
      const base = {
        ...noId,
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const payload = this.pruneUndefined(base);
      const docRef = await addDoc(colRef, payload as any);
      this.invalidateCache();
      return this.byId(docRef.id);
    });
  }

  pruneUndefined<T extends Record<string, any>>(obj: T): T {
    if (obj === null || typeof obj !== 'object') return obj;

    if (Array.isArray(obj)) {
      // On garde les éléments non-undefined et on prune récursivement
      return obj.map((x) => this.pruneUndefined(x)).filter((x) => x !== undefined) as unknown as T;
    }

    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      const vv = this.pruneUndefined(v as any);
      if (vv === undefined) continue;
      out[k] = vv;
    }
    return out as T;
  }

  private async hydrateCatalogGames(games: UserGameDoc[]): Promise<Game[]> {
    const catalogIds = [
      ...new Set(games.map((game) => game.catalogId).filter(Boolean)),
    ] as string[];
    const catalogById = new Map<string, Record<string, unknown>>();

    for (let i = 0; i < catalogIds.length; i += 24) {
      const batch = catalogIds.slice(i, i + 24);
      const docs = await Promise.all(
        batch.map((id) =>
          runInInjectionContext(this.env, () => getDoc(doc(this.db, 'gameCatalog', id))),
        ),
      );
      for (const docSnap of docs) {
        if (!docSnap.exists()) continue;
        catalogById.set(docSnap.id, { ...(docSnap.data() as any), catalogId: docSnap.id });
      }
    }

    return games.map((game) => {
      if (!game.catalogId) return game as Game;
      const catalog = catalogById.get(game.catalogId) ?? {};
      if (!Object.keys(catalog).length) return game as Game;

      return {
        ...catalog,
        id: game.id,
        ownerUid: game.ownerUid,
        catalogId: game.catalogId,
        ean: game.ean ?? catalog['ean'],
        favorite: !!game.favorite,
        createdAt: game.createdAt,
        updatedAt: game.updatedAt,
      } as Game;
    });
  }
}
