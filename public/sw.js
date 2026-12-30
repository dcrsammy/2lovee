// 2lovee service worker: shows push alerts. It caches nothing, so the app always loads fresh.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// A push carries no text. Ask the app what happened, then show it.
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let n = null;
    try {
      const r = await fetch('/api/d1/rpc/push_latest', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
      n = (await r.json()).data;
    } catch {}
    const { title = '2lovee', body = 'You have something new on 2lovee.', tag = 'new', url = '/?tab=Messages' } = n || {};
    await self.registration.showNotification(title, { body, tag, renotify: true, icon: '/icon.svg', badge: '/icon.svg', data: { url } });
  })());
});

// Tapping an alert opens 2lovee, or brings an open window to the front.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) { await win.focus(); return win.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
