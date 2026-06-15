# AssosJeu

PWA Angular 21 + Firebase (Auth, Cloud Functions, Cloud Messaging) avec une base
de données **SQL externe** accédée via les Cloud Functions (les identifiants DB
ne sont jamais exposés à l'application).

## Architecture

- **Front** : Angular 21 standalone + Angular Material, PWA (service worker).
- **Auth** : Firebase Auth. Les comptes sont **créés par un admin** ; l'utilisateur
  définit son mot de passe à la 1ère connexion via un lien d'action Firebase.
- **API / données métier** : Cloud Functions callables → base **SQL externe**.
  Firestore ne stocke que le compte léger + les tokens FCM.
- **Notifications** : Firebase Cloud Messaging (push data-only + service worker).

## Démarrage

```bash
npm install
npm start                       # ng serve (http://localhost:4200)

cd functions && npm install     # dépendances des Cloud Functions
```

## Configuration à compléter

1. **Clé VAPID (notifications)** : ✅ clé publique Web Push renseignée dans
   `src/environments/environment*.ts`. La clé privée reste côté serveur Firebase
   (ne jamais la commiter).
2. **URL d'action Auth** : Firebase Console → Authentication → Templates →
   « Personnaliser l'URL d'action » → pointer vers `https://<domaine>/auth/action`
   (la page in-app qui gère la définition du mot de passe).
3. **Premier admin** (bootstrap) : les custom claims ne se posent pas depuis la
   console. Procédure (une seule fois) :
   1. Console → Authentication → Utilisateurs → **Ajouter un utilisateur**
      (email + mot de passe).
   2. Console → Paramètres du projet → **Comptes de service** → *Générer une
      nouvelle clé privée* → enregistrer le fichier sous `functions/serviceAccount.json`
      (gitignoré).
   3. Poser le rôle admin :
      ```bash
      cd functions
      node scripts/set-admin.js mon-email@exemple.fr
      ```
   4. Se reconnecter dans l'app pour que le rôle prenne effet.

   Ensuite, toute la gestion des comptes se fait depuis le panel `/admin/users`.
4. **Passerelle SQL** : voir le squelette en bas de `functions/src/index.ts`.
   Choisir le driver selon le moteur, déclarer les secrets
   (`firebase functions:secrets:set SQL_HOST` …) et, si le serveur filtre par IP,
   prévoir un VPC connector + Cloud NAT (IP de sortie fixe).

## Déploiement

```bash
ng build --configuration production
firebase deploy --only hosting
firebase deploy --only functions
firebase deploy --only firestore:rules
```
