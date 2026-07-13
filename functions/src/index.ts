import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import * as admin from 'firebase-admin';
import { getMessaging } from 'firebase-admin/messaging';
import { FieldValue } from 'firebase-admin/firestore';
import * as nodemailer from 'nodemailer';

admin.initializeApp();
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

const REGION = 'europe-west1';
const PUBLIC_APP_URL = 'https://assosjeu.web.app';

const SMTP_LOGIN = defineSecret('SMTP_LOGIN');
const SMTP_PASSWORD = defineSecret('SMTP_PASSWORD');

/* -------------------------------------------------------------------------- */
/*  Helpers d'autorisation                                                    */
/* -------------------------------------------------------------------------- */

function assertAuth(request: CallableRequest): string {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentification requise.');
  }
  return uid;
}

function assertAdmin(request: CallableRequest): string {
  const uid = assertAuth(request);
  if (request.auth?.token?.['admin'] !== true) {
    throw new HttpsError('permission-denied', 'Réservé aux administrateurs.');
  }
  return uid;
}

function normalizeEmail(email: unknown): string {
  if (typeof email !== 'string') {
    throw new HttpsError('invalid-argument', 'Email manquant ou invalide.');
  }
  const value = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new HttpsError('invalid-argument', "Format d'email invalide.");
  }
  return value;
}

/** Échappe les entités HTML avant interpolation dans un email. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Récupère TOUS les comptes Auth (pagine au-delà de 1000). */
async function listAllAuthUsers(): Promise<admin.auth.UserRecord[]> {
  const all: admin.auth.UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const res = await admin.auth().listUsers(1000, pageToken);
    all.push(...res.users);
    pageToken = res.pageToken;
  } while (pageToken);
  return all;
}

/**
 * Limiteur de débit simple (fenêtre glissante) via Firestore. Renvoie false si
 * la limite est atteinte. Tolérant : en cas d'erreur transaction, autorise.
 */
async function withinRateLimit(key: string, maxPerWindow: number, windowMs: number): Promise<boolean> {
  const ref = db.collection('rateLimits').doc(key);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const now = Date.now();
      const data = snap.exists ? (snap.data() as { count: number; windowStart: number }) : null;
      if (data && now - data.windowStart < windowMs) {
        if (data.count >= maxPerWindow) return false;
        tx.update(ref, { count: FieldValue.increment(1) });
      } else {
        tx.set(ref, { count: 1, windowStart: now });
      }
      return true;
    });
  } catch {
    return true;
  }
}

/* -------------------------------------------------------------------------- */
/*  Envoi d'email via Brevo SMTP                                              */
/* -------------------------------------------------------------------------- */

function buildEmailHtml(opts: {
  actionLink: string;
  title: string;
  intro: string;
  buttonText: string;
  disclaimer: string;
}): string {
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:32px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr>
          <td align="center" style="background:#1976d2;padding:32px 24px;">
            <img src="${PUBLIC_APP_URL}/assets/icons/icon-192.png"
                 alt="AssosJeu" width="72" height="72"
                 style="border-radius:16px;display:block;margin:0 auto 16px;" />
            <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;letter-spacing:0.5px;">AssosJeu</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:40px 40px 24px;">
            <h2 style="margin:0 0 16px;color:#212121;font-size:20px;">${opts.title}</h2>
            <p style="margin:0 0 16px;color:#424242;font-size:15px;line-height:1.6;">${opts.intro}</p>
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td align="center" style="padding:24px 0 32px;">
                  <a href="${opts.actionLink}"
                     style="display:inline-block;background:#1976d2;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 36px;border-radius:6px;letter-spacing:0.3px;">
                    ${opts.buttonText}
                  </a>
                </td>
              </tr>
            </table>
            <p style="margin:0;color:#9e9e9e;font-size:13px;line-height:1.5;">
              Ce lien est valable <strong>1 heure</strong>.<br>${opts.disclaimer}
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#fafafa;border-top:1px solid #eeeeee;padding:16px 40px;text-align:center;">
            <p style="margin:0;color:#bdbdbd;font-size:12px;">© AssosJeu — cet email a été envoyé automatiquement, merci de ne pas y répondre.</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

async function generateActionLink(email: string): Promise<string> {
  const firebaseLink = await admin.auth().generatePasswordResetLink(email, { url: PUBLIC_APP_URL });
  const oobCode = new URL(firebaseLink).searchParams.get('oobCode') ?? '';
  return `${PUBLIC_APP_URL}/auth/action?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}`;
}

const MAIL_FROM = '"AssosJeu" <assosjeu@gmail.com>';

function createTransporter() {
  return nodemailer.createTransport({
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    auth: { user: SMTP_LOGIN.value(), pass: SMTP_PASSWORD.value() },
  });
}

/** Envoi mutualisé d'un email « action » (bienvenue / reset) avec lien Firebase. */
async function sendActionEmail(
  email: string,
  subject: string,
  opts: { title: string; intro: string; buttonText: string; disclaimer: string },
): Promise<void> {
  const actionLink = await generateActionLink(email);
  await createTransporter().sendMail({
    from: MAIL_FROM,
    to: email,
    subject,
    html: buildEmailHtml({ actionLink, ...opts }),
  });
}

async function sendWelcomeEmail(email: string, displayName: string | undefined): Promise<void> {
  const name = escapeHtml(displayName || email);
  await sendActionEmail(email, 'Bienvenue sur AssosJeu – Définissez votre mot de passe', {
    title: `Bienvenue, ${name} !`,
    intro:
      'Votre compte a été créé par un administrateur.<br>' +
      'Cliquez sur le bouton ci-dessous pour <strong>définir votre mot de passe</strong> et accéder à l’application.',
    buttonText: 'Définir mon mot de passe',
    disclaimer: 'Si vous n’êtes pas à l’origine de cette demande, ignorez cet email.',
  });
  logger.info('sendWelcomeEmail sent', { email });
}

async function sendResetEmail(email: string): Promise<void> {
  await sendActionEmail(email, 'Réinitialisation de votre mot de passe AssosJeu', {
    title: 'Réinitialisation de mot de passe',
    intro:
      'Vous avez demandé à réinitialiser le mot de passe associé à ce compte.<br>' +
      'Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe.',
    buttonText: 'Réinitialiser mon mot de passe',
    disclaimer:
      'Si vous n’êtes pas à l’origine de cette demande, ignorez cet email — votre mot de passe ne sera pas modifié.',
  });
  logger.info('sendResetEmail sent', { email });
}

/* -------------------------------------------------------------------------- */
/*  Gestion des comptes (panel admin)                                         */
/* -------------------------------------------------------------------------- */

export const createUserAccount = onCall(
  { region: REGION, secrets: [SMTP_LOGIN, SMTP_PASSWORD] },
  async (request) => {
    assertAdmin(request);
    const email = normalizeEmail(request.data?.email);
    const displayName =
      typeof request.data?.displayName === 'string' ? request.data.displayName.trim() : undefined;
    const makeAdmin = request.data?.makeAdmin === true;

    let userRecord: admin.auth.UserRecord;
    try {
      userRecord = await admin.auth().createUser({ email, displayName, emailVerified: false });
    } catch (e: unknown) {
      const code = (e as { code?: string })?.code;
      if (code === 'auth/email-already-exists') {
        throw new HttpsError('already-exists', 'Un compte existe déjà avec cet email.');
      }
      logger.error('createUserAccount failed', e);
      throw new HttpsError('internal', 'Création du compte impossible.');
    }

    // Étapes post-création : en cas d'échec, rollback pour éviter un compte
    // Auth orphelin (sans claims/doc, sur lequel un retry renverrait already-exists).
    try {
      if (makeAdmin) {
        await admin.auth().setCustomUserClaims(userRecord.uid, { admin: true });
      }
      await db.collection('users').doc(userRecord.uid).set(
        {
          uid: userRecord.uid,
          email,
          displayName: displayName ?? null,
          admin: makeAdmin,
          createdAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    } catch (e) {
      logger.error('createUserAccount post-create failed, rollback', { uid: userRecord.uid, error: e });
      await admin.auth().deleteUser(userRecord.uid).catch(() => undefined);
      throw new HttpsError('internal', 'Création du compte impossible.');
    }

    // Envoie l'email de bienvenue via Brevo. Le compte est créé même si l'envoi échoue.
    let emailError: string | null = null;
    try {
      await sendWelcomeEmail(email, displayName);
    } catch (e) {
      logger.error('sendWelcomeEmail failed', { email, error: e });
      emailError = 'Compte créé mais email non envoyé. Utilisez "Renvoyer" depuis le panel.';
    }

    logger.info('createUserAccount', { uid: userRecord.uid, email, makeAdmin });
    return { uid: userRecord.uid, email, emailError };
  },
);

/** Renvoie l'email de définition / réinitialisation du mot de passe (admin). */
export const resendWelcomeEmail = onCall(
  { region: REGION, secrets: [SMTP_LOGIN, SMTP_PASSWORD] },
  async (request) => {
    assertAdmin(request);
    const email = normalizeEmail(request.data?.email);
    try {
      // Récupère le displayName depuis Firebase Auth pour personnaliser l'email.
      const user = await admin.auth().getUserByEmail(email);
      await sendWelcomeEmail(email, user.displayName ?? undefined);
    } catch (e: unknown) {
      if (e instanceof HttpsError) throw e;
      logger.error('resendWelcomeEmail failed', { email, error: e });
      throw new HttpsError('internal', "Envoi de l'email impossible.");
    }
    return { ok: true };
  },
);

/**
 * Envoie l'email de réinitialisation de mot de passe via Brevo.
 * Accessible sans authentification (page login). Silencieux si l'email
 * n'existe pas (évite l'énumération des comptes).
 */
export const requestPasswordReset = onCall(
  { region: REGION, secrets: [SMTP_LOGIN, SMTP_PASSWORD] },
  async (request) => {
    const email = normalizeEmail(request.data?.email);
    // Anti-bombardement : max 3 envois / heure / email (protège aussi le quota Brevo).
    const allowed = await withinRateLimit(`pwreset_${email}`, 3, 60 * 60 * 1000);
    if (!allowed) {
      logger.warn('requestPasswordReset throttled', { email });
      return { ok: true };
    }
    try {
      await sendResetEmail(email);
    } catch (e: unknown) {
      // Silence volontaire : ne pas révéler si le compte existe ou non.
      logger.warn('requestPasswordReset failed silently', { email, error: e });
    }
    return { ok: true };
  },
);

/** Liste les comptes pour le panel admin. */
export const listUserAccounts = onCall({ region: REGION }, async (request) => {
  assertAdmin(request);
  const users = await listAllAuthUsers();
  return {
    users: users.map((u) => ({
      uid: u.uid,
      email: u.email ?? null,
      displayName: u.displayName ?? null,
      disabled: u.disabled,
      admin: u.customClaims?.['admin'] === true,
      lastSignIn: u.metadata.lastSignInTime ?? null,
      createdAt: u.metadata.creationTime ?? null,
    })),
  };
});

/** Active / révoque le rôle admin d'un utilisateur. */
export const setAdmin = onCall({ region: REGION }, async (request) => {
  const callerUid = assertAdmin(request);
  const uid = request.data?.uid;
  const value = request.data?.admin === true;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'uid manquant.');
  }
  if (uid === callerUid && !value) {
    throw new HttpsError('failed-precondition', 'Tu ne peux pas retirer ton propre rôle admin.');
  }
  await admin.auth().setCustomUserClaims(uid, { admin: value });
  await db.collection('users').doc(uid).set({ admin: value }, { merge: true });
  // Une rétrogradation ne prend effet qu'après révocation (le claim admin reste
  // sinon dans l'ID token courant jusqu'à ~1 h).
  if (!value) {
    await admin.auth().revokeRefreshTokens(uid);
  }
  return { uid, admin: value };
});

/** Active / désactive (bloque) un compte. */
export const setUserDisabled = onCall({ region: REGION }, async (request) => {
  const callerUid = assertAdmin(request);
  const uid = request.data?.uid;
  const disabled = request.data?.disabled === true;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'uid manquant.');
  }
  if (uid === callerUid && disabled) {
    throw new HttpsError('failed-precondition', 'Tu ne peux pas désactiver ton propre compte.');
  }
  await admin.auth().updateUser(uid, { disabled });
  // Coupe immédiatement les sessions existantes (sinon l'ID token reste valide ~1 h).
  if (disabled) {
    await admin.auth().revokeRefreshTokens(uid);
  }
  return { uid, disabled };
});

/** Supprime définitivement un compte. */
export const deleteUserAccount = onCall({ region: REGION }, async (request) => {
  const callerUid = assertAdmin(request);
  const uid = request.data?.uid;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'uid manquant.');
  }
  if (uid === callerUid) {
    throw new HttpsError('failed-precondition', 'Tu ne peux pas supprimer ton propre compte.');
  }
  await admin.auth().deleteUser(uid);
  await db.collection('users').doc(uid).delete();
  return { uid };
});

/* -------------------------------------------------------------------------- */
/*  Notifications (FCM)                                                       */
/* -------------------------------------------------------------------------- */

async function sendPushToUser(uid: string, title: string, body: string, route = '/') {
  const userRef = db.collection('users').doc(uid);
  const snap = await userRef.get();
  const tokens: string[] = snap.get('fcmTokens') || [];
  if (!tokens.length) return;
  const link = PUBLIC_APP_URL + route;

  const result = await getMessaging().sendEachForMulticast({
    tokens,
    data: { title, body, route, link, icon: '/assets/icons/icon-192.png' },
    webpush: { headers: { Urgency: 'high' }, fcmOptions: { link } },
    android: { priority: 'high' },
  });

  // Ne retire QUE les tokens définitivement morts — pas les erreurs transitoires
  // (réseau, quota…), sinon un incident FCM viderait tous les tokens valides.
  const DEAD_TOKEN_CODES = [
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
    'messaging/invalid-argument',
  ];
  const deadTokens = result.responses
    .map((response, index) =>
      !response.success && DEAD_TOKEN_CODES.includes(response.error?.code ?? '')
        ? tokens[index]
        : null,
    )
    .filter((token): token is string => !!token);
  if (deadTokens.length) {
    await userRef.update({ fcmTokens: FieldValue.arrayRemove(...deadTokens) });
  }
}

/** Notification de test (admin) : vérifie la chaîne FCM de bout en bout. */
export const sendTestNotification = onCall({ region: REGION }, async (request) => {
  assertAdmin(request);
  const uid = typeof request.data?.uid === 'string' ? request.data.uid : assertAuth(request);
  await sendPushToUser(
    uid,
    'Notification de test',
    'Si tu vois ce message, les notifications fonctionnent ✅',
    '/profile',
  );
  return { ok: true };
});

/* -------------------------------------------------------------------------- */
/*  Messagerie instantanée                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Liste les comptes pouvant être contactés (pour démarrer une conversation).
 * Accessible à tout utilisateur authentifié. On ne renvoie PAS l'email (PII) :
 * seulement uid + displayName déjà résolu côté serveur, en excluant l'appelant.
 */
export const listChatableUsers = onCall({ region: REGION }, async (request) => {
  const callerUid = assertAuth(request);
  const users = await listAllAuthUsers();
  return {
    users: users
      .filter((u) => u.uid !== callerUid && !u.disabled)
      .map((u) => ({
        uid: u.uid,
        displayName: u.displayName || u.email?.split('@')[0] || 'Utilisateur',
      })),
  };
});

/**
 * À chaque nouveau message : met à jour le résumé de la conversation,
 * incrémente le compteur de non-lus des autres participants, et leur envoie
 * une notification push. Exécuté côté serveur → non falsifiable par le client.
 */
export const onMessageCreated = onDocumentCreated(
  { region: REGION, document: 'conversations/{convId}/messages/{msgId}' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const message = snap.data() as { senderId?: string; text?: string };
    const senderId = message.senderId;
    const text = (message.text ?? '').toString();
    const convId = event.params.convId;
    if (!senderId) return;

    const convRef = db.collection('conversations').doc(convId);
    const convSnap = await convRef.get();
    if (!convSnap.exists) return;

    const conv = convSnap.data() as {
      participants?: string[];
      type?: string;
      title?: string;
    };
    const participants = conv.participants ?? [];
    const recipients = participants.filter((uid) => uid !== senderId);

    // 1) Résumé de la conversation + incrément des non-lus (atomique).
    const update: Record<string, unknown> = {
      lastMessage: text.slice(0, 200),
      lastMessageAt: FieldValue.serverTimestamp(),
      lastSenderId: senderId,
    };
    for (const uid of recipients) {
      update[`unread.${uid}`] = FieldValue.increment(1);
    }
    await convRef.update(update);

    // 2) Notification push à chaque destinataire. Le nom d'expéditeur est résolu
    // via Auth (autorité serveur) pour éviter l'usurpation via participantInfo.
    let senderName = 'Nouveau message';
    try {
      const sender = await admin.auth().getUser(senderId);
      senderName = sender.displayName || sender.email?.split('@')[0] || senderName;
    } catch {
      /* garde le libellé par défaut */
    }
    const isGroup = conv.type === 'group';
    const title = isGroup ? conv.title || 'Discussion de groupe' : senderName;
    const body = isGroup ? `${senderName}: ${text}` : text;

    await Promise.all(
      recipients.map((uid) =>
        sendPushToUser(uid, title, body.slice(0, 240), '/').catch((e) =>
          logger.warn('push chat failed', { uid, error: e }),
        ),
      ),
    );
  },
);

/* -------------------------------------------------------------------------- */
/*  Passerelle SQL (serveur externe) — SQUELETTE                              */
/* -------------------------------------------------------------------------- */
//
// La base SQL vit sur un serveur externe. Cette Cloud Function sert de
// passerelle : elle vérifie le token Firebase de l'appelant, puis exécute la
// requête côté serveur. Les identifiants DB ne quittent jamais le serveur
// (secrets Firebase), donc l'app n'y a jamais accès.
//
// À compléter quand les specs SQL seront connues :
//   1. Choisir le driver selon le moteur (ex : `mysql2`, `pg`, `mssql`)
//      et l'ajouter à functions/package.json.
//   2. Déclarer les secrets :
//        firebase functions:secrets:set SQL_HOST
//        firebase functions:secrets:set SQL_USER
//        firebase functions:secrets:set SQL_PASSWORD
//        firebase functions:secrets:set SQL_DATABASE
//      puis les lister dans `defineSecret(...)` et l'option `secrets: [...]`.
//   3. Si le serveur SQL filtre par IP : configurer un VPC connector + Cloud NAT
//      pour disposer d'une IP de sortie fixe à autoriser.
//
// import { defineSecret } from 'firebase-functions/params';
// const SQL_HOST = defineSecret('SQL_HOST');
// ...
// export const sqlQuery = onCall(
//   { region: REGION, secrets: [SQL_HOST, ...] },
//   async (request) => { assertAuth(request); ... },
// );
