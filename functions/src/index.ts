import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import * as admin from 'firebase-admin';
import { getMessaging } from 'firebase-admin/messaging';
import { FieldValue } from 'firebase-admin/firestore';

admin.initializeApp();
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

const REGION = 'europe-west1';
// URL publique de l'app (pour les liens de notifications). À ajuster après déploiement.
const PUBLIC_APP_URL = 'https://assosjeu.web.app';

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
    throw new HttpsError('invalid-argument', 'Format d’email invalide.');
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/*  Gestion des comptes (panel admin)                                         */
/* -------------------------------------------------------------------------- */

/**
 * Crée un compte utilisateur à partir d'un email (sans mot de passe).
 * L'app appelle ensuite `sendPasswordResetEmail(email)` côté client pour
 * envoyer le mail "définir votre mot de passe" (1ère connexion).
 */
export const createUserAccount = onCall({ region: REGION }, async (request) => {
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

  if (makeAdmin) {
    await admin.auth().setCustomUserClaims(userRecord.uid, { admin: true });
  }

  // Doc miroir léger (sert au panel + au merge des tokens FCM).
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

  logger.info('createUserAccount', { uid: userRecord.uid, email, makeAdmin });
  return { uid: userRecord.uid, email };
});

/** Liste les comptes pour le panel admin. */
export const listUserAccounts = onCall({ region: REGION }, async (request) => {
  assertAdmin(request);
  const result = await admin.auth().listUsers(1000);
  return {
    users: result.users.map((u) => ({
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
  assertAdmin(request);
  const uid = request.data?.uid;
  const value = request.data?.admin === true;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'uid manquant.');
  }
  await admin.auth().setCustomUserClaims(uid, { admin: value });
  await db.collection('users').doc(uid).set({ admin: value }, { merge: true });
  return { uid, admin: value };
});

/** Active / désactive (bloque) un compte. */
export const setUserDisabled = onCall({ region: REGION }, async (request) => {
  assertAdmin(request);
  const uid = request.data?.uid;
  const disabled = request.data?.disabled === true;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'uid manquant.');
  }
  await admin.auth().updateUser(uid, { disabled });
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

/**
 * Envoie une notification push à tous les appareils d'un utilisateur.
 * Payload data-only : le service worker affiche la notif et gère le clic
 * (ouverture dans la PWA). À réutiliser depuis n'importe quelle logique métier.
 */
async function sendPushToUser(uid: string, title: string, body: string, route = '/') {
  const userRef = db.collection('users').doc(uid);
  const snap = await userRef.get();
  const tokens: string[] = snap.get('fcmTokens') || [];
  if (!tokens.length) return;
  const link = PUBLIC_APP_URL + route;

  const result = await getMessaging().sendEachForMulticast({
    tokens,
    data: { title, body, route, link, icon: '/icons/icon-192x192.png' },
    webpush: { headers: { Urgency: 'high' }, fcmOptions: { link } },
    android: { priority: 'high' },
  });

  const invalidTokens = result.responses
    .map((response, index) => (response.success ? null : tokens[index]))
    .filter((token): token is string => !!token);
  if (invalidTokens.length) {
    await userRef.update({ fcmTokens: FieldValue.arrayRemove(...invalidTokens) });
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
// Exemple de squelette (décommenter et adapter une fois le driver choisi) :
//
// import { defineSecret } from 'firebase-functions/params';
// const SQL_HOST = defineSecret('SQL_HOST');
// const SQL_USER = defineSecret('SQL_USER');
// const SQL_PASSWORD = defineSecret('SQL_PASSWORD');
// const SQL_DATABASE = defineSecret('SQL_DATABASE');
//
// export const sqlQuery = onCall(
//   { region: REGION, secrets: [SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DATABASE] },
//   async (request) => {
//     assertAuth(request); // ou assertAdmin selon l'opération
//     // const pool = getPool(); const [rows] = await pool.query(sql, params);
//     // return { rows };
//   },
// );
