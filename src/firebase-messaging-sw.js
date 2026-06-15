/* firebase-messaging-sw.js */
// Bumpe ce numero a chaque fois que tu modifies ce fichier pour forcer
// le navigateur a fetcher la nouvelle version.
const SW_VERSION = '2026-04-29-1';
console.log('[FCM-SW] version', SW_VERSION);

self.addEventListener('install', (event) => {
  // Active immediatement la nouvelle version sans attendre la fermeture
  // de tous les onglets / la PWA.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  // Prend le controle des clients existants des l'activation.
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (event) {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {};
  }

  // Compat : on accepte data-only (recommande) ET les anciens payloads
  // contenant un champ "notification".
  const notif = payload.notification || {};
  const data = payload.data || {};

  const title = data.title || notif.title || 'Notification';
  const body = data.body || notif.body || '';
  const link =
    data.link ||
    payload.webpush?.fcm_options?.link ||
    payload.fcm_options?.link ||
    self.location.origin + (data.route || '/');

  const options = {
    body,
    icon: data.icon || notif.icon || '/icons/icon-192x192.png',
    badge: data.badge || notif.badge || '/icons/icon-72x72.png',
    data: {
      ...data,
      route: data.route || '/',
      link,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = event.notification.data || {};
  const route = data.route || '/';
  const url = data.link || (route.startsWith('http') ? route : self.location.origin + route);

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      // Onglet / fenetre AssosJeu deja ouvert => focus + delegation au Router Angular.
      for (const client of allClients) {
        let clientUrl;
        try {
          clientUrl = new URL(client.url);
        } catch {
          continue;
        }
        if (clientUrl.origin !== self.location.origin) continue;

        try {
          await client.focus();
        } catch {
          /* ignore */
        }
        try {
          client.postMessage({ type: 'NOTIFICATION_NAVIGATE', route, url, data });
        } catch {
          /* ignore */
        }
        return;
      }

      // Aucun client => ouvre la PWA (ou un onglet) sur la route cible.
      if (self.clients.openWindow) {
        await self.clients.openWindow(url);
      }
    })(),
  );
});
