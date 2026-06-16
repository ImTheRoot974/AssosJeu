export const environment = {
  production: false,
  firebase: {
    apiKey: 'AIzaSyA-ZUvYqL1EtQatSCQYuKnjY41Iy-olsaw',
    authDomain: 'assosjeu.firebaseapp.com',
    projectId: 'assosjeu',
    storageBucket: 'assosjeu.firebasestorage.app',
    messagingSenderId: '903867766508',
    appId: '1:903867766508:web:51c39a7b1dcfe931c437c9',
    measurementId: 'G-ENL32RC7XX',
    // Realtime Database (présence en ligne). À vérifier dans la console RTDB.
    databaseURL: 'https://assosjeu-default-rtdb.europe-west1.firebasedatabase.app',
    // Clé publique Web Push (VAPID). La clé privée reste côté serveur (jamais ici).
    vapidKey:
      'BM-41aqiH0jzxeOOxk42ujDv7krxZgcpPGZE9DJXnc2ZquToLlxtQE-N1xZnXRNQoEE8m1S-cQ5t2wiFT5ch-uQ',
  },
};
