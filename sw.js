// 1) يعرض الإشعارات  2) يشغل الفيديو المقسّم أجزاء كأنه ملف واحد، ويجيب بس الجزء المطلوب
const RAW = 'https://raw.githubusercontent.com/hww-eng/photo-compare/main/', STEP = 2 * 1024 * 1024;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), at = new URL(self.registration.scope);
  if (e.request.mode === 'navigate' && u.origin === at.origin) return e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).catch(() => fetch(e.request))); // دائماً أحدث نسخة من الموقع
  if (u.origin === at.origin && u.pathname.startsWith(at.pathname + 'stream/')) e.respondWith(stream(e.request, u).catch(() => new Response('', { status: 502 })));
});
async function stream(req, u) {
  const { t, p } = JSON.parse(u.searchParams.get('m'));
  if (!Array.isArray(p) || !p.every(q => /^projects\/[a-z0-9-]+\/[a-z0-9]+-video\.\d+$/.test(q[0]) && q[1] > 0)) return new Response('', { status: 400 });
  const size = p.reduce((a, q) => a + q[1], 0), m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || 'bytes=0-');
  let from = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]), to = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1;
  if (from >= size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  let start = 0, i = 0; while (from >= start + p[i][1]) start += p[i++][1];
  to = Math.min(to, from + STEP - 1, start + p[i][1] - 1); // جزء واحد بكل مرة، والمتصفح يطلب الباقي
  const a = from - start, b = to - start; let body = null;
  for (const url of [self.registration.scope + p[i][0], RAW + p[i][0]]) {
    const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } }).catch(() => null);
    if (!r || !r.ok) continue;
    const buf = await r.arrayBuffer();
    body = r.status === 206 ? buf : buf.slice(a, b + 1);
    if (body.byteLength === b - a + 1) break; body = null;
  }
  if (!body) return new Response('', { status: 502 });
  return new Response(body, { status: 206, headers: { 'Content-Type': t === 'video/webm' ? t : 'video/mp4', 'Content-Range': `bytes ${from}-${to}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': String(body.byteLength) } });
}
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(all => { const c = all.find(x => x.url === url) || all[0]; return c ? c.focus() : self.clients.openWindow(url); }));
});
