/**
 * Pose (ou retire) le rôle admin sur un compte, à partir de son email.
 *
 * Usage :
 *   node scripts/set-admin.js <email>            → rend admin
 *   node scripts/set-admin.js <email> --remove   → retire admin
 *
 * Prérequis :
 *   - functions/serviceAccount.json (Console → Paramètres du projet →
 *     Comptes de service → "Générer une nouvelle clé privée"). Fichier
 *     gitignoré, ne JAMAIS le commiter.
 *   - À lancer depuis le dossier functions/ (où firebase-admin est installé).
 */
const path = require('path');
const admin = require('firebase-admin');

const serviceAccount = require(path.join(__dirname, '..', 'serviceAccount.json'));

const email = process.argv[2];
const remove = process.argv.includes('--remove');

if (!email) {
  console.error('❌ Usage : node scripts/set-admin.js <email> [--remove]');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

(async () => {
  try {
    const user = await admin.auth().getUserByEmail(email);
    await admin.auth().setCustomUserClaims(user.uid, { admin: !remove });
    console.log(
      `✅ ${email} (${user.uid}) est maintenant ${remove ? 'un utilisateur normal' : 'ADMIN'}.`,
    );
    console.log('ℹ️  L\'utilisateur doit se reconnecter pour que le rôle prenne effet.');
    process.exit(0);
  } catch (e) {
    console.error('❌ Échec :', e.message);
    process.exit(1);
  }
})();
