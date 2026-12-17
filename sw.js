const CACHE_NAME = 'rfu-cache-v12';
const OFFLINE_URL = '/';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll([
        '/',
        '/index.html',
        '/manifest.json',
        '/sw.js',
        '/agent-config.js',
        '/agent.js',
        '/agent.css',
        '/icon-192.png',
        '/icon-512.png',
        '/icon-512-maskable.png',
        '/locales/fr.json',
        '/locales/en.json',
        '/locales/zh.json',
        '/photo-hero-1.jpg',
        '/photo-hero-2.jpg',
        '/photo-hero-3.jpg',
        '/photo-terrain-1.jpg',
        '/photo-terrain-2.jpg',
        '/photo-terrain-3.jpg',
        '/illu-production-vegetale.jpg',
        '/illu-production-animale.jpg',
        '/illu-transformation.jpg',
        '/illu-agroforesterie.jpg',
        '/illu-intrants.jpg',
        '/illu-foncier.jpg',
        '/illu-autre.jpg'
      ]).catch(() => {
        // si un fichier manque, on continue quand même l'installation
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Jamais de cache pour les appels à Supabase (données, authentification, stockage) :
  // toujours du réseau frais, pour que les nouvelles annonces/formations apparaissent
  // immédiatement, même après un simple rafraîchissement.
  if (url.hostname.endsWith('supabase.co')) {
    event.respondWith(fetch(req));
    return;
  }

  // Navigation (ouverture d'une page) : réseau en priorité, shell hors ligne fiable ensuite
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if(res && res.ok){
            const resClone = res.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('/index.html', resClone.clone());
              cache.put(req, resClone);
            });
          }
          return res;
        })
        .catch(async () => {
          const shell = await caches.match('/index.html') || await caches.match(OFFLINE_URL);
          return shell || new Response('<!doctype html><title>Rĩch Farm Unity hors ligne</title><p>Vous êtes hors connexion.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        })
    );
    return;
  }

  // Autres ressources statiques : cache d'abord hors ligne, réseau puis cache en ligne
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      const resClone = res.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
      return res;
    }).catch(() => cached))
  );
});

self.addEventListener('push', function(event) {
  const data = event.data ? event.data.json() : {};
  const title = data.title || 'Rĩch Farm Unity';
  const options = {
    body: data.body || '',
    icon: 'https://richfarmunity.com/icon-192.png',
    badge: 'https://richfarmunity.com/icon-192.png',
    data: { url: data.url || 'https://richfarmunity.com' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data.url));
});
