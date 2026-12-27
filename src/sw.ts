// Keeps the app itself (code, fonts, icons) so it opens without a connection, and shows push reminders.
// It never stores anything from the database: requests to other addresses are not touched at all.
declare const __SHELL__: { version: string; files: string[] }
const sw = self as any, shell = __SHELL__, CACHE = 'pesatrack-' + shell.version, BASE = import.meta.env.BASE_URL
sw.addEventListener('install', (e: any) => e.waitUntil(caches.open(CACHE).then(c => c.addAll(shell.files.map(f => new Request(f, { cache: 'reload' }))))))
sw.addEventListener('activate', (e: any) => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('pesatrack-') && k !== CACHE).map(k => caches.delete(k)))).then(() => sw.clients.claim())))
sw.addEventListener('fetch', (e: any) => {
  const r: Request = e.request, u = new URL(r.url); if (r.method !== 'GET' || u.origin !== sw.location.origin) return
  if (r.mode === 'navigate') { if (/\.[a-z0-9]+$/i.test(u.pathname) && !u.pathname.endsWith('.html')) return; e.respondWith(fetch(r, { signal: AbortSignal.timeout(6000) }).then(x => x.ok ? x : Promise.reject()).catch(async () => (await caches.match(BASE + 'index.html', { cacheName: CACHE })) ?? fetch(r))); return }
  if (shell.files.includes(u.pathname)) e.respondWith(caches.match(u.pathname, { cacheName: CACHE }).then(x => x ?? fetch(r)))
})
sw.addEventListener('push', (e: any) => { let m: any = {}; try { m = e.data.json() } catch { /* shown as a plain reminder below */ } e.waitUntil(sw.registration.showNotification(m.title ?? 'PesaTrack reminder', { body: m.body ?? 'Open PesaTrack for details', icon: BASE + 'icon-192.png', tag: 'pesatrack', data: { url: '/notifications' } })) })
sw.addEventListener('notificationclick', (e: any) => { e.notification.close(); e.waitUntil(sw.clients.matchAll({ type: 'window' }).then((ws: any[]) => { const w = ws[0]; if (!w) return sw.clients.openWindow(BASE + 'notifications'); w.postMessage({ go: '/notifications' }); return w.focus() })) })
export {}
