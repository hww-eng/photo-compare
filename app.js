const OWNER = 'hww-eng', REPO = 'photo-compare', BRANCH = 'main';
const INBOX = 'https://script.google.com/macros/s/AKfycbzBdcDywTfc55yY6zlQSs1SkUZVLoAyQDTz5cjpE1X-eNjVoVJ_V3UBnShchzZ3lo1Z/exec'; // صندوق الملاحظات (inbox.gs). إذا فارغ، الملاحظات تنرسل برابط بالواتساب بس
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}/`;
const KEY = 'photo-compare-key';
const MAX_SIDE = 2560;
const KEY_URL = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
  name: 'photo-compare', description: 'photo-compare site', target_name: OWNER, expires_in: '365', contents: 'write',
});

const app = document.getElementById('app');
const validId = s => /^[a-z0-9-]{1,40}$/.test(s || '');
const local = new Map(); // مسار الصورة -> نسخة محلية لحد ما تنشر

let token = '';
try { token = localStorage.getItem(KEY) || ''; } catch {}
function setToken(t) {
  token = t;
  try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch {}
}

/* ---------- أدوات ---------- */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
let toastTimer;
function toast(t) {
  const e = document.getElementById('toast');
  e.textContent = t; e.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 3500);
}
const newId = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const wait = ms => new Promise(r => setTimeout(r, ms));
const b64 = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob);
});
const notesText = n => n === 1 ? 'ملاحظة وحدة' : n === 2 ? 'ملاحظتين' : n <= 10 ? `${n} ملاحظات` : `${n} ملاحظة`;
const countText = n => n === 1 ? 'عرض واحد' : n === 2 ? 'عرضين' : n <= 10 ? `${n} عروض` : `${n} عرض`;

/* ---------- الصوت ---------- */
let muted = false, actx;
try { muted = localStorage.getItem('photo-compare-muted') === '1'; } catch {}
function tone(from, to, len, vol, at = 0) {
  const t = actx.currentTime + at, o = actx.createOscillator(), g = actx.createGain();
  o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + len + 0.02);
}
function sound(kind) {
  if (muted) return;
  try {
    actx ||= new AudioContext();
    if (actx.state === 'suspended') actx.resume();
    if (kind === 'tap') tone(620, 300, 0.07, 0.16);
    if (kind === 'grab') tone(260, 420, 0.06, 0.1);
    if (kind === 'drop') tone(420, 240, 0.07, 0.1);
    if (kind === 'ring') [0, 0.42].forEach(d => { tone(880, 884, 0.2, 0.2, d); tone(1174, 1180, 0.3, 0.2, d + 0.13); });
    if (kind === 'done') { tone(523, 530, 0.16, 0.12); tone(784, 790, 0.26, 0.12, 0.1); }
  } catch {}
}
addEventListener('click', e => { if (e.target.closest('button,a,input[type=file]')) sound('tap'); }, true);
function soundButton() {
  const b = h('button', { id: 'sound' });
  const draw = () => {
    b.textContent = muted ? 'الصوت مطفي' : 'الصوت شغّال';
    b.setAttribute('aria-pressed', String(!muted));
  };
  b.onclick = () => { muted = !muted; try { localStorage.setItem('photo-compare-muted', muted ? '1' : '0'); } catch {} draw(); sound('tap'); };
  draw(); return b;
}
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- GitHub ---------- */
class ApiError extends Error { constructor(status) { super('HTTP ' + status); this.status = status; } }
async function api(path, { method = 'GET', body, raw } = {}) {
  const r = await fetch(API + path, {
    method, cache: 'no-store',
    headers: { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new ApiError(r.status);
  return r.json();
}
function explain(e) {
  if (e instanceof ApiError) {
    if (e.status === 401) return 'المفتاح انتهى أو انلغى. سجّل خروج وادخل بمفتاح جديد.';
    if (e.status === 403 || e.status === 404) return 'GitHub رفض العملية. تأكد أن المفتاح محدد على photo-compare وصلاحية Contents عليه Read and write، أو جرّب بعد شوية.';
    return `صار خطأ من GitHub (${e.status}). جرّب مرة ثانية.`;
  }
  if (e instanceof TypeError) return 'ماكو اتصال بـ GitHub. تأكد من الإنترنت وجرّب مرة ثانية.';
  return e.message;
}
const head = async () => (await api(`/git/ref/heads/${BRANCH}`)).object.sha;
const blobUp = async content => (await api('/git/blobs', { method: 'POST', body: { content, encoding: 'base64' } })).sha;

/* كل حفظ يصير commit واحد. build يرجع قائمة الملفات حسب آخر نسخة، ونعيد إذا تغيّر المستودع بالأثناء */
/* أي حذف يمسح سجل المستودع وياه: نسوي commit بدون ماضي بيه الملفات الحالية بس، ونخليه مكان القديم */
async function commit(message, build) {
  const wipe = message.startsWith('حذف');
  for (let i = 0; ; i++) {
    const parent = await head();
    const tree = await build(parent);
    const base = (await api(`/git/commits/${parent}`)).tree.sha;
    const t = await api('/git/trees', { method: 'POST', body: { base_tree: base, tree } });
    const c = await api('/git/commits', { method: 'POST', body: { message, tree: t.sha, parents: wipe ? [] : [parent] } });
    try {
      if (wipe && await head() !== parent) throw new ApiError(409); // تغيّر شي بالأثناء، نعيد حتى ما يضيع
      await api(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: c.sha, force: wipe } }); return;
    }
    catch (e) { if (i >= 3 || ![409, 422].includes(e.status)) throw e; await wait(600); }
  }
}
const file = (path, more) => ({ path, mode: '100644', type: 'blob', ...more });
const jsonPath = id => `projects/${id}/project.json`;
const readAt = (id, ref) => api(`/contents/${jsonPath(id)}?ref=${ref}`, { raw: true });

async function changeProject(id, message, edit, files = []) {
  let out;
  await commit(message, async ref => {
    out = await readAt(id, ref).catch(e => { if (e.status === 404) return { name: '', items: [] }; throw e; });
    const removed = edit(out) || [];
    return [file(jsonPath(id), { content: JSON.stringify(out, null, 1) }), ...files, ...removed.map(p => file(p, { sha: null }))];
  });
  return out;
}

/* الكلاينت يقرأ بدون مفتاح: نجرب المصدر الأحدث أول، وبعده البدائل */
async function loadProject(id) {
  let missing = false;
  for (const get of [
    () => readAt(id, BRANCH),
    async () => { const r = await fetch(RAW + jsonPath(id), { cache: 'no-store' }); if (!r.ok) throw new ApiError(r.status); return r.json(); },
    async () => { const r = await fetch(jsonPath(id), { cache: 'no-store' }); if (!r.ok) throw new ApiError(r.status); return r.json(); },
  ]) {
    try { return await get(); }
    catch (e) { if (e.status === 404) { missing = true; break; } }
  }
  if (missing) return null;
  throw new TypeError('offline');
}

/* ---------- السلايدر ---------- */
function picture(path, alt, cls, done, fail) {
  const srcs = local.has(path) ? [local.get(path)] : [path, RAW + path, RAW + path + '?r=1'];
  let i = 0;
  const img = h('img', { alt, className: cls || '', draggable: false, decoding: 'async' });
  img.onload = done;
  img.onerror = () => { if (++i < srcs.length) setTimeout(() => { img.src = srcs[i]; }, i > 1 ? 2500 : 0); else fail(); };
  img.src = srcs[0];
  return img;
}
function slider(it) {
  const msg = h('div', { className: 'msg' }, 'جاري تحميل الصور…');
  const fail = () => { msg.hidden = false; msg.textContent = 'ما تحمّلت الصورة. حدّث الصفحة بعد دقيقة.'; };
  let n = 0;
  const done = () => { if (++n === 2) { msg.hidden = true; box.classList.add('ready'); intro(); } };
  const knob = h('div', { className: 'knob' });
  knob.innerHTML = '<svg width="26" height="14" viewBox="0 0 26 14" fill="none" stroke="#161616" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 1 1 7l6 6M19 1l6 6-6 6"/></svg>';
  const box = h('div', { className: 'cmp', tabIndex: 0, role: 'slider', 'aria-label': 'مقارنة قبل وبعد' + (it.title ? ': ' + it.title : ''), 'aria-valuemin': 0, 'aria-valuemax': 100 },
    picture(it.after, 'بعد', '', done, fail),
    picture(it.before, 'قبل', 'b', done, fail),
    h('span', { className: 'tag r' }, 'قبل'), h('span', { className: 'tag l' }, 'بعد'),
    h('div', { className: 'bar' }, knob), msg);
  const ratio = it.w && it.h ? it.w / it.h : 1.5;
  box.style.aspectRatio = ratio;
 
  let x = 50;
  const set = v => {
    x = Math.max(0, Math.min(100, v));
    box.style.setProperty('--x', x + '%');
    box.setAttribute('aria-valuenow', Math.round(x));
    box.setAttribute('aria-valuetext', `${Math.round(100 - x)}% قبل`);
  };
  const move = e => { const r = box.getBoundingClientRect(); set((e.clientX - r.left) / r.width * 100); };
  /* أول ما توصل المقارنة للشاشة: الخط يمشي وحده ويوقف بالنص، حتى يبين أنه ينسحب */
  let raf = 0;
  const stop = () => { cancelAnimationFrame(raf); seen.disconnect(); };
  const seen = new IntersectionObserver(es => {
    if (!es.some(e => e.isIntersecting)) return;
    seen.disconnect();
    const t0 = performance.now(), D = 1500;
    const step = now => {
      const t = Math.min(1, Math.max(0, (now - t0) / D)), k = 1 - (1 - t) ** 4;
      set(88 - 38 * k - Math.sin(t * Math.PI) * 20 * (1 - t));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }, { threshold: 0.35 });
  const intro = () => { if (!calm && !touched) seen.observe(box); };
  let touched = false;
  const end = () => { if (box.classList.contains('drag')) { box.classList.remove('drag'); sound('drop'); } };
  box.addEventListener('pointerdown', e => { if (e.button || box.drawing) return; touched = true; stop(); box.setPointerCapture(e.pointerId); box.classList.add('drag'); sound('grab'); move(e); });
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('pointermove', e => { if (!box.drawing && box.hasPointerCapture(e.pointerId)) move(e); });
  box.addEventListener('keydown', e => {
    const to = { ArrowLeft: x - 4, ArrowRight: x + 4, Home: 0, End: 100 }[e.key];
    if (to !== undefined) { e.preventDefault(); touched = true; stop(); set(to); }
  });
  box.halt = () => { touched = true; stop(); };
  set(50);
  return box;
}

const PART = 20 * 1024 * 1024, MAX_VIDEO = 250 * 1024 * 1024;
const itemFiles = x => x ? [x.before, x.after, x.a?.f, ...(x.parts || []).map(q => q[0])].filter(Boolean) : [];
/* ---------- الفيديو ----------
   الملف مقسّم أجزاء بالمستودع (parts: [[المسار، الحجم]]). الـ service worker يجمعها ويشغلها مباشرة بدون تحميل كامل،
   وإذا ما متوفر نحمّل الأجزاء كلها أول. */
const swReady = 'serviceWorker' in navigator ? new Promise(ok => {
  if (navigator.serviceWorker.controller) return ok(true);
  navigator.serviceWorker.addEventListener('controllerchange', () => ok(true), { once: true });
  setTimeout(() => ok(!!navigator.serviceWorker.controller), 4000);
}) : Promise.resolve(false);
async function videoURL(it, progress, whole) {
  if (local.has(it.id)) return local.get(it.id);
  if (!whole && await swReady) return `stream/${it.id}?m=${encodeURIComponent(JSON.stringify({ t: it.mime, p: it.parts }))}`;
  const got = []; let n = 0; const all = it.parts.reduce((a, q) => a + q[1], 0);
  for (const [f, size] of it.parts) {
    let x = await fetch(f).catch(() => null); if (!x?.ok) x = await fetch(RAW + f);
    if (!x.ok) throw new ApiError(x.status);
    got.push(await x.arrayBuffer()); n += size; progress?.(n / all);
  }
  const url = URL.createObjectURL(new Blob(got, { type: it.mime })); local.set(it.id, url); return url;
}
function film(it) {
  const v = h('video', { playsInline: true, preload: 'metadata', disablePictureInPicture: true }), msg = h('div', { className: 'msg' }, 'جاري تحميل الفيديو…');
  const big = h('button', { type: 'button', className: 'bigplay', 'aria-label': 'تشغيل' });
  big.append(ic('play', 40));
  const box = h('div', { className: 'cmp film', tabIndex: 0, 'aria-label': 'فيديو' + (it.title ? ': ' + it.title : '') }, picture(it.after, '', '', () => box.classList.add('ready'), () => {}), v, msg, big);
  const ratio = it.w / it.h || 16 / 9;
  box.style.aspectRatio = ratio;
  let held = null, want = null, tried = false;
  const dur = () => Number.isFinite(v.duration) ? v.duration : it.d || 1;
  const load = async whole => {
    try { v.src = await videoURL(it, k => { msg.textContent = `جاري تحميل الفيديو… ${Math.round(k * 100)}%`; }, whole); v.load(); }
    catch { msg.hidden = false; msg.textContent = 'ما تحمّل الفيديو. حدّث الصفحة بعد دقيقة.'; }
  };
  v.onloadedmetadata = () => { msg.hidden = true; if (want != null) v.currentTime = want; tick(); };
  v.onseeked = () => { box.classList.add('live'); tick(); };
  v.onerror = () => { if (tried || !v.getAttribute('src')) { if (tried) { msg.hidden = false; msg.textContent = 'هذا المتصفح ما يكدر يشغل الفيديو.'; } return; } tried = true; msg.hidden = false; load(true); };
  const toggle = () => { if (v.paused) { if (held != null) { v.currentTime = held; held = null; } v.play().catch(() => {}); } else v.pause(); };
  big.onclick = toggle;
  const blink = h('span', { className: 'blink', 'aria-hidden': 'true' }); box.append(blink);
  const flash = () => { blink.replaceChildren(ic(v.paused ? 'pause' : 'play', 40)); blink.classList.remove('go'); void blink.offsetWidth; blink.classList.add('go'); };
  /* اختصارات الكيبورد: المسطرة أو K، الأسهم 5 ثواني، M للصوت */
  box.key = k => {
    if (k === ' ' || k === 'k') { toggle(); flash(); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { held = null; v.currentTime = Math.max(0, Math.min(dur(), v.currentTime + (k === 'ArrowLeft' ? -5 : 5))); }
    else if (k === 'm') v.muted = !v.muted;
    else return false;
    return true;
  };
  box.addEventListener('click', e => { if (!box.drawing && (e.target === box || e.target === v)) { toggle(); flash(); } });

  const play = iconBtn('play', 'تشغيل', toggle), time = h('span', { className: 'vt' }), mute = iconBtn('sound', 'كتم الصوت', () => { v.muted = !v.muted; }, 'mutebtn');
  const seek = h('input', { type: 'range', min: 0, max: 1, step: 'any', value: 0, 'aria-label': 'وقت الفيديو' }), dots = h('div', { className: 'dots' });
  seek.oninput = () => { held = null; v.currentTime = Number(seek.value); };
  const face = () => {
    const on = !v.paused; big.hidden = on || !!box.drawing || v.currentTime > 0.05; box.classList.toggle('live', on || v.currentTime > 0);
    play.replaceChildren(ic(on ? 'pause' : 'play')); play.setAttribute('aria-label', on ? 'إيقاف' : 'تشغيل'); mute.replaceChildren(ic(v.muted ? 'mute' : 'sound'));
  };
  const tick = () => { if (v.currentTime > 0.05) big.hidden = true; seek.max = dur(); seek.value = v.currentTime; seek.style.setProperty('--at', v.currentTime / dur() * 100 + '%'); time.textContent = `${clock(v.currentTime)} / ${clock(dur())}`; box.ontime?.(); };
  let raf = 0; const loop = () => { tick(); if (!v.paused) raf = requestAnimationFrame(loop); };
  v.onplay = () => { face(); cancelAnimationFrame(raf); loop(); box.onplaying?.(true); }; v.onpause = () => { face(); tick(); box.onplaying?.(false); }; v.onended = () => box.onfinish?.(); v.onvolumechange = face; v.ontimeupdate = tick;
  box.track = h('div', { className: 'track', dir: 'ltr' }, seek, dots); box.play = play; box.time = time; box.mute = mute; box.playing = () => !v.paused;
  box.now = () => Math.round((held ?? want ?? v.currentTime) * 100) / 100;
  box.held = () => held != null;
  box.halt = () => { v.pause(); big.hidden = true; };
  box.hold = s => { v.pause(); held = s; if (v.readyState) v.currentTime = s; else want = s; };
  v.addEventListener('seeked', () => { want = null; });
  v.addEventListener('play', () => { held = null; want = null; });
  box.dots = (list, go) => dots.replaceChildren(...list.map(({ n, i, done, hot }) => {
    const b = h('button', { type: 'button', className: 'dot' + (done ? ' solved' : '') + (hot ? ' hot' : ''), title: labelOf(n), 'aria-label': `ملاحظة ${i + 1} عند ${clock(n.s)}: ${labelOf(n)}`, onclick: () => go(n.id) });
    b.style.left = Math.min(100, n.s / dur() * 100) + '%'; return b;
  }));
  box.addEventListener('drawoff', face);
  face(); time.textContent = `0:00 / ${clock(it.d || 0)}`; load(false);
  return box;
}

/* ---------- الملاحظات ----------
   الملاحظة: { id, item, k: النوع, t: النص, p: [x,y,x,y,...] } والإحداثيات من 0 إلى 1000.
   السهم: أول نقطة راس السهم (المكان المقصود)، والثانية مكان مربع الكتابة.
   الموقع بدون سيرفر، فملاحظات العميل تنحط داخل رابط (بعد #n=) يرسله لصاحب الموقع، وهو يحفظها بالمشروع. */
const MAX_NOTES = 40, MAX_TEXT = 500;
const KINDS = ['pen', 'box', 'dot', 'arrow', 'text', 'circle']; // الترتيب ينحفظ بالروابط، فأي نوع جديد ينضاف بالأخير
const labelOf = n => n.t || 'تحديد بدون كتابة';
function cleanNote(n, items) {
  if (!n || !/^[a-z0-9]{4,16}$/.test(n.id) || !items.some(i => i.id === n.item) || !KINDS.includes(n.k)) return null;
  if (!Array.isArray(n.p) || n.p.length % 2 || n.p.length < 2 || n.p.length > 200 || !n.p.every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) return null;
  if (n.k === 'arrow' && n.p.length !== 4 || n.k === 'box' && ![4, 6].includes(n.p.length) || n.k === 'circle' && n.p.length !== 6) return null;
  return { id: n.id, item: n.item, k: n.k, ...(Number.isFinite(n.s) && n.s >= 0 && { s: Math.round(n.s * 100) / 100 }), t: String(n.t ?? '').slice(0, MAX_TEXT), p: n.p.map(Math.round), ...(n.by === 'me' && { by: 'me' }), ...(Number.isFinite(n.at) && { at: n.at }) };
}
const cleanNotes = (list, items) => (Array.isArray(list) ? list : []).slice(0, 200).map(n => cleanNote(n, items)).filter(Boolean);

async function pack(notes) {
  const rows = JSON.stringify(notes.map(n => [n.id, n.item, KINDS.indexOf(n.k), n.t, n.p.map((v, i) => i < 2 ? v : v - n.p[i - 2]), n.s]));
  const z = await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  let bin = ''; for (const b of new Uint8Array(z)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + 'e'; // حرف ثابت بالأخير حتى برامج المراسلة ما تقص الرابط
}
async function unpack(str) {
  if (str.length > 60000) throw new Error('long');
  const bytes = Uint8Array.from(atob(str.slice(0, -1).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const dec = new TextDecoder(); let out = '';
  for (;;) { const { done, value } = await rd.read(); if (done) break; out += dec.decode(value, { stream: true }); if (out.length > 300000) { rd.cancel(); throw new Error('long'); } }
  return JSON.parse(out).map(([id, item, k, t, d, s]) => { const p = []; d.forEach((v, i) => p.push(i < 2 ? v : v + p[i - 2])); return { id, item, k: KINDS[k], t, p, ...(s != null && { s }) }; });
}
const draftKey = id => 'photo-compare-notes-' + id;
function readDraft(id) { try { const d = JSON.parse(localStorage.getItem(draftKey(id))); if (Array.isArray(d?.notes)) return { notes: d.notes, replies: d.replies || [], done: d.done || [] }; } catch {} return { notes: [], replies: [], done: [] }; }
function writeDraft(id, d) { try { d.notes.length || d.replies.length ? localStorage.setItem(draftKey(id), JSON.stringify(d)) : localStorage.removeItem(draftKey(id)); } catch {} }

/* ---------- صندوق الملاحظات ---------- */
async function inboxRead(ids) {
  if (!INBOX || !ids.length) return {};
  const r = await (await fetch(`${INBOX}?p=${ids.join(',')}`, { cache: 'no-store' })).json();
  if (!r.ok) throw new Error('inbox');
  inboxV = r.v || 1;
  for (const k in r.ping || {}) pings.set(k, r.ping[k]);
  for (const k in r.notes) r.notes[k] = r.notes[k].map(n => { const m = /^(\w+)@([\d.]+)$/.exec(n.k); return m ? { ...n, k: m[1], s: Number(m[2]) } : n; });
  return r.notes;
}
let inboxV = 1;
const pings = new Map(); // آخر مرة رد بيها صاحب الموقع، حتى صفحة العميل تتحدث بسرعة
const inboxCall = q => fetch(`${INBOX}?${q}`, { cache: 'no-store' }).then(x => x.json()).catch(() => null);
/* وقت الملاحظة بالفيديو ينرسل داخل النوع: arrow@12.5 */
async function inboxSend(id, notes, name) {
  notes = notes.map(({ s, ...n }) => s == null ? n : { ...n, k: `${n.k}@${s}` });
  const r = await (await fetch(INBOX, { method: 'POST', body: JSON.stringify({ p: id, notes, name }) })).json();
  if (!r.ok) throw new Error(r.error);
}
const SEEN = 'photo-compare-seen';
function seenIds() { try { return new Set(JSON.parse(localStorage.getItem(SEEN)) || []); } catch { return new Set(); } }
function markSeen(ids) { try { localStorage.setItem(SEEN, JSON.stringify([...new Set([...seenIds(), ...ids])].slice(-3000))); } catch {} }
function ago(t) {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'هسه';
  const say = (n, one, two, few, many) => 'قبل ' + (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
  if (m < 60) return say(m, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة');
  if (m < 1440) return say(Math.round(m / 60), 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  if (m < 43200) return say(Math.round(m / 1440), 'يوم', 'يومين', 'أيام', 'يوم');
  return new Date(t).toLocaleDateString('ar-IQ', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* ---------- الإشعارات ---------- */
let missed = 0, swReg = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(x => { swReg = x; }).catch(() => {});
const bareTitle = () => document.title.replace(/^\(\d+\) /, '');
function alertNew(text) {
  sound('ring'); toast(text);
  if (!document.hidden) return;
  document.title = `(${++missed}) ${bareTitle()}`;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const o = { body: text, icon: 'icon.svg', tag: 'photo-compare', renotify: true, data: location.href, dir: 'rtl', lang: 'ar' };
  if (swReg) swReg.showNotification(bareTitle(), o).catch(() => {}); else try { new Notification(bareTitle(), o); } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && missed) { missed = 0; document.title = bareTitle(); } });
function bellButton() {
  if (!('Notification' in window) || Notification.permission !== 'default') return null;
  const b = h('button', { onclick: async () => {
    const p = await Notification.requestPermission(); b.remove();
    if (p === 'granted') { sound('ring'); toast('تفعّلت الإشعارات. خلي الصفحة مفتوحة حتى توصلك.'); } else toast('المتصفح منع الإشعارات. تكدر تسمح بيها من إعداداته.');
  } }, 'فعّل الإشعارات');
  return b;
}
/* يعيد الفحص كل فترة ما دامت الصفحة معروضة */
function repeat(el, ms, run) {
  const t = setInterval(() => { if (!el.isConnected) clearInterval(t); else run(); }, ms);
}

const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/* تبسيط خط القلم حتى يبقى الرابط قصير */
function thin(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts.at(-1), len = Math.hypot(bx - ax, by - ay);
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i], d = len ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / len : Math.hypot(x - ax, y - ay);
    if (d > far) { far = d; at = i; }
  }
  return far <= eps ? [pts[0], pts.at(-1)] : [...thin(pts.slice(0, at + 1), eps).slice(0, -1), ...thin(pts.slice(at), eps)];
}
const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  circle: '<circle cx="12" cy="12" r="8"/>', arrow: '<path d="M19 5 6 18M6 9v9h9"/>', box: '<rect x="4" y="5.5" width="16" height="13" rx="2"/>', pen: '<path d="m4 20 1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.800z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', small: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
  note: '<path d="M4 5h16v11h-9l-4.500 4v-4H4zM12 7.700v5.600M9.200 10.500h5.600"/>', eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>', hide: '<path d="M4 4l16 16M9.500 5.900A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.700M6.200 7.700A16 16 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-.900"/>',
  sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>', pause: '<path d="M8.500 6v12M15.500 6v12" stroke-width="3.600"/>', send: '<path d="M20 4 3.500 10.500l6.500 3.500 3.500 6.500z"/>', ok: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
};
function ic(name, size = 24) { const e = h('span', { className: 'ic', 'aria-hidden': 'true' }); e.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`; return e; }
const iconBtn = (name, label, onclick, cls = '') => h('button', { type: 'button', className: 'ib ' + cls, 'aria-label': label, title: label, onclick }, ic(name));

function bounds(n) {
  const p = n.k === 'arrow' ? [n.p[0], n.p[1], n.p[0], n.p[1]] : n.k === 'circle' || n.k === 'box' ? n.p.slice(0, 4) : n.p;
  const xs = p.filter((_, i) => !(i % 2)), ys = p.filter((_, i) => i % 2);
  return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
}
/* وين تنكتب الملاحظة: المكان اللي اختاره العميل، أو الجهة الفارغة يم الشكل */
function anchor(n) {
  if (n.k === 'arrow') return n.p.slice(2, 4);
  if ((n.k === 'circle' || n.k === 'box') && n.p.length === 6) return n.p.slice(4, 6);
  const b = bounds(n), cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2, lim = (x, y) => [x, y].map(v => Math.round(Math.max(40, Math.min(960, v))));
  if (b.l > 330 || b.r < 670) return 1000 - b.r >= b.l ? lim(b.r + 180, cy - 90) : lim(b.l - 180, cy - 90);
  return b.b < 720 ? lim(cx, b.b + 130) : lim(cx, b.t - 130);
}
/* الشكل نفسه وخط منه لمربع الكتابة */
function shape(n, ratio = 1.5, end = anchor(n)) {
  const g = document.createElementNS(NS, 'g');
  if (n.k === 'dot' || n.k === 'text') return g;
  const [ex, ey] = end; let d;
  if (n.k === 'arrow') {
    const [x, y] = n.p, a = Math.atan2(ey - y, (ex - x) * ratio), len = Math.hypot(ey - y, (ex - x) * ratio), L = Math.min(55, len * 0.6);
    const wing = t => `${x + Math.cos(a + t) * L / ratio} ${y + Math.sin(a + t) * L}`;
    d = `M${ex} ${ey}L${x} ${y}M${wing(0.5)}L${x} ${y}L${wing(-0.5)}`;
  } else if (n.k === 'pen') {
    d = 'M'; let best = 1e9, at = [0, 0];
    for (let i = 0; i < n.p.length; i += 2) { const x = n.p[i], y = n.p[i + 1], q = Math.hypot((x - ex) * ratio, y - ey); d += `${i ? 'L' : ''}${x} ${y}`; if (q < best) { best = q; at = [x, y]; } }
    d += `M${at[0]} ${at[1]}L${ex} ${ey}`;
  } else {
    const b = bounds(n), cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2, rx = Math.max(1, (b.r - b.l) / 2), ry = Math.max(1, (b.b - b.t) / 2), dx = ex - cx, dy = ey - cy;
    d = n.k === 'circle' ? `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0` : `M${b.l} ${b.t}H${b.r}V${b.b}H${b.l}Z`;
    const k = n.k === 'circle' ? 1 / (Math.hypot(dx / rx, dy / ry) || 1) : Math.min(rx / (Math.abs(dx) || 1e-6), ry / (Math.abs(dy) || 1e-6));
    if (k < 1) d += `M${cx + dx * k} ${cy + dy * k}L${ex} ${ey}`;
  }
  for (const c of ['under', 'ink']) { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); e.setAttribute('class', c); g.append(e); }
  return g;
}
/* يحط مربع الكتابة على مكانه بدون ما يطلع من الصورة أو يغطي الشكل، ويرجع مركزه */
function placeCallout(el, n, W, H) {
  const [X, Y] = anchor(n).map((v, i) => v / 1000 * (i ? H : W)), b = bounds(n), w = el.offsetWidth, hh = el.offsetHeight, m = 6, pad = n.k === 'arrow' ? 16 : 8;
  const a = { l: b.l / 1000 * W - pad, r: b.r / 1000 * W + pad, t: b.t / 1000 * H - pad, b: b.b / 1000 * H + pad };
  const fit = (v, size, max) => Math.max(m, Math.min(max - size - m, v));
  let l = fit(X - w / 2, w, W), t = fit(Y - hh / 2, hh, H);
  const hits = (l, t) => l < a.r && l + w > a.l && t < a.b && t + hh > a.t;
  if (hits(l, t)) {
    const far = ([x, y]) => Math.hypot(x + w / 2 - X, y + hh / 2 - Y);
    const spot = [[a.r, t], [a.l - w, t], [l, a.b], [l, a.t - hh]].map(([x, y]) => [fit(x, w, W), fit(y, hh, H)]).filter(p => !hits(...p)).sort((p, q) => far(p) - far(q))[0];
    if (spot) [l, t] = spot;
  }
  el.style.left = l + 'px'; el.style.top = t + 'px';
  return [(l + w / 2) / W * 1000, (t + hh / 2) / H * 1000];
}

/* صورة وحدة بدون مقارنة */
function still(it) {
  const box = h('div', { className: 'cmp still' }, picture(it.after, it.title || 'صورة', '', () => box.classList.add('ready'), () => {}));
  box.style.aspectRatio = it.w / it.h || 1.5; box.halt = () => {}; return box;
}
/* ---------- العارض ----------
   ctx: { notes(itemId), isDone(id), isDraft(id), canAdd(), add(note), jump(id), drafts(), review(), admin, name(it) } */
let lastTool = 'circle', byKeyboard = false;
addEventListener('pointerdown', () => { byKeyboard = false; }, true); addEventListener('keydown', e => { if (e.key === 'Tab') byKeyboard = true; }, true);
function annotated(it, ctx) {
  const video = it.type === 'video', box = video ? film(it) : it.type === 'photo' ? still(it) : slider(it), ratio = it.w && it.h ? it.w / it.h : 1.5;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 1000'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'marks'); svg.setAttribute('aria-hidden', 'true');
  const pins = h('div', { className: 'pins' });
  const caption = h('button', { type: 'button', className: 'caption', hidden: true, title: 'إخفاء', onclick: () => { hot = null; draw(); } });
  caption.addEventListener('pointerdown', e => e.stopPropagation());
  box.append(svg, pins, caption);
  let tool = '', live = null, pts = null, composer = null, hidden = false, hot = null, wasFull = false, shown = '';
  const isFull = () => viewer.classList.contains('full');
  const near = n => n.id === hot ? Math.abs(box.now() - n.s) < 0.25 || box.held() : Math.abs(box.now() - n.s) < 0.7;
  const visible = () => video ? ctx.notes(it.id).filter(n => n.s != null && near(n)).map(n => n.id).join() + hot : '';

  /* ---- الرسم ---- */
  function put(n, i) {
    const done = ctx.isDone(n.id), cls = (hot === n.id ? ' hot' : '') + (done ? ' solved' : ''), num = done ? '✓' : String(i + 1), mine = n === live;
    const show = () => { hot = hot === n.id ? null : n.id; draw(); ctx.jump(hot); };
    const c = h('button', { type: 'button', className: 'callout' + cls + (mine ? ' mine' : ''), 'aria-label': `ملاحظة ${i + 1}: ${labelOf(n)}`, onclick: mine ? null : show }, !mine && h('b', {}, num), (n.t || mine) && h('span', { dir: 'auto' }, n.t || 'اكتب ملاحظتك…'));
    c.addEventListener('pointerdown', e => { e.stopPropagation(); if (mine && n.k !== 'pen') carry(e, c); });
    pins.append(c);
    const end = placeCallout(c, n, box.clientWidth, box.clientHeight), g = shape(n, ratio, end);
    g.setAttribute('class', cls.trim()); svg.append(g);
    const s = c.lastChild;
    if (hot === n.id && s.scrollHeight <= s.clientHeight + 2) caption.hidden = true; // المربع يكفي
  }
  function draw() {
    const ns = ctx.notes(it.id), i0 = ns.findIndex(n => n.id === hot);
    svg.replaceChildren(); pins.replaceChildren(); shown = visible();
    caption.hidden = i0 < 0 || !!tool; if (i0 >= 0) caption.replaceChildren(h('b', {}, String(i0 + 1)), h('span', { dir: 'auto' }, labelOf(ns[i0])));
    if (video) box.dots(ns.map((n, i) => ({ n, i, done: ctx.isDone(n.id), hot: n.id === hot })).filter(x => x.n.s != null), id => { focus(id); ctx.jump(id); });
    if (box.clientWidth) {
      if (!hidden && !tool) ns.forEach((n, i) => { if (n.k !== 'text' && !(video && n.s != null && !near(n))) put(n, i); });
      if (live) composer ? (put(live, ns.length), frame()) : svg.append(shape(live, ratio, live.k === 'arrow' ? live.p.slice(2) : [(bounds(live).l + bounds(live).r) / 2, (bounds(live).t + bounds(live).b) / 2]));
    }
    eye.hidden = !ns.some(n => n.k !== 'text'); eye.replaceChildren(ic(hidden ? 'hide' : 'eye')); eye.setAttribute('aria-label', hidden ? 'أظهر الرسم' : 'أخفي الرسم'); eye.title = eye.getAttribute('aria-label');
    const k = ctx.drafts(); sendBtn.hidden = !k; sendBtn.setAttribute('aria-label', `راجع وأرسل ${k}`); sendBtn.replaceChildren(ic('send', 20), h('span', { className: 'lbl' }, 'أرسل'), String(k));
  }
  /* سحب مربع الكتابة لمكان ثاني والخط يمشي وياه */
  function carry(e, c) {
    e.preventDefault(); const r = box.getBoundingClientRect(), q = live.k === 'arrow' ? 2 : 4;
    const move = ev => { live.p[q] = Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * 1000); live.p[q + 1] = Math.round(Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)) * 1000); draw(); };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); };
    addEventListener('pointermove', move); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  }

  /* ---- تعديل الشكل بعد رسمه: مسكه من النص يحركه، ومن النقاط يكبره أو يصغره ---- */
  let held0 = null;
  const corners = n => { const b = bounds(n); return n.k === 'arrow' ? [[n.p[0], n.p[1]]] : n.k === 'pen' ? [] : [[b.l, b.t], [b.r, b.t], [b.r, b.b], [b.l, b.b]]; };
  const frame = () => {
    const b = bounds(live);
    if (live.k !== 'arrow') { const f = h('div', { className: 'frame' }); Object.assign(f.style, { left: b.l / 10 + '%', top: b.t / 10 + '%', width: (b.r - b.l) / 10 + '%', height: (b.b - b.t) / 10 + '%' }); pins.prepend(f); }
    for (const [x, y] of corners(live)) { const e = h('i', { className: 'handle' }); e.style.left = x / 10 + '%'; e.style.top = y / 10 + '%'; pins.append(e); }
  };
  function takeShape(e) {
    const [x, y] = at(e), W = box.clientWidth / 1000, H = box.clientHeight / 1000, b = bounds(live), pad = 24;
    const i = corners(live).findIndex(([a, c]) => Math.hypot((a - x) * W, (c - y) * H) < pad);
    let on = i >= 0 || (x > b.l - pad / W && x < b.r + pad / W && y > b.t - pad / H && y < b.b + pad / H);
    if (!on && live.k === 'arrow') { const [hx, hy, tx, ty] = live.p, L = Math.hypot((tx - hx) * W, (ty - hy) * H) || 1, u = Math.max(0, Math.min(1, ((x - hx) * W * (tx - hx) * W + (y - hy) * H * (ty - hy) * H) / (L * L))); on = Math.hypot((hx + (tx - hx) * u - x) * W, (hy + (ty - hy) * u - y) * H) < pad; }
    if (!on) return;
    e.preventDefault(); box.setPointerCapture(e.pointerId); sound('grab'); held0 = { i, x, y, p: [...live.p], b };
  }
  function moveShape(e) {
    const [x, y] = at(e), { i, p, b } = held0, tail = live.k === 'circle' || live.k === 'box' ? p.slice(4) : [];
    if (i >= 0 && live.k === 'arrow') live.p = [x, y, p[2], p[3]];
    else if (i >= 0 && live.k === 'circle') live.p = [...ring([(b.l + b.r) / 2, (b.t + b.b) / 2].map(Math.round), Math.max(25, Math.abs(x - (b.l + b.r) / 2) * ratio, Math.abs(y - (b.t + b.b) / 2))), ...tail];
    else if (i >= 0) { const ox = i === 0 || i === 3 ? b.r : b.l, oy = i < 2 ? b.b : b.t; live.p = [Math.min(ox, x), Math.min(oy, y), Math.max(ox, x), Math.max(oy, y), ...tail]; }
    else {
      const all = live.k === 'arrow' ? { l: Math.min(p[0], p[2]), r: Math.max(p[0], p[2]), t: Math.min(p[1], p[3]), b: Math.max(p[1], p[3]) } : b;
      const dx = Math.max(-all.l, Math.min(1000 - all.r, x - held0.x)), dy = Math.max(-all.t, Math.min(1000 - all.b, y - held0.y));
      live.p = p.map((v, j) => Math.round(Math.max(0, Math.min(1000, v + (j % 2 ? dy : dx)))));
    }
    draw();
  }

  /* ---- إضافة ملاحظة ---- */
  const TOOLS = { circle: 'دائرة', arrow: 'سهم', box: 'مربع', pen: 'قلم' };
  const TIPS = { circle: 'اضغط على المكان، واسحب حتى تكبر الدائرة', arrow: 'اسحب من مكان فاضي لحد المكان اللي تقصده', box: 'اسحب مربع حول المكان', pen: 'ارسم حول المكان بإصبعك' };
  const toolBtns = Object.entries(TOOLS).map(([k, name]) => h('button', { type: 'button', 'data-tool': k, 'aria-pressed': 'false', onclick: () => choose(k) }, ic(k), name));
  const tip = h('p', { className: 'tip', role: 'status' });
  const drawBar = h('div', { className: 'drawbar' }, ...toolBtns, iconBtn('close', 'إلغاء', () => endNote()));
  function choose(k) {
    tool = lastTool = k; tip.textContent = TIPS[k]; live = null;
    toolBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === k))); draw();
  }
  function startNote(old) {
    if (!old?.id && !ctx.canAdd()) return toast(`وصلت للحد الأعلى: ${MAX_NOTES} ملاحظة.`);
    wasFull = isFull(); box.halt(); box.drawing = true; hot = null; hidden = false;
    grow(true); viewer.classList.add('draw'); choose(lastTool);
    if (old?.id) { if (video && old.s != null) box.hold(old.s); tool = old.k; live = { ...old, p: [...old.p] }; compose(old); }
  }
  function endNote() {
    composer?.remove(); composer = null; live = null; pts = held0 = null; tool = ''; document.activeElement?.blur?.();
    viewer.classList.remove('draw', 'typing'); box.drawing = false; if (!wasFull) grow(false);
    if (video) box.dispatchEvent(new Event('drawoff')); draw();
  }
  function compose(old) {
    const t = h('textarea', { value: live.t, maxLength: MAX_TEXT, rows: 2, placeholder: 'اكتب ملاحظتك…', 'aria-label': 'نص الملاحظة', dir: 'auto', oninput: () => { live.t = t.value; draw(); } });
    const ok = h('button', { type: 'submit', className: 'yes' }, ctx.admin ? 'إرسال' : 'حفظ');
    composer = h('form', { className: 'composer' }, t, h('div', { className: 'row' }, ok, h('button', { type: 'button', onclick: () => { composer.remove(); composer = null; viewer.classList.remove('typing'); choose(tool); } }, 'ارسم من جديد'), h('button', { type: 'button', className: 'plain', onclick: () => endNote() }, 'إلغاء')));
    composer.onsubmit = async e => {
      e.preventDefault(); const n = live; n.t = t.value.trim(); if (!n.t) return t.focus();
      ok.disabled = true;
      try { await (old ? ctx.update(n) : ctx.add(n)); sound('done'); endNote(); toast(old ? 'انحفظ التعديل.' : ctx.admin ? 'انضافت الملاحظة.' : 'انحفظت مسودة. أرسلها من تخلص.'); }
      catch (err) { toast(explain(err)); ok.disabled = false; }
    };
    viewer.append(composer); viewer.classList.add('typing'); draw(); t.focus({ preventScroll: true });
  }
  const at = e => { const r = box.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map(v => Math.round(Math.max(0, Math.min(1, v)) * 1000)); };
  const ring = ([x, y], r) => [x - r / ratio, y - r, x + r / ratio, y + r].map(v => Math.round(Math.max(0, Math.min(1000, v))));
  box.addEventListener('pointerdown', e => {
    if (!tool || e.button || !e.isPrimary) return;
    if (composer) return takeShape(e);
    e.preventDefault(); box.setPointerCapture(e.pointerId); sound('grab');
    pts = [at(e)]; live = { id: newId(8), item: it.id, k: tool, t: '', at: Date.now(), ...(video && { s: box.now() }), p: [...pts[0], ...(tool === 'pen' ? [] : pts[0])] }; draw();
  });
  box.addEventListener('pointermove', e => {
    if (held0 && e.isPrimary) return moveShape(e);
    if (!pts || !e.isPrimary) return;
    const q = at(e), o = pts[0];
    if (tool === 'pen') { pts.push(q); live.p = pts.flat(); }
    else if (tool === 'circle') live.p = ring(o, Math.hypot((q[0] - o[0]) * ratio, q[1] - o[1]));
    else if (tool === 'box') live.p = [Math.min(o[0], q[0]), Math.min(o[1], q[1]), Math.max(o[0], q[0]), Math.max(o[1], q[1])];
    else live.p = [...q, ...o]; // الراس وين ما وصل الإصبع، والكتابة ببداية السحب
    draw();
  });
  const finish = e => {
    if (held0 && e.isPrimary) { held0 = null; return sound('drop'); }
    if (!pts || !e.isPrimary) return;
    if (e.type === 'pointercancel') { pts = null; live = null; return draw(); }
    const xs = live.p.filter((_, i) => !(i % 2)), ys = live.p.filter((_, i) => i % 2), small = live.k === 'arrow' ? 60 : 25;
    if (Math.max(...xs) - Math.min(...xs) < small && Math.max(...ys) - Math.min(...ys) < small) { if (live.k !== 'box') live.k = 'circle'; live.p = ring(pts[0], 90); } // ضغطة بس: دائرة جاهزة
    if (live.k === 'pen') { let eps = 3, q = thin(pts, eps); while (q.length > 70) q = thin(pts, eps *= 1.5); live.p = q.flat(); }
    if (live.k === 'circle' || live.k === 'box') live.p = [...live.p, ...anchor(live)];
    pts = null; compose();
  };
  box.addEventListener('pointerup', finish); box.addEventListener('pointercancel', finish);

  /* ---- الأزرار فوق العرض ---- */
  const eye = iconBtn('eye', 'أخفي الرسم', () => { hidden = !hidden; draw(); }), sendBtn = h('button', { type: 'button', className: 'sendb', onclick: () => ctx.review() });
  const fullBtn = iconBtn('full', 'ملء الشاشة', () => fullscreen(!isFull()));
  const noteBtn = h('button', { type: 'button', className: 'yes point', onclick: () => startNote() }, ic('note', 22), 'ملاحظة');
  const hud = h('div', { className: 'hud' },
    h('div', { className: 'htop' }, h('strong', {}, ctx.name(it)), iconBtn('close', 'خروج من ملء الشاشة', () => fullscreen(false))),
    h('div', { className: 'hbot' }, video && box.track, h('div', { className: 'hrow', dir: 'ltr' }, video && [box.play, box.mute, box.time], h('i', { className: 'gap' }), eye, sendBtn, noteBtn, fullBtn)));
  const stage = h('div', { className: 'stage' }, box);
  const viewer = h('div', { className: 'viewer' + (video ? ' isvideo' : '') }, stage, hud, tip, drawBar);
  viewer.style.setProperty('--ratio', ratio);

  function grow(on) {
    viewer.classList.toggle('full', on); document.body.classList.toggle('locked', on);
    fullBtn.replaceChildren(ic(on ? 'small' : 'full')); fullBtn.title = on ? 'خروج' : 'ملء الشاشة'; fullBtn.setAttribute('aria-label', fullBtn.title);
  }
  /* الآيفون ما يدعم ملء الشاشة لغير الفيديو، فنكبّر العارض بنفسه على كل الأجهزة */
  function fullscreen(on) {
    grow(on);
    if (on) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  const left = () => { if (!viewer.isConnected) document.removeEventListener('fullscreenchange', left); else if (!document.fullscreenElement && isFull()) { wasFull = false; if (!box.drawing) grow(false); } };
  document.addEventListener('fullscreenchange', left);

  /* الأزرار تختفي وقت التشغيل مثل أي مشغل فيديو */
  let idle = 0, slept = false;
  const wake = () => { slept = viewer.classList.contains('idle'); viewer.classList.remove('idle'); clearTimeout(idle); if (video) idle = setTimeout(() => { if (box.playing()) viewer.classList.add('idle'); }, 2600); };
  viewer.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') wake(); }); viewer.addEventListener('pointerdown', wake, true); viewer.addEventListener('focusin', () => { const was = slept; wake(); slept = was; });
  if (video) {
    box.onplaying = on => { viewer.classList.toggle('playing', on); wake(); };
    box.onfinish = () => { if (ctx.drafts()) { if (document.fullscreenElement || isFull()) fullscreen(false); ctx.review(true); } };
    box.ontime = () => { if (hot && !box.held()) hot = null; if (visible() !== shown && !box.drawing) draw(); };
  }
  /* لوحة مفاتيح الموبايل: نرفع خانة الكتابة فوقها */
  const kb = () => viewer.style.setProperty('--kb', Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) + 'px');
  if (window.visualViewport) { visualViewport.addEventListener('resize', kb); visualViewport.addEventListener('scroll', kb); }
  function focus(id) {
    const n = ctx.notes(it.id).find(x => x.id === id);
    hidden = false; hot = id;
    if (video && n?.s != null) box.hold(n.s);
    draw();
  }
  const keys = e => {
    if (!viewer.isConnected) return document.removeEventListener('keydown', keys, true);
    const t = e.target, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'Escape' && !document.querySelector('dialog[open]')) { if (box.drawing) endNote(); else if (isFull()) fullscreen(false); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || box.drawing || document.querySelector('dialog[open]') || t.closest?.('textarea,input:not([type=range]),.cmp[role=slider]')) return;
    if (k === ' ' && byKeyboard && t.closest?.('button,a,summary')) return; // اللي يتنقل بزر Tab
    if (k === 'f') fullscreen(!isFull()); else if (k === 'n') startNote(); else if (!video || !box.key(k)) return;
    e.preventDefault(); t.closest?.('button')?.blur(); wake();
  };
  document.addEventListener('keydown', keys, true);
  let lastW = 0;
  new ResizeObserver(() => { if (box.clientWidth !== lastW && !pts) { lastW = box.clientWidth; draw(); } }).observe(box);
  draw();
  return { edit: startNote, el: viewer, draw: () => { if (!box.drawing) draw(); }, now: video ? box.now : null, pause: video ? box.halt : null, leave: () => { if (box.drawing) endNote(); if (isFull()) fullscreen(false); }, focus: id => { focus(id); if (!isFull()) box.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' }); } };
}

/* ---------- تجهيز الصور ---------- */
async function prepare(f) {
  let bmp;
  try { bmp = await createImageBitmap(f); }
  catch { throw new Error(`المتصفح ما يكدر يفتح "${f.name}". استخدم JPG أو PNG أو WebP.`); }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  return { blob, w: c.width, h: c.height, url: URL.createObjectURL(blob) };
}
function picker(label, onchange) {
  const st = { img: null, busy: null };
  const span = h('span', {}, h('b', {}, label), h('small', { className: 'dim' }, 'اضغط واختار صورة'));
  const input = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'صورة ' + label });
  const box = h('div', { className: 'pick' }, input, span);
  const take = f => {
    if (!f) return;
    st.img = null; onchange('جاري تجهيز الصورة…');
    st.busy = prepare(f).then(p => {
      st.img = p; box.querySelector('img')?.remove();
      box.prepend(h('img', { src: p.url, alt: '' })); box.classList.add('has'); onchange('');
    }).catch(e => { box.querySelector('img')?.remove(); box.classList.remove('has'); onchange(e.message, true); });
  };
  input.onchange = () => take(input.files[0]);
  box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('over'); take(e.dataTransfer.files[0]); });
  st.el = box;
  return st;
}

/* ---------- معاينة المصغرة ----------
   صورتنا بين فيديوات ثانية، مثل ما يشوفها الجمهور. الفيديوات الحقيقية يختارها صاحب الموقع بروابطها،
   وصورها تنعرض من سيرفر يوتيوب مباشرة وما تنحفظ عندنا. إذا ماكو روابط كافية نكمل بمصغرات تجريبية مرسومة هنا. */
const ytId = s => /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(s)?.[1] || (/^[\w-]{11}$/.test(s.trim()) ? s.trim() : null);
const YT_KEY = 'photo-compare-yt';
async function ytInfo(v) {
  const link = encodeURIComponent('https://www.youtube.com/watch?v=' + v);
  for (const u of [`https://www.youtube.com/oembed?format=json&url=${link}`, `https://noembed.com/embed?url=${link}`]) {
    const x = await fetch(u, { signal: AbortSignal.timeout(7000) }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (x?.title) return { v, t: String(x.title).slice(0, 150), c: String(x.author_name || '').slice(0, 80) };
  }
  return { v, t: '', c: '' };
}
/* خانات إعداد المصغرة، نفسها بالإضافة وبالتعديل */
function ytFields(old) {
  let last = {}; try { last = JSON.parse(localStorage.getItem(YT_KEY)) || {}; } catch {}
  const from = old || last, on = h('input', { type: 'checkbox', className: 'tick', checked: !!old });
  const ch = h('input', { type: 'text', maxLength: 80, value: from.ch || '', placeholder: 'اسم قناتك أو قناة العميل' });
  const links = h('textarea', { rows: 4, dir: 'ltr', placeholder: 'https://www.youtube.com/watch?v=…', value: (from.rivals || []).map(r => 'https://youtu.be/' + r.v).join('\n') });
  const more = h('div', { className: 'ytmore', hidden: !old }, h('label', { className: 'f' }, 'اسم القناة', ch),
    h('label', { className: 'f' }, 'فيديوات حقيقية تظهر يمها (كل رابط بسطر، لحد 20)', links),
    h('p', { className: 'dim' }, 'افتح يوتيوب، وانسخ روابط فيديوات تشبه محتواك. إذا تركتها فارغة، تظهر مصغرات تجريبية.'));
  on.onchange = () => { more.hidden = !on.checked; };
  return {
    el: h('div', { className: 'f' }, h('label', { className: 'row check' }, on, 'هاي صورة مصغرة ليوتيوب'), more),
    async value() {
      if (!on.checked) return null;
      const ids = [...new Set(links.value.split(/\s+/).map(ytId).filter(Boolean))].slice(0, 20), had = new Map((from.rivals || []).filter(r => r.t).map(r => [r.v, r]));
      const yt = { ch: ch.value.trim(), rivals: await Promise.all(ids.map(v => had.get(v) || ytInfo(v))) };
      try { localStorage.setItem(YT_KEY, JSON.stringify(yt)); } catch {}
      return yt;
    },
  };
}
const SAMPLES = [['القصة اللي محد حچاها', 'حكايات الليل', '#3b1d4a', '#e0523f', 'القصة كاملة'], ['ليش اختفت هاي المدينة؟', 'خريطة', '#0d3b45', '#f2b134', 'اختفت؟'], ['أغرب رسالة وصلت بالبريد', 'صندوق الأسرار', '#5b1a1a', '#f6e7c1', 'الرسالة'], ['عشت أسبوع بدون كهرباء', 'تجربة', '#1e2f20', '#9ad14b', '7 أيام'], ['سر البيت القديم بآخر الشارع', 'حكايات الليل', '#15202e', '#7fb7e6', 'لا تدخل'], ['رحلة 1000 كيلومتر بالصحراء', 'على الطريق', '#7a4a1c', '#ffe1a0', '1000 كم'],
  ['الطباخ اللي خسر كل شي ورجع', 'ناس', '#4a1230', '#ff9bb3', 'من الصفر'], ['شلون انبنى أطول جسر؟', 'كيف صار', '#173a5e', '#ffffff', 'الجسر'], ['3 قرارات غيّرت حياته', 'ناس', '#2c2c2c', '#ff6a3d', '3 قرارات'], ['الجزيرة اللي ممنوع تزورها', 'خريطة', '#064a4a', '#ffdf5d', 'ممنوع'], ['آخر مكالمة قبل العاصفة', 'صندوق الأسرار', '#1a1a3a', '#b9a6ff', 'آخر مكالمة']];
function sampleArt([, , a, b, word], i) {
  const art = [`<circle cx="470" cy="150" r="118" fill="${b}"/>`, `<path d="M330 360 480 70l160 290z" fill="${b}"/>`, `<rect x="380" y="60" width="200" height="240" rx="18" transform="rotate(9 480 180)" fill="${b}"/>`, `<path d="M300 300q90-210 170-60t170-90v210H300z" fill="${b}"/>`][i % 4];
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="#0b0b0b"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/>${art}<text x="40" y="312" font-family="Tahoma,Arial,sans-serif" font-weight="700" font-size="74" fill="#fff" stroke="#000" stroke-width="10" paint-order="stroke" direction="rtl" text-anchor="end">${word}</text></svg>`);
}
function rivalPic(v) {
  const img = h('img', { alt: '', loading: 'lazy' }), next = () => { if (!img.src.includes('mqdefault')) img.src = `https://i.ytimg.com/vi/${v}/mqdefault.jpg`; };
  img.onerror = next; img.onload = () => { if (img.naturalWidth <= 120) next(); }; // يوتيوب يرجع صورة رمادية صغيرة إذا الحجم الكبير مو موجود
  img.src = `https://i.ytimg.com/vi/${v}/hq720.jpg`; return img;
}
/* يرجع أزرار العرض ولوحة المعاينة. show(false) يعني ارجع للصورة نفسها */
function feedPreview(it, title, show) {
  let mode = '', version = 'after', spot = 1, loud = false;
  const MODES = { '': 'الصورة', home: 'الرئيسية', search: 'البحث', next: 'الاقتراحات' };
  const el = h('section', { className: 'feed', hidden: true, 'aria-label': 'معاينة المصغرة' });
  const tabs = h('div', { className: 'seg', role: 'group', 'aria-label': 'طريقة العرض' }, Object.entries(MODES).map(([k, name]) => h('button', { type: 'button', 'data-mode': k, 'aria-pressed': String(!k), onclick: () => { mode = k; tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === k))); el.hidden = !k; show(!!k); if (k) draw(); else full(false); } }, name)));
  const full = on => { el.classList.toggle('full', on); document.body.classList.toggle('locked', on); };
  const rivals = (it.yt.rivals || []).filter(r => /^[\w-]{11}$/.test(r?.v));
  const others = [...rivals.map(r => ({ pic: () => rivalPic(r.v), t: r.t, c: r.c })), ...SAMPLES.map((x, i) => ({ pic: () => h('img', { alt: '', src: sampleArt(x, i) }), t: x[0], c: x[1] }))].slice(0, Math.max(11, rivals.length));
  const card = x => h('article', { className: 'vid' + (x.ours ? ' ours' : '') + (x.ours && loud ? ' loud' : '') }, h('div', { className: 'vpic' }, x.pic()),
    h('div', { className: 'vinfo' }, h('span', { className: 'ava', 'aria-hidden': 'true' }, (x.c || '؟').trim()[0]), h('div', {}, h('h3', { dir: 'auto' }, x.t || h('i', { className: 'bone' })), h('p', { dir: 'auto' }, x.c || h('i', { className: 'bone short' })))));
  function draw() {
    const all = [...others]; all.splice(Math.min(spot, all.length), 0, { ours: true, pic: () => picture(it[version], 'المصغرة', '', () => {}, () => {}), t: title, c: it.yt.ch || 'قناتك' });
    const list = h('div', { className: 'vids' }, all.map(card));
    const search = h('div', { className: 'fbar' }, h('span', { className: 'fsearch' }, mode === 'search' ? title : 'بحث'));
    const player = mode === 'next' && h('div', { className: 'fplay' }, h('div', { className: 'fscreen' }, ic('play', 46)), h('i', { className: 'bone' }), h('i', { className: 'bone short' }));
    const pos = el.scrollTop;
    el.className = `feed ${mode}${el.classList.contains('full') ? ' full' : ''}`;
    el.replaceChildren(h('div', { className: 'ftools' },
      it.before && h('div', { className: 'seg small' }, [['before', 'قبل'], ['after', 'بعد']].map(([k, name]) => h('button', { type: 'button', 'aria-pressed': String(version === k), onclick: () => { version = k; draw(); } }, name))),
      h('button', { type: 'button', onclick: () => { loud = !loud; draw(); if (loud) el.querySelector('.ours').scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' }); } }, loud ? 'أخفي التحديد' : 'وين صورتنا؟'),
      h('button', { type: 'button', onclick: () => { const n = Math.min(all.length, 7); spot = (spot + 1 + Math.floor(Math.random() * (n - 2))) % n; draw(); } }, 'بدّل مكانها'),
      iconBtn(el.classList.contains('full') ? 'small' : 'full', el.classList.contains('full') ? 'خروج' : 'ملء الشاشة', () => { full(!el.classList.contains('full')); draw(); })),
      search, h('div', { className: 'fbody' }, player, list));
    el.scrollTop = pos;
  }
  const esc = e => { if (!el.isConnected) return document.removeEventListener('keydown', esc); if (e.key === 'Escape' && el.classList.contains('full')) { full(false); draw(); } };
  document.addEventListener('keydown', esc);
  return { tabs, el, leave: () => full(false) };
}

/* ---------- إضافة صور أو فيديو ---------- */
async function readVideo(f) {
  if (f.size > MAX_VIDEO) throw new Error(`الفيديو ${Math.round(f.size / 1048576)} ميغا، والحد 250. صدّره من بريمير H.264 بجودة أقل (1080p، حوالي 6 Mbps).`);
  const v = h('video', { muted: true, playsInline: true, preload: 'auto' }), url = URL.createObjectURL(f);
  const on = name => new Promise((ok, no) => { const t = setTimeout(no, 20000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', no, { once: true }); });
  try {
    const ready = on('loadeddata'); v.src = url; await ready;
    if (!v.videoWidth) throw 0;
    const seeked = on('seeked'); v.currentTime = Math.min(1, v.duration / 4); await seeked;
  } catch { throw new Error('المتصفح ما يكدر يشغل هذا الفيديو. صدّره MP4 بترميز H.264.'); }
  const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), c = h('canvas', { width: Math.round(v.videoWidth * k), height: Math.round(v.videoHeight * k) });
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  const poster = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  return { file: f, url, poster, w: v.videoWidth, h: v.videoHeight, d: v.duration, mime: f.type === 'video/webm' ? 'video/webm' : 'video/mp4' };
}
/* رفع جزء ويا نسبة التقدم */
const sendPart = (content, step) => new Promise((ok, no) => {
  const x = new XMLHttpRequest(); x.open('POST', API + '/git/blobs');
  x.setRequestHeader('Accept', 'application/vnd.github+json'); x.setRequestHeader('Authorization', 'Bearer ' + token);
  x.upload.onprogress = e => step(e.loaded / e.total);
  x.onload = () => x.status === 201 ? ok(JSON.parse(x.responseText).sha) : no(new ApiError(x.status)); x.onerror = () => no(new TypeError('offline'));
  x.send(JSON.stringify({ content, encoding: 'base64' }));
});
async function uploadVideo(v, dir, say) {
  const parts = [], files = [], n = Math.ceil(v.file.size / PART);
  for (let i = 0; i < n; i++) {
    const blob = v.file.slice(i * PART, (i + 1) * PART), path = `${dir}-video.${i}`, content = await b64(blob);
    for (let t = 0; ; t++) try { files.push(file(path, { sha: await sendPart(content, k => say(`جاري رفع الفيديو… ${Math.round((i + k) / n * 100)}%`)) })); break; }
      catch (e) { if (t >= 2 || [401, 403, 404].includes(e.status)) throw e; await wait(2000 * (t + 1)); }
    parts.push([path, blob.size]);
  }
  return { parts, files };
}
function addForm({ id, onSaved, onCancel }) {
  const status = h('p', { className: 'dim', role: 'status' });
  const say = (t, bad) => { status.textContent = t; status.className = bad ? 'bad' : 'dim'; };
  const check = (t, bad) => {
    if (!t && kind === 'photos' && before.img && after.img && Math.abs(before.img.w / before.img.h - after.img.w / after.img.h) > 0.02)
      return say('انتبه: الصورتين مو بنفس الأبعاد، فراح ينقص جزء من وحدة منهن بالسلايدر.');
    say(t, bad);
  };
  const before = picker('قبل', check), after = picker('بعد', check), single = picker('الصورة', check);
  let clip = null, clipBusy = null, kind = 'photo';
  const clipIn = h('input', { type: 'file', accept: 'video/*', 'aria-label': 'ملف الفيديو' });
  const clipText = h('span', {}, h('b', {}, 'الفيديو'), h('small', { className: 'dim' }, 'اضغط واختار فيديو MP4، لحد 250 ميغا'));
  const clipBox = h('div', { className: 'pick clip' }, clipIn, clipText);
  const takeClip = f => {
    if (!f) return; clip = null; say('جاري فحص الفيديو…');
    clipBusy = readVideo(f).then(v => {
      clip = v; clipBox.querySelector('img')?.remove(); clipBox.prepend(h('img', { src: URL.createObjectURL(v.poster), alt: '' })); clipBox.classList.add('has');
      say(`المدة ${clock(v.d)}، الحجم ${Math.max(1, Math.round(f.size / 1048576))} ميغا.`);
    }).catch(e => { clipBox.querySelector('img')?.remove(); clipBox.classList.remove('has'); say(e.message, true); });
  };
  clipIn.onchange = () => takeClip(clipIn.files[0]);
  clipBox.addEventListener('dragover', e => e.preventDefault()); clipBox.addEventListener('drop', e => { e.preventDefault(); takeClip(e.dataTransfer.files[0]); });
  const one = h('div', { className: 'single' }, single.el), photos = h('div', { className: 'picks', hidden: true }, before.el, after.el), clipRow = h('div', { hidden: true }, clipBox);
  const yt = ytFields(), rows = { photo: one, photos, video: clipRow };
  const tabs = [['photo', 'صورة'], ['photos', 'مقارنة قبل وبعد'], ['video', 'فيديو']].map(([k, name]) => h('button', { type: 'button', 'data-k': k, 'aria-pressed': String(k === kind), onclick: () => { kind = k; for (const q in rows) rows[q].hidden = q !== k; yt.el.hidden = k === 'video'; tabs.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k))); say(''); } }, name));
  const client = id ? null : h('input', { type: 'text', maxLength: 80, required: true, placeholder: 'مثلاً: أحمد، جلسة تصوير' });
  const title = h('input', { type: 'text', maxLength: 120 });
  const note = h('textarea', { maxLength: 1500 });
  const ok = h('button', { type: 'submit', className: 'main' }, id ? 'تم' : 'احفظ المشروع');
  const cancel = h('button', { type: 'button', onclick: onCancel }, 'إلغاء');
  const form = h('form', {},
    h('h2', {}, id ? 'إضافة للمشروع' : 'مشروع جديد'),
    client && h('label', { className: 'f' }, 'اسم المشروع', client),
    h('div', { className: 'row tabs' }, tabs), one, photos, clipRow,
    h('label', { className: 'f' }, 'العنوان (اختياري)', title),
    h('label', { className: 'f' }, 'الوصف (اختياري)', note), yt.el,
    status, h('div', { className: 'row' }, ok, cancel));
  const stay = e => { e.preventDefault(); };
  form.onsubmit = async e => {
    e.preventDefault();
    if (ok.disabled) return;
    await Promise.all([before.busy, after.busy, single.busy, clipBusy]);
    if (client && !client.value.trim()) return say('اكتب اسم المشروع.', true);
    if (kind === 'photo' && !single.img) return say('اختار صورة.', true);
    if (kind === 'photos' && (!before.img || !after.img)) return say('اختار صورة قبل وصورة بعد.', true);
    if (kind === 'video' && !clip) return say('اختار فيديو.', true);
    ok.disabled = cancel.disabled = true; addEventListener('beforeunload', stay);
    try {
      const pid = id || newId(10), cid = newId(8), dir = `projects/${pid}/${cid}`, base = { id: cid, title: title.value.trim(), note: note.value.trim() };
      if (kind !== 'video') { const y = await yt.value(); if (y) base.yt = y; }
      let it, files;
      if (kind === 'video') {
        const up = await uploadVideo(clip, dir, say);
        it = { ...base, type: 'video', after: `${dir}-poster.jpg`, parts: up.parts, mime: clip.mime, w: clip.w, h: clip.h, d: Math.round(clip.d * 100) / 100 };
        files = [...up.files, file(it.after, { sha: await blobUp(await b64(clip.poster)) })];
      } else if (kind === 'photo') {
        say('جاري رفع الصورة…');
        it = { ...base, type: 'photo', after: `${dir}-photo.jpg`, w: single.img.w, h: single.img.h };
        files = [file(it.after, { sha: await blobUp(await b64(single.img.blob)) })];
      } else {
        say('جاري رفع الصور…');
        it = { ...base, before: `${dir}-before.jpg`, after: `${dir}-after.jpg`, w: after.img.w, h: after.img.h };
        files = [file(it.before, { sha: await blobUp(await b64(before.img.blob)) }), file(it.after, { sha: await blobUp(await b64(after.img.blob)) })];
      }
      say('جاري الحفظ…');
      const p = await changeProject(pid, 'إضافة عرض', d => {
        if (client) { d.name = client.value.trim(); d.created = Date.now(); }
        d.items.push(it);
      }, files);
      if (kind === 'video') { local.set(it.id, clip.url); local.set(it.after, URL.createObjectURL(clip.poster)); }
      else if (kind === 'photo') local.set(it.after, single.img.url);
      else { local.set(it.before, before.img.url); local.set(it.after, after.img.url); }
      sound('done'); onSaved(pid, p);
    } catch (err) { say(explain(err), true); ok.disabled = cancel.disabled = false; }
    removeEventListener('beforeunload', stay);
  };
  return form;
}

const plusButton = (text, onclick) => h('button', { className: 'plus', onclick }, h('b', { 'aria-hidden': 'true' }, '+'), text);

/* حذف بضغطتين حتى ما ينحذف شي بالغلط */
function deleteButton(run, label = 'حذف') {
  let armed, t;
  const b = h('button', { className: 'plain' }, label);
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = 'متأكد؟ احذف'; b.classList.add('bad'); t = setTimeout(reset, 4000); return; }
    clearTimeout(t); b.disabled = true; b.textContent = 'جاري الحذف…';
    try { await run(); } catch (e) { toast(explain(e)); reset(); }
  };
  function reset() { armed = false; b.disabled = false; b.textContent = label; b.classList.remove('bad'); }
  return b;
}

const TRASH = 'photo-compare-trash';
const trashList = () => { try { return JSON.parse(localStorage.getItem(TRASH)) || []; } catch { return []; } };
const setTrash = l => { try { localStorage.setItem(TRASH, JSON.stringify(l.slice(-50))); } catch {} };
/* بعد حذف المشروع نمسح ملاحظات وتسجيلات العميل من الصندوق، من ينتشر الحذف */
async function emptyTrash() {
  if (!INBOX || inboxV < 4) return;
  for (const t of trashList()) {
    const x = await inboxCall('clean=' + t.id);
    if (x?.ok && (x.sure || Date.now() - t.at > 1200000)) setTrash(trashList().filter(y => y.id !== t.id));
  }
}
const deleteProject = async id => { await removeFiles(id); setTrash([...trashList(), { id, at: Date.now() }]); emptyTrash(); };
const removeFiles = id => commit('حذف مشروع', async ref => (await api(`/contents/projects/${id}?ref=${ref}`)).map(f => file(f.path, { sha: null })));

/* ---------- الصفحات ---------- */
const linkFor = id => `${location.origin}${location.pathname}?p=${id}`;
async function copyLink(id) {
  const url = linkFor(id);
  if (await copyText(url)) toast('انتسخ الرابط. أرسله للكلاينت.');
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { prompt('انسخ الرابط:', t); return false; }
}
const center = (...k) => app.replaceChildren(h('div', { className: 'center' }, ...k));

/* شكل الصفحة: الصورة الكبيرة، تحتها العنوان والوصف، بعدها الملاحظات مثل التعليقات، وباقي المقارنات بالجنب.
   الردود وعلامة "تم الحل" من صاحب الموقع تنحفظ بـ project.json داخل threads، وكلام العميل ينحفظ بالصندوق. */
/* ---------- تنزيل المشروع: ملف ZIP بي تقرير PDF والصور ---------- */
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(u) { let c = 0xffffffff; for (const b of u) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function zip(files) {
  const parts = [], dir = []; let at = 0;
  const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  const head = (sig, size, rows) => { const v = new DataView(new ArrayBuffer(size)); v.setUint32(0, sig, true); for (const [o, n, x] of rows) n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); return v.buffer; };
  for (const f of files) {
    const u = new Uint8Array(await f.blob.arrayBuffer()), name = new TextEncoder().encode(f.name), crc = crc32(u);
    parts.push(head(0x04034b50, 30, [[4, 2, 20], [6, 2, 0x800], [10, 2, time], [12, 2, date], [14, 4, crc], [18, 4, u.length], [22, 4, u.length], [26, 2, name.length]]), name, u);
    dir.push(head(0x02014b50, 46, [[4, 2, 20], [6, 2, 20], [8, 2, 0x800], [12, 2, time], [14, 2, date], [16, 4, crc], [20, 4, u.length], [24, 4, u.length], [28, 2, name.length], [42, 4, at]]), name);
    at += 30 + name.length + u.length;
  }
  const size = dir.reduce((n, x) => n + x.byteLength, 0);
  return new Blob([...parts, ...dir, head(0x06054b50, 22, [[8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, at]])], { type: 'application/zip' });
}
/* كل صفحة صورة، حتى الخط العربي يطلع صحيح بأي جهاز */
async function pdf(pages) {
  const enc = new TextEncoder(), parts = [], pos = []; let at = 0;
  const put = x => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); at += u.length; };
  const obj = (n, ...body) => { pos[n] = at; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  for (const [i, c] of pages.entries()) {
    const n = 3 + i * 3, u = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88))).arrayBuffer()), draw = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`);
    obj(n + 1, `<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${u.length}>>\nstream\n`, u, '\nendstream');
    obj(n + 2, `<</Length ${draw.length}>>\nstream\n${draw}\nendstream`);
  }
  const xref = at, count = 3 + pages.length * 3;
  put(`xref\n0 ${count}\n0000000000 65535 f \n${pos.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${count}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
const stamp = t => t ? new Date(t).toLocaleString('ar-IQ', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
async function exportProject(pid, data) {
  const files = []; let missing = 0;
  const grab = async path => { for (const u of [path, RAW + path]) { const x = await fetch(u).catch(() => null); if (x?.ok) return x.blob(); } missing++; return null; };
  const who = n => n.by === 'me' ? 'أنت' : 'العميل';
  /* التقرير */
  const W = 1240, H = 1754, M = 84, FONT = '"IBM Plex Sans Arabic",Tahoma,sans-serif', pages = []; let g, y;
  await document.fonts.load(`600 30px ${FONT}`, 'ا').catch(() => {}); await document.fonts.load(`400 30px ${FONT}`, 'ا').catch(() => {});
  const fresh = () => { const c = h('canvas', { width: W, height: H }); g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); pages.push(c); y = M; };
  const need = n => { if (y + n > H - M) fresh(); };
  const text = (str, size, { bold, color = '#1a1a1a', inset = 0 } = {}) => {
    const set = () => { g.font = `${bold ? 600 : 400} ${size}px ${FONT}`; g.fillStyle = color; g.direction = 'rtl'; g.textAlign = 'right'; g.textBaseline = 'top'; };
    set();
    for (const line of String(str).split('\n')) {
      let cur = '';
      const out = () => { need(size * 1.7); set(); g.fillText(cur, W - M - inset, y); y += size * 1.7; cur = ''; };
      for (let w of line.split(' ')) {
        if (cur && g.measureText(cur + ' ' + w).width > W - 2 * M - inset) out();
        while (g.measureText(w).width > W - 2 * M - inset) { let k = w.length; while (k > 1 && g.measureText(w.slice(0, k)).width > W - 2 * M - inset) k--; cur = w.slice(0, k); out(); w = w.slice(k); }
        cur = cur ? cur + ' ' + w : w;
      }
      out();
    }
  };
  const say = (n, label, inset) => {
    y += 10; need(90);
    text([label, n.s != null && `عند ${clock(n.s)}`, who(n), stamp(n.at), n.done && 'تم الحل'].filter(Boolean).join('  ·  '), 22, { color: '#6a6a6a', inset });
    text(labelOf(n), 28, { inset });
  };
  const mark = (n, j, ratio, ox, y, iw, hh) => {
      const path = new Path2D(), from = shape(n, ratio).querySelector('path')?.getAttribute('d');
      if (from) { path.addPath(new Path2D(from), new DOMMatrix([iw / 1000, 0, 0, hh / 1000, ox, y])); g.lineJoin = g.lineCap = 'round'; for (const [c, t] of [['#000a', 7], ['#ffd60a', 4]]) { g.strokeStyle = c; g.lineWidth = t; g.stroke(path); } }
      const q = n.k === 'dot' ? n.p : anchor(n), px = ox + q[0] / 1000 * iw, py = y + q[1] / 1000 * hh;
      g.beginPath(); g.arc(px, py, 18, 0, 7); g.fillStyle = '#ffd60a'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#161616'; g.stroke();
      g.fillStyle = '#161616'; g.font = `600 22px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(j + 1), px, py + 1);
  };
  /* الفيديو: لقطة لكل ملاحظة ويا الرسم اللي عليها */
  async function filmReport(it, i) {
    const ratio = it.w / it.h, hh = Math.min(420, 620 / ratio), iw = hh * ratio;
    y += 40; need(hh + 130); text(`${i + 1}. ${it.name} (فيديو ${clock(it.d)})`, 36, { bold: true });
    if (it.note) text('الوصف: ' + it.note, 26);
    if (!it.notes.length) return text('بدون ملاحظات', 24, { color: '#6a6a6a' });
    const v = h('video', { muted: true, preload: 'auto', playsInline: true });
    const wait4 = name => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('video')), 20000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); });
    try { const ready = wait4('loadeddata'); v.src = await videoURL(it); v.load(); await ready; } catch { v.src = ''; missing++; }
    for (const [j, n] of it.notes.entries()) {
      need(hh + 130);
      if (n.s != null && v.videoWidth) try {
        if (Math.abs(v.currentTime - n.s) > 0.02) { const done = wait4('seeked'); v.currentTime = Math.min(n.s, it.d); await done; }
        y += 14; g.drawImage(v, W - M - iw, y, iw, hh);
        if (n.k !== 'text') mark(n, j, ratio, W - M - iw, y, iw, hh);
        y += hh + 6;
      } catch {}
      say(n, `ملاحظة ${j + 1}`, 0); n.replies.forEach(x => say(x, 'رد', 50));
    }
    v.removeAttribute('src'); v.load();
  }
  fresh();
  text(data.name, 52, { bold: true });
  text(`تقرير المشروع، ${stamp(Date.now())}`, 24, { color: '#6a6a6a' });
  for (const [i, it] of data.items.entries()) {
    if (it.type === 'video') { await filmReport(it, i); continue; }
    const shots = [];
    for (const [key, label] of it.type === 'photo' ? [['after', 'الصورة']] : [['before', 'قبل'], ['after', 'بعد']]) {
      const blob = await grab(it[key]); if (!blob) { shots.push(null); continue; }
      files.push({ name: `صور/${i + 1} - ${label}.jpg`, blob }); shots.push(await createImageBitmap(blob));
    }
    const ratio = it.w / it.h, w = (W - 2 * M - 24) / 2, hh = Math.min(w / ratio, 900), iw = hh * ratio;
    y += 40; need(hh + 130);
    text(`${i + 1}. ${it.name}`, 36, { bold: true }); y += 8;
    shots.forEach((b, k) => {
      const x = it.type === 'photo' ? W - M - iw : k ? W / 2 - 12 - iw : W / 2 + 12;
      if (b) g.drawImage(b, x, y, iw, hh); else { g.fillStyle = '#ddd'; g.fillRect(x, y, iw, hh); }
      if (it.type === 'photo') return;
      g.fillStyle = '#000b'; g.fillRect(x + iw - 84, y + 12, 72, 38); g.fillStyle = '#fff'; g.font = `600 22px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(k ? 'بعد' : 'قبل', x + iw - 48, y + 31);
    });
    const ox = it.type === 'photo' ? W - M - iw : W / 2 - 12 - iw;
    it.notes.forEach((n, j) => { if (n.k !== 'text') mark(n, j, ratio, ox, y, iw, hh); });
    y += hh + 22;
    if (it.note) text('الوصف: ' + it.note, 26);
    if (it.notes.length) { y += 12; need(120); text('الملاحظات', 30, { bold: true }); } else text('بدون ملاحظات', 24, { color: '#6a6a6a' });
    it.notes.forEach((n, j) => { say(n, `ملاحظة ${j + 1}`, 0); n.replies.forEach(x => say(x, 'رد', 50)); });
  }
  pages.forEach((c, i) => { const k = c.getContext('2d'); k.font = `400 20px ${FONT}`; k.fillStyle = '#888'; k.textAlign = 'center'; k.textBaseline = 'top'; k.fillText(`${i + 1} / ${pages.length}`, W / 2, H - 56); });
  files.unshift({ name: 'تقرير المشروع.pdf', blob: await pdf(pages) });
  const safe = String(data.name).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'project';
  const a = h('a', { href: URL.createObjectURL(await zip(files)), download: safe + '.zip' });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return missing;
}


function projectPage(id, p, asClient, incoming = []) {
  document.title = p.name || 'مقارنة الصور';
  const admin = token && !asClient;
  const ownerName = admin ? 'أنت' : 'صاحب المشروع';
  incoming = cleanNotes(incoming, p.items);
  const draft = admin ? { notes: [], replies: [], done: [] } : readDraft(id);
  draft.notes = cleanNotes(draft.notes, p.items);
  let box = [], gone, saved, threads;
  const newOnes = new Set();
  const take = np => { p = np; gone = new Set(p.gone || []); saved = cleanNotes(p.notes, p.items); threads = p.threads || {}; };
  take(p);

  /* ---------- قراءة الملاحظات ---------- */
  const removed = () => new Set(box.filter(x => x.k === 'del').map(x => x.item));
  function allNotes() {
    const out = new Map(), del = removed();
    for (const n of [...saved, ...cleanNotes(box, p.items), ...incoming, ...draft.notes]) if (!out.has(n.id) && !gone.has(n.id) && !del.has(n.id)) out.set(n.id, n);
    return [...out.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
  }
  const notesOf = itemId => { const ns = allNotes().filter(n => n.item === itemId); return p.items.find(i => i.id === itemId)?.type === 'video' ? ns.sort((a, b) => (a.s ?? 1e9) - (b.s ?? 1e9)) : ns; };
  const isDone = nid => !!threads[nid]?.done;
  const repliesOf = nid => {
    const out = new Map(), del = removed();
    for (const x of threads[nid]?.replies || []) out.set(x.id, { ...x, by: 'me' });
    for (const x of [...box.filter(x => x.k === 'reply'), ...draft.replies]) if (x.item === nid && !out.has(x.id) && !gone.has(x.id) && !del.has(x.id)) out.set(x.id, { id: x.id, t: String(x.t ?? '').slice(0, MAX_TEXT), at: x.at });
    return [...out.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
  };
  const mine = nid => !admin && (draft.notes.some(x => x.id === nid) || draft.replies.some(x => x.id === nid));
  const isSent = nid => draft.done.includes(nid) || box.some(x => x.id === nid);
  const fromLink = () => incoming.filter(n => !gone.has(n.id) && !saved.some(x => x.id === n.id) && !box.some(x => x.id === n.id) && !draft.notes.some(x => x.id === n.id));
  const unsent = () => [...draft.notes, ...draft.replies].filter(n => !draft.done.includes(n.id));

  /* ---------- الحفظ والإرسال ---------- */
  const change = async (msg, edit, files) => { take(await changeProject(id, msg, edit, files)); refresh(); if (INBOX && inboxV >= 4) inboxCall('ping=' + id); };
  const thread = (d, nid) => ((d.threads ||= {})[nid] ||= {});
  let sending = false, failed = false, lastClean = 0;
  const queue = new Set(draft.replies.filter(n => !draft.done.includes(n.id)).map(n => n.id)); // اللي انطى موافقة على إرسالها بس. الملاحظات تبقى مسودة لحد ما يراجعها
  const drafts = () => draft.notes.filter(n => !draft.done.includes(n.id));
  async function flush() {
    const batch = unsent().filter(n => queue.has(n.id)).slice(0, 40);
    if (!INBOX || sending || !batch.length) return !failed;
    sending = true; failed = false; refresh();
    try { await inboxSend(id, batch, p.name); draft.done.push(...batch.map(n => n.id)); writeDraft(id, draft); }
    catch { failed = true; toast('ما انرسلت. تأكد من الإنترنت وجرّب مرة ثانية.'); }
    batch.forEach(n => queue.delete(n.id));
    sending = false; refresh();
    return !failed && flush();
  }
  const ctx = {
    notes: notesOf, isDone, admin, name: x => nameOf(x), drafts: () => admin ? 0 : drafts().length, review: end => review(end),
    canAdd: () => admin || draft.notes.length < MAX_NOTES,
    jump: nid => { hot = nid; talk(); },
    update: async n => { draft.notes = draft.notes.map(x => x.id === n.id ? n : x); writeDraft(id, draft); refresh(); },
    add: async n => {
      if (admin) return change('إضافة ملاحظة', d => { (d.notes ||= []).push({ ...n, by: 'me' }); });
      draft.notes.push(n); writeDraft(id, draft); refresh();
    },
  };
  async function reply(nid, t) {
    const x = { id: newId(8), t, at: Date.now() };
    if (admin) return change('رد على ملاحظة', d => { (thread(d, nid).replies ||= []).push(x); });
    draft.replies.push({ ...x, item: nid, k: 'reply', p: [0, 0] }); queue.add(x.id); writeDraft(id, draft); refresh(); await flush();
  }
  const setDone = (nids, on) => change(on ? 'تم حل ملاحظة' : 'إعادة فتح ملاحظة', d => { for (const n of nids) { const t = thread(d, n); if (on) t.done = Date.now(); else delete t.done; } });
  /* كل الأرقام اللي لازم تختفي ويا هاي الملاحظات: هي وردود العميل عليها، حتى تنمسح من الصندوق و Drive */
  const withReplies = nids => [...new Set([...nids, ...nids.flatMap(n => repliesOf(n).filter(x => x.by !== 'me').map(x => x.id)), ...removed()])];
  const bury = (d, ids) => { d.gone = [...new Set([...(d.gone || []), ...ids])].slice(-1500); };
  async function removeNotes(nids) {
    const ids = withReplies(nids), set = new Set(nids);
    await change('حذف ملاحظات', d => {
      const files = [...(d.notes || []).filter(x => set.has(x.id)), ...nids.flatMap(n => d.threads?.[n]?.replies || [])].map(x => x.a?.f).filter(Boolean);
      d.notes = (d.notes || []).filter(x => !set.has(x.id));
      for (const n of nids) if (d.threads) delete d.threads[n];
      bury(d, ids);
      return files;
    });
    wipe();
  }
  /* يمسح المحذوف من الصندوق و Drive هسه، وإذا ما تأكد يعيد بعدين */
  async function wipe() {
    if (!INBOX || inboxV < 4) return;
    const x = await inboxCall('clean=' + id);
    lastClean = x?.sure ? 0 : Date.now();
  }
  async function remove(nid) {
    if (admin) return removeNotes([nid]);
    if (INBOX && isSent(nid)) await inboxSend(id, [{ id: newId(8), item: nid, k: 'del', t: '', p: [0, 0] }]);
    box.push({ k: 'del', item: nid });
    draft.notes = draft.notes.filter(x => x.id !== nid); writeDraft(id, draft); refresh();
  }

  async function removeReply(nid, xs) {
    const ids = new Set(xs.map(x => x.id));
    if (admin) return change('حذف رد', d => {
      const t = d.threads?.[nid], files = (t?.replies || []).filter(x => ids.has(x.id)).map(x => x.a?.f).filter(Boolean);
      if (t?.replies) t.replies = t.replies.filter(x => !ids.has(x.id));
      bury(d, xs.filter(x => x.by !== 'me').map(x => x.id));
      return files;
    }).then(wipe);
    const sent = xs.filter(x => isSent(x.id));
    if (sent.length) await inboxSend(id, sent.map(x => ({ id: newId(8), item: x.id, k: 'del', t: '', p: [0, 0] })));
    xs.forEach(x => box.push({ k: 'del', item: x.id }));
    draft.replies = draft.replies.filter(x => !ids.has(x.id)); writeDraft(id, draft); refresh();
  }

  /* ---------- المقارنة المعروضة ---------- */
  const wanted = new URLSearchParams(location.search).get('v');
  let leaveFeed = null, cur = p.items.find(i => i.id === wanted) || p.items[0], view = null, hot = null;
  const nameOf = it => it.title || (p.items.length > 1 ? `${p.name} (${p.items.indexOf(it) + 1})` : p.name);
  const left = h('div'), side = h('aside', { className: 'side' }), dock = h('div', { className: 'dock' }), news = h('div', { className: 'news', hidden: true, role: 'status' });
  const comments = h('ul', { className: 'plainlist' }), count = h('h2'), allDone = h('div', { className: 'row' });
  const slot = h('div');

  function open(it, top = true) {
    view?.leave(); leaveFeed?.(); cur = it; hot = null;
    const u = new URL(location.href); u.searchParams.set('v', it.id); history.replaceState({}, '', u);
    view = annotated(it, ctx);
    view.el.classList.toggle('wide', it.w / it.h > 1.2);
    const feed = it.yt && it.type !== 'video' ? feedPreview(it, nameOf(it), on => { view.leave(); view.el.hidden = on; }) : null;
    leaveFeed = feed?.leave;
    left.replaceChildren(...(feed ? [feed.tabs, feed.el] : []), view.el, h('h1', {}, nameOf(it)), ...[describe(it)].filter(Boolean), section());
    refresh();
    if (top) scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  }
  function describe(it) {
    if (!it.note) return null;
    const text = h('p', { dir: 'auto' }, it.note || ''), d = h('div', { className: 'desc shut' }, h('b', {}, 'الوصف'), text);
    const more = h('button', { type: 'button', onclick: () => { more.textContent = d.classList.toggle('shut') ? 'المزيد' : 'أقل'; } }, 'المزيد');
    d.append(more);
    requestAnimationFrame(() => { more.hidden = text.scrollHeight <= text.clientHeight + 2; });
    return d;
  }
  async function deleteItem(it) {
    const ns = notesOf(it.id).map(n => n.id), ids = withReplies(ns), set = new Set(ns);
    const np = await changeProject(id, 'حذف مقارنة', d => {
      const x = d.items.find(i => i.id === it.id);
      const files = [x, ...(d.notes || []).filter(n => set.has(n.id)), ...ns.flatMap(n => d.threads?.[n]?.replies || [])].map(n => n?.a?.f).filter(Boolean);
      d.items = d.items.filter(i => i.id !== it.id); d.notes = (d.notes || []).filter(n => n.item !== it.id);
      for (const n of ns) if (d.threads) delete d.threads[n];
      bury(d, ids);
      return [...itemFiles(x), ...files];
    });
    wipe(); projectPage(id, np); toast('انحذفت المقارنة.');
  }
  function editItem(it) {
    const t = h('input', { type: 'text', maxLength: 120, value: it.title || '' }), n = h('textarea', { maxLength: 1500, value: it.note || '' });
    const ok = h('button', { type: 'submit', className: 'main' }, 'احفظ'), yt = it.type !== 'video' && ytFields(it.yt);
    const f = h('form', { className: 'rep' }, h('label', { className: 'f' }, 'العنوان', t), h('label', { className: 'f' }, 'الوصف', n), yt?.el, h('div', { className: 'row' }, ok, h('button', { type: 'button', onclick: () => d.close() }, 'إلغاء')));
    const d = h('dialog', { 'aria-label': 'تعديل العنوان والوصف' }, f);
    f.onsubmit = async e => {
      e.preventDefault(); ok.disabled = true;
      try {
        const y = yt && await yt.value(); await change('تعديل وصف', x => { const i = x.items.find(i => i.id === it.id); if (i) { i.title = t.value.trim(); i.note = n.value.trim(); if (y) i.yt = y; else delete i.yt; } });
        d.close(); open(p.items.find(i => i.id === it.id), false); }
      catch (err) { toast(explain(err)); ok.disabled = false; }
    };
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
  }

  /* ---------- الملاحظات مثل التعليقات ---------- */
  function section() {
    const t = h('textarea', { rows: 1, maxLength: MAX_TEXT, placeholder: cur.type === 'video' ? 'اكتب ملاحظة على هاي اللحظة' : 'اكتب ملاحظة', 'aria-label': 'اكتب ملاحظة', dir: 'auto' });
    const ok = h('button', { className: 'main', type: 'submit' }, admin ? 'إرسال' : 'إضافة'), row = h('div', { hidden: true }, ok);
    t.onfocus = () => { row.hidden = false; view.pause?.(); };
    const f = h('form', { className: 'write cline' }, t, row);
    f.onsubmit = async e => {
      e.preventDefault();
      const text = t.value.trim();
      if (!text) return t.focus();
      if (!ctx.canAdd()) return toast(`وصلت للحد الأعلى: ${MAX_NOTES} ملاحظة.`);
      ok.disabled = true;
      try { await ctx.add({ id: newId(8), item: cur.id, k: 'text', t: text, p: [0, 0], at: Date.now(), ...(view.now && { s: view.now() }) }); sound('done'); if (!admin) toast('انحفظت مسودة. أرسلها من تخلص.'); t.value = ''; row.hidden = true; t.blur(); }
      catch (err) { toast(explain(err)); }
      ok.disabled = false;
    };
    return h('section', { className: 'talk' }, h('div', { className: 'bar2' }, count, allDone), f, comments);
  }
  let replying = null, replyUi = null;
  const pick = { notes: null };
  const redraw = () => talk();
  const tick = (kind, nid) => pick[kind] && h('input', { type: 'checkbox', className: 'tick', checked: pick[kind].has(nid), 'aria-label': 'حدد', onchange: e => { e.target.checked ? pick[kind].add(nid) : pick[kind].delete(nid); redraw(); } });
  /* نافذة تأكيد قبل أي حذف كبير */
  function confirmDelete(title, run) {
    const d = h('dialog', { className: 'sure', role: 'alertdialog', 'aria-label': title }), yes = h('button', { type: 'button', className: 'yes' }, 'إي، احذف');
    yes.onclick = async () => { yes.disabled = true; yes.textContent = 'جاري الحذف…'; try { await run(); d.close(); } catch (e) { toast(explain(e)); yes.disabled = false; yes.textContent = 'إي، احذف'; } };
    d.append(h('h2', {}, title), h('p', { className: 'dim' }, 'تنحذف نهائياً ويا الردود اللي عليها، وما ترجع.'), h('div', { className: 'row' }, yes, h('button', { type: 'button', autofocus: true, onclick: () => d.close() }, 'لا، ارجع')));
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
  }
  const wipeNotes = (ids, where) => confirmDelete(ids.length === 1 ? 'تريد تحذف هاي الملاحظة؟' : `تريد تحذف ${where} (${ids.length})؟`, async () => { await removeNotes(ids); pick.notes = null; redraw(); toast(ids.length === 1 ? 'انحذفت الملاحظة.' : 'انحذفت الملاحظات.'); });
  function pickBar(kind, ids, run) {
    const set = pick[kind];
    if (!set) return [ids.length ? h('button', { type: 'button', className: 'plain', onclick: () => { pick[kind] = new Set(); redraw(); } }, 'تحديد') : '', ids.length ? h('button', { type: 'button', className: 'plain bad', onclick: () => wipeNotes(ids, 'كل الملاحظات') }, 'حذف الكل') : ''];
    const all = ids.length && ids.every(x => set.has(x));
    return [h('button', { type: 'button', onclick: () => { pick[kind] = new Set(all ? [] : ids); redraw(); } }, all ? 'ألغِ تحديد الكل' : 'حدد الكل'),
      set.size ? h('button', { type: 'button', className: 'plain bad', onclick: () => wipeNotes([...set], 'الملاحظات المحددة') }, `احذف (${set.size})`) : '',
      h('button', { type: 'button', className: 'plain', onclick: () => { pick[kind] = null; redraw(); } }, 'إلغاء')];
  }
  function talk() {
    if (!cur) return;
    const ns = notesOf(cur.id), openOnes = ns.filter(n => !isDone(n.id) && n.by !== 'me');
    count.textContent = ns.length ? notesText(ns.length) : 'الملاحظات';
    allDone.replaceChildren(...(admin ? [!pick.notes && openOnes.length > 1 ? busy('تم حل الكل ✓', () => setDone(openOnes.map(n => n.id), true)) : '', ...pickBar('notes', ns.map(n => n.id), removeNotes)] : []));
    const typing = document.activeElement?.closest?.('.cm .rep textarea');
    const pos = typing && [typing.selectionStart, typing.selectionEnd];
    comments.replaceChildren(...(ns.length ? ns.map(row) : [h('li', { className: 'dim' }, 'ماكو ملاحظات بعد. اضغط زر ملاحظة وأشّر على المكان.')]));
    if (typing) { const t = comments.querySelector('.rep textarea'); t?.focus({ preventScroll: true }); t?.setSelectionRange(...pos); }
  }
  function busy(label, run, cls = '') {
    const b = h('button', { type: 'button', className: cls, onclick: async () => { b.disabled = true; b.textContent = 'لحظة…'; try { await run(); } catch (e) { toast(explain(e)); b.disabled = false; b.textContent = label; } } }, label);
    return b;
  }
  const author = x => x.by === 'me' ? h('b', { className: 'me' }, ownerName) : h('b', {}, mine(x.id) ? 'أنت' : 'العميل');
  const state = x => mine(x.id) && !isSent(x.id) ? (queue.has(x.id) ? 'جاري الإرسال…' : 'مسودة') : ago(x.at);
  function row(n, i) {
    const marked = n.k !== 'text' || n.s != null, done = isDone(n.id);
    const show = () => { hot = n.id; talk(); view.focus(n.id); };
    const li = h('li', { className: 'cm' + (hot === n.id ? ' hot' : '') + (done ? ' solved' : ''), id: 'n-' + n.id },
      tick('notes', n.id), marked ? h('button', { type: 'button', className: 'num', onclick: show, 'aria-label': `وين الملاحظة ${i + 1} على الصورة` }, String(i + 1)) : h('span', { className: 'num flat' }, String(i + 1)),
      h('div', { className: 'body' },
        h('div', { className: 'who' }, n.s != null && h('button', { type: 'button', className: 'at', onclick: show }, clock(n.s)), author(n), h('span', {}, state(n)), newOnes.has(n.id) && h('span', { className: 'fresh' }, 'جديدة'), done && h('span', { className: 'ok' }, '✓ تم الحل')),
        h('p', { dir: 'auto' }, labelOf(n)),
        !pick.notes && h('div', { className: 'acts' },
          h('button', { type: 'button', onclick: () => { replying = replying === n.id ? null : n.id; replyUi = null; talk(); comments.querySelector('.rep textarea')?.focus(); } }, 'رد'),
          admin && n.by !== 'me' && busy(done ? 'رجّعها مفتوحة' : 'تم الحل ✓', () => setDone([n.id], !done)),
          !admin && mine(n.id) && !isSent(n.id) && n.k !== 'text' && h('button', { type: 'button', onclick: () => view.edit(n) }, 'تعديل'),
          !admin && mine(n.id) && deleteButton(async () => { await remove(n.id); toast('انحذفت الملاحظة.'); })),
        ...repliesOf(n.id).map(x => h('div', { className: 'cm' }, h('span', { className: 'num flat', 'aria-hidden': 'true' }, '↩'), h('div', { className: 'body' }, h('div', { className: 'who' }, author(x), h('span', {}, state(x)), newOnes.has(x.id) && h('span', { className: 'fresh' }, 'جديد')), h('p', { dir: 'auto' }, x.t), !pick.notes && (admin || mine(x.id)) && h('div', { className: 'acts' }, deleteButton(() => removeReply(n.id, [x])))))),
        replying === n.id && replyForm(n)));
    return li;
  }
  /* الفورم يبقى نفسه من تتحدث القائمة، حتى ما ينقطع التسجيل أو الكتابة */
  function replyForm(n) {
    if (replyUi) return replyUi;
    const t = h('textarea', { rows: 1, maxLength: MAX_TEXT, placeholder: 'اكتب ردك', 'aria-label': 'اكتب ردك', dir: 'auto' });
    const ok = h('button', { type: 'submit', className: 'main' }, 'رد');
    const f = h('form', { className: 'rep cline' }, t, ok);
    f.onsubmit = async e => {
      e.preventDefault();
      ok.disabled = true;
      const text = t.value.trim();
      if (!text) { ok.disabled = false; return t.focus(); }
      try { replying = null; await reply(n.id, text); replyUi = null; sound('done'); talk(); } catch (err) { replying = n.id; toast(explain(err)); ok.disabled = false; }
    };
    return replyUi = f;
  }

  /* ---------- باقي المقارنات ---------- */
  function drawSide() {
    side.hidden = p.items.length < 2;
    if (side.hidden) return;
    if (side.dataset.for !== p.items.map(i => i.id + i.title).join()) {
      side.dataset.for = p.items.map(i => i.id + i.title).join();
      side.replaceChildren(h('h2', {}, 'باقي المشروع'), ...p.items.map(it => h('a', { href: `?p=${id}&v=${it.id}`, 'data-id': it.id, onclick: e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); open(p.items.find(i => i.id === it.id)); } },
        h('span', { className: 'thumb' }, picture(it.after, '', '', () => {}, () => {})), h('span', {}, h('strong', {}, nameOf(it)), h('small')))));
    }
    for (const a of side.querySelectorAll('a')) {
      const ns = notesOf(a.dataset.id), w = ns.filter(n => !isDone(n.id)).length;
      a.toggleAttribute('aria-current', a.dataset.id === cur?.id);
      a.querySelector('small').textContent = !ns.length ? '' : w ? notesText(w) : 'تم حل الملاحظات ✓';
    }
  }

  /* ---------- الشريط السفلي ---------- */
  const clearHash = () => history.replaceState({}, '', location.pathname + location.search);
  function drawDock() {
    dock.replaceChildren();
    const f = fromLink();
    if (admin && f.length) {
      dock.append(h('p', {}, `وصلتك من العميل: ${notesText(f.length)}`), h('div', { className: 'row' },
        busy('احفظها بالمشروع', async () => {
          await change('ملاحظات العميل', d => { const have = new Set([...(d.notes || []).map(x => x.id), ...(d.gone || [])]); d.notes = [...(d.notes || []), ...f.filter(n => !have.has(n.id))]; });
          clearHash(); sound('done'); toast('انحفظت الملاحظات بالمشروع.');
        }, 'main'), h('button', { onclick: () => { incoming = []; clearHash(); refresh(); } }, 'تجاهلها')));
    } else if (!admin && drafts().length) {
      dock.append(h('p', {}, `${notesText(drafts().length)} بعدها ما ${drafts().length === 1 ? 'انرسلت' : 'انرسلن'}`), h('button', { className: 'yes', onclick: () => review() }, ic('send', 20), 'راجع وأرسل'));
    }
    dock.hidden = !dock.children.length;
  }
  /* مراجعة قبل الإرسال: يعدّل أو يحذف، وبعدها يرسل الكل مرة وحدة */
  function review(ended) {
    if (document.querySelector('dialog.review')) return;
    const d = h('dialog', { className: 'review', 'aria-label': 'مراجعة الملاحظات' }), go = h('button', { type: 'button', className: 'yes big' }), list = h('ul', {}), bad = h('div', { hidden: true });
    const num = n => notesOf(n.item).findIndex(x => x.id === n.id) + 1;
    const fill = () => {
      const ds = drafts(); if (!ds.length) return d.close();
      go.replaceChildren(ic('send', 20), ds.length === 1 ? 'أرسل الملاحظة' : `أرسل الكل (${ds.length})`);
      ds.sort((a, b) => p.items.findIndex(i => i.id === a.item) - p.items.findIndex(i => i.id === b.item) || num(a) - num(b));
      list.replaceChildren(...ds.map(n => h('li', {}, h('span', { className: 'num' }, String(num(n))), h('div', { className: 'body' },
        h('small', { className: 'dim' }, [p.items.length > 1 && nameOf(p.items.find(i => i.id === n.item)), n.s != null && `عند ${clock(n.s)}`].filter(Boolean).join(' · ')),
        h('textarea', { rows: 1, maxLength: MAX_TEXT, dir: 'auto', value: n.t, 'aria-label': `نص الملاحظة ${num(n)}`, oninput: e => { n.t = e.target.value; writeDraft(id, draft); } })),
        iconBtn('close', 'احذف الملاحظة', () => { draft.notes = draft.notes.filter(x => x.id !== n.id); writeDraft(id, draft); refresh(); fill(); }))));
    };
    const whatsapp = async () => {
      const ds = drafts(), url = `${linkFor(id)}#n=${await pack(ds)}`;
      if (url.length > 4000) { await copyText(url); toast('انتسخ الرابط. الصقه بالواتساب.'); } else window.open('https://wa.me/?text=' + encodeURIComponent(`ملاحظاتي على "${p.name}":\n${url}`), '_blank', 'noopener');
      draft.done.push(...ds.map(n => n.id)); writeDraft(id, draft); d.close(); refresh();
    };
    go.onclick = async () => {
      if (!INBOX) return whatsapp();
      const blank = list.querySelectorAll('textarea'); for (const t of blank) if (!t.value.trim()) return t.focus();
      go.disabled = true; go.textContent = 'جاري الإرسال…'; failed = false; drafts().forEach(n => queue.add(n.id));
      if (await flush() && !drafts().length) {
        sound('done');
        d.replaceChildren(h('div', { className: 'sent' }, h('span', { className: 'tickmark' }, ic('ok', 44)), h('h2', {}, 'وصلت ملاحظاتك'), h('p', { className: 'dim' }, 'من تنحل، تلقى علامة ✓ يم كل وحدة بنفس هذا الرابط.'), h('div', { className: 'row' }, h('button', { className: 'main', onclick: () => d.close() }, 'تمام'), bellButton())));
      } else { go.disabled = false; fill(); bad.hidden = false; }
    };
    bad.append(h('p', { className: 'bad' }, 'ما انرسلت. جرّب مرة ثانية، أو:'), h('button', { type: 'button', onclick: whatsapp }, 'أرسلها بالواتساب'));
    d.append(h('h2', {}, ended ? 'خلص الفيديو. ترسل ملاحظاتك؟' : 'ترسل ملاحظاتك؟'), h('p', { className: 'dim' }, 'تكدر تعدّل أو تحذف. محد يشوفها قبل ما ترسلها.'), list, bad, h('div', { className: 'row' }, go, h('button', { type: 'button', onclick: () => d.close() }, 'بعدي ما خلصت')));
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => { d.remove(); refresh(); });
    fill(); document.body.append(d); if (d.isConnected && drafts().length) { d.showModal(); go.focus(); }
  }
  const refresh = () => { view?.draw(); talk(); drawSide(); drawDock(); };

  /* ---------- الجديد: إشعار لصاحب الموقع وللعميل ---------- */
  const marks = () => Object.entries(threads).flatMap(([nid, t]) => [t.done && { key: `done:${nid}:${t.done}`, nid, done: true }, ...(t.replies || []).map(x => ({ key: x.id, nid }))]).filter(Boolean);
  function tellClient(loud) {
    const seen = seenIds(), ns = allNotes(), fresh = marks().filter(m => !seen.has(m.key) && ns.some(n => n.id === m.nid));
    if (!fresh.length) return;
    markSeen(fresh.map(m => m.key));
    fresh.forEach(m => { if (!m.done) newOnes.add(m.key); });
    const d = fresh.filter(m => m.done && isDone(m.nid)).length, r = fresh.filter(m => !m.done).length, asked = ns.filter(n => n.by !== 'me');
    const text = [d && (asked.every(n => isDone(n.id)) ? 'تم حل كل ملاحظاتك ✓' : `تم حل ${notesText(d)} ✓`), r && (r === 1 ? 'وصلك رد على ملاحظتك' : `وصلتك ردود على ملاحظاتك (${r})`)].filter(Boolean).join('، ');
    if (!text) return;
    talk();
    const first = ns.find(n => n.id === fresh[0].nid);
    news.replaceChildren(h('p', {}, text), h('button', { onclick: () => { news.hidden = true; if (first.item !== cur.id) open(p.items.find(i => i.id === first.item), false); hot = first.id; talk(); document.getElementById('n-' + first.id)?.scrollIntoView({ block: 'center' }); } }, 'شوفها'));
    news.hidden = false;
    if (loud) alertNew(text);
  }
  let firstPull = true, lastPing = null;
  async function pull() {
    let got;
    try { got = (await inboxRead([id]))[id] || []; } catch { if (firstPull && admin) toast('ما كدرنا نجيب الملاحظات الجديدة. حدّث الصفحة.'); return; }
    const before = new Set(box.map(x => x.id)), seen = seenIds();
    const fresh = got.filter(x => x.k !== 'del' && !before.has(x.id) && !seen.has(x.id) && !gone.has(x.id));
    const moved = got.length !== box.filter(x => x.id).length;
    box = got;
    if (admin && fresh.length) { fresh.forEach(x => newOnes.add(x.id)); markSeen(fresh.map(x => x.id)); if (!firstPull) alertNew(fresh.length === 1 ? 'وصلتك ملاحظة جديدة من العميل' : `وصلتك من العميل: ${notesText(fresh.length)}`); }
    if (moved || firstPull) refresh();
    if (!admin) tellClient(!firstPull);
    if (!admin && pings.get(id) !== lastPing) { lastPing = pings.get(id); if (!firstPull) reload(true); }
    if (admin && inboxV >= 4 && box.some(x => gone.has(x.id)) && Date.now() - lastClean > 330000) { wipe(); }
    firstPull = false;
  }
  let lastLoad = Date.now();
  async function reload(now) {
    if (!now && Date.now() - lastLoad < 25000) return;
    lastLoad = Date.now();
    const np = await loadProject(id).catch(() => undefined);
    if (!np || JSON.stringify(np) === JSON.stringify(p)) return;
    take(np);
    if (!p.items.some(i => i.id === cur?.id)) return p.items.length ? open(p.items[0]) : route();
    refresh(); tellClient(true);
  }

  /* ---------- الصفحة ---------- */
  const rename = async () => {
    const name = (prompt('اسم المشروع:', p.name) || '').trim().slice(0, 80);
    if (!name || name === p.name) return;
    try { projectPage(id, await changeProject(id, 'تغيير اسم مشروع', d => { d.name = name; })); toast('تغيّر الاسم.'); } catch (e) { toast(explain(e)); }
  };
  const tellByWhatsapp = () => {
    const ns = allNotes().filter(n => n.by !== 'me'), d = ns.filter(n => isDone(n.id)).length;
    const line = ns.length && d === ns.length ? 'تم حل كل ملاحظاتك' : d ? `تم حل ${d} من ${ns.length} ملاحظات` : ns.length ? 'رديت على ملاحظاتك' : 'الصور جاهزة للمراجعة';
    window.open('https://wa.me/?text=' + encodeURIComponent(`${line} بمشروع "${p.name}":\n${linkFor(id)}`), '_blank', 'noopener');
  };
  function menu() {
    const m = h('details', { className: 'menu' }, h('summary', {}, 'المزيد'));
    const act = (label, run) => h('button', { type: 'button', onclick: () => { m.open = false; run(); } }, label);
    const list = h('div', {});
    m.addEventListener('toggle', () => { if (m.open) list.replaceChildren(...[
      h('a', { className: 'btn', href: './' }, 'كل المشاريع'),
      act('أضف صورة أو فيديو', () => slot.querySelector('.plus')?.click()),
      cur && act('عدّل العنوان والوصف والمصغرة', () => editItem(cur)),
      act('نزّل المشروع (PDF وصور)', download),
      act('بلّغ العميل بالواتساب', tellByWhatsapp),
      h('a', { className: 'btn', href: `?p=${id}&client=1`, target: '_blank', rel: 'noopener' }, 'شوفه مثل الكلاينت'),
      act('غيّر اسم المشروع', rename), INBOX && bellButton(),
      allNotes().length > 0 && h('button', { type: 'button', className: 'plain', onclick: () => { m.open = false; wipeNotes(allNotes().map(n => n.id), 'كل ملاحظات المشروع'); } }, 'احذف كل ملاحظات المشروع'),
      p.items.length > 1 && cur && deleteButton(() => deleteItem(cur), 'احذف المعروض هسه'),
      deleteButton(async () => { await deleteProject(id); history.pushState({}, '', './'); await homePage(); toast('انحذف المشروع وكل ملفاته، ورابطه ما بقى يفتح.'); }, 'احذف المشروع كله'),
    ].filter(Boolean)); });
    document.addEventListener('click', e => { if (m.open && !m.contains(e.target)) m.open = false; });
    m.append(list); return m;
  }
  async function download() {
    toast('جاري تجهيز الملف…');
    try {
      const data = { name: p.name, items: p.items.map(it => ({ ...it, name: nameOf(it), notes: notesOf(it.id).map(n => ({ ...n, done: isDone(n.id), replies: repliesOf(n.id) })) })) };
      const missing = await exportProject(id, data);
      toast(missing ? `نزل الملف، بس ${missing} ملفات ما كدرنا نجيبها. جرّب مرة ثانية بعد شوية.` : 'نزل الملف على جهازك.');
    } catch (e) { toast(e.message === 'inbox' ? 'ما كدرنا نجيب الملاحظات.' : explain(e)); }
  }
  const closed = () => slot.replaceChildren(plusButton('أضف صورة أو فيديو', () => {
    slot.replaceChildren(addForm({ id, onCancel: closed, onSaved: (_, np) => { const u = new URL(location.href); u.searchParams.set('v', np.items.at(-1).id); history.replaceState({}, '', u); projectPage(id, np); scrollTo(0, 0); toast('انحفظت المقارنة.'); } }));
    slot.scrollIntoView({ block: 'start' });
  }));
  if (admin) closed();
  app.replaceChildren(h('div', { className: 'page' },
    h('header', { className: 'head' }, h('strong', { className: 'pname' }, p.name || 'مقارنة الصور'),
      admin ? h('div', { className: 'row' }, h('button', { className: 'main', onclick: () => copyLink(id) }, 'انسخ رابط الكلاينت'), menu()) : ''),
    news,
    p.items.length ? h('div', { className: 'watch' + (p.items.length < 2 ? ' one' : '') }, left, side) : h('p', { className: 'dim' }, 'ماكو مقارنات بهذا المشروع بعد.'),
    slot, dock));
  if (cur) open(cur, false); else refresh();
  if (INBOX) { pull(); repeat(dock, 40000, pull); flush(); } else if (!admin) tellClient(false);
  if (!admin) {
    repeat(dock, 120000, reload);
    const back = () => { if (!dock.isConnected) document.removeEventListener('visibilitychange', back); else if (!document.hidden) { reload(); if (INBOX) pull(); } };
    document.addEventListener('visibilitychange', back);
  }
}

async function homePage() {
  document.title = 'مقارنة الصور';
  const slot = h('div'), list = h('ul', { className: 'list' }), status = h('p', { className: 'dim' }, 'جاري تحميل مشاريعك…');
  const closed = () => slot.replaceChildren(plusButton('مشروع جديد', () => slot.replaceChildren(addForm({
    onCancel: closed,
    onSaved: (id, p) => { history.pushState({}, '', '?p=' + id); projectPage(id, p); scrollTo(0, 0); toast('انحفظ. أضف شي ثاني أو انسخ الرابط.'); },
  }))));
  closed();
  app.replaceChildren(
    h('header', { className: 'head' }, h('h1', {}, 'مقارنة الصور'), h('div', { className: 'row' }, INBOX && bellButton(),
      h('button', { className: 'plain', onclick: () => { setToken(''); loginPage(); } }, 'تسجيل خروج'))),
    slot, list, status);
  try {
    const dirs = await api(`/contents/projects?ref=${BRANCH}`).catch(e => { if (e.status === 404) return []; throw e; });
    const all = (await Promise.all(dirs.filter(d => d.type === 'dir' && validId(d.name)).map(async d => {
      try { return { id: d.name, ...(await readAt(d.name, BRANCH)) }; } catch { return null; }
    }))).filter(Boolean).sort((a, b) => (b.created || 0) - (a.created || 0));
    status.textContent = all.length ? '' : 'ماكو مشاريع بعد. اضغط الزائد وابدأ بأول واحد.';
    list.append(...all.map(p => {
      const thumb = h('span', { className: 'thumb' });
      if (p.items[0]) thumb.append(picture(p.items[0].after, '', '', () => {}, () => {}), h('span', { className: 'badge' }, countText(p.items.length)));
      else thumb.append('بدون صور');
      const li = h('li', {},
        h('a', { href: '?p=' + p.id }, thumb, h('strong', {}, p.name), ''),
        h('button', { onclick: () => copyLink(p.id) }, 'انسخ الرابط'),
        deleteButton(async () => {
          await deleteProject(p.id);
          li.remove(); toast('انحذف المشروع.');
        }));
      li.dataset.id = p.id;
      return li;
    }));
    let known = null;
    const check = async () => {
      const box = await inboxRead(all.map(p => p.id)).catch(() => null), seen = seenIds(), now = new Set();
      if (!box) return;
      for (const p of all) {
        const fresh = (box[p.id] || []).filter(x => x.k !== 'del' && !seen.has(x.id) && !(p.gone || []).includes(x.id));
        fresh.forEach(x => now.add(x.id));
        const thumb = list.querySelector(`[data-id="${p.id}"] .thumb`);
        thumb?.querySelector('.new')?.remove();
        if (fresh.length) thumb?.append(h('span', { className: 'new' }, fresh.length === 1 ? 'ملاحظة جديدة' : `جديد: ${notesText(fresh.length)}`));
        if (known && fresh.some(x => !known.has(x.id))) alertNew(`وصلتك ملاحظة على "${p.name}"`);
      }
      known = now;
    };
    if (INBOX) { await check(); emptyTrash(); repeat(list, 40000, check); }
  } catch (e) { status.textContent = explain(e); status.className = 'bad'; }
}

function loginPage() {
  document.title = 'مقارنة الصور';
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, dir: 'ltr', placeholder: 'github_pat_…' });
  const status = h('p', { role: 'status' });
  const ok = h('button', { className: 'main', type: 'submit' }, 'دخول');
  const form = h('form', {},
    h('h2', {}, 'دخول صاحب الموقع'),
    h('p', { className: 'dim' }, 'الكلاينت ما يحتاج هاي الصفحة، يفتح الرابط اللي ترسله إله وبس. أنت تحتاج مفتاح من GitHub مرة وحدة على كل جهاز:'),
    h('ol', {},
      h('li', {}, h('a', { href: KEY_URL, target: '_blank', rel: 'noopener' }, 'افتح صفحة إنشاء المفتاح')),
      h('li', {}, 'بخانة Repository access اختار Only select repositories وحدد photo-compare.'),
      h('li', {}, 'تأكد أن بخانة Permissions موجود Contents وعليه Read and write.'),
      h('li', {}, 'اضغط Generate token وانسخ المفتاح والصقه هنا.')),
    h('label', { className: 'f' }, 'المفتاح', key),
    h('p', { className: 'dim' }, 'المفتاح ينحفظ بهذا المتصفح بس. لا ترسله لأي شخص، ولا تدخله على جهاز مو إلك.'),
    status, h('div', { className: 'row' }, ok));
  form.onsubmit = async e => {
    e.preventDefault();
    const t = key.value.trim();
    if (!t) return;
    ok.disabled = true; status.className = 'dim'; status.textContent = 'جاري التأكد من المفتاح…';
    token = t;
    try { await blobUp('b2s='); setToken(t); homePage(); } // تجربة كتابة ما تغيّر شي بالموقع
    catch (err) { token = ''; status.className = 'bad'; status.textContent = err.status === 401 ? 'المفتاح غلط أو منتهي. انسخه كامل وجرّب مرة ثانية.' : explain(err); ok.disabled = false; }
  };
  app.replaceChildren(h('header', { className: 'head' }, h('h1', {}, 'مقارنة الصور')), form);
}

async function route() {
  const q = new URLSearchParams(location.search), id = q.get('p');
  if (id === null) return token ? homePage() : loginPage();
  center(h('p', { className: 'dim' }, 'جاري التحميل…'));
  const gone = () => center(h('h1', {}, 'هذا الرابط ما بي صور'), h('p', { className: 'dim' }, 'يمكن انحذف أو انكتب ناقص. اطلب الرابط مرة ثانية من اللي أرسله.'));
  if (!validId(id)) return gone();
  let incoming = [];
  const packed = /^#n=([\w-]+)$/.exec(location.hash);
  if (packed) try { incoming = await unpack(packed[1]); } catch { toast('رابط الملاحظات ناقص. اطلب من العميل يرسله مرة ثانية.'); }
  try { const p = await loadProject(id); p ? projectPage(id, p, q.has('client'), incoming) : gone(); }
  catch (e) { center(h('p', {}, 'ما كدرنا نحمّل الصور. تأكد من الإنترنت.'), h('button', { onclick: route }, 'جرّب مرة ثانية')); }
}
document.body.append(soundButton());

/* إذا نزلت نسخة جديدة من الموقع، الصفحة تتحدث وحدها، إلا إذا أحد ديكتب أو يرسم أو يرفع أو يشوف فيديو */
const VERSION = new URL(import.meta.url).searchParams.get('v');
async function freshen() {
  const html = await fetch('index.html', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => ''), v = /app\.js\?v=(\d+)/.exec(html)?.[1];
  if (!v || Number(v) <= Number(VERSION)) return;
  const busy = document.querySelector('form:has(.picks), .composer, .cm .rep, dialog[open], .viewer.full') || [...document.querySelectorAll('textarea,input[type=text]')].some(x => x.value) || [...document.querySelectorAll('video')].some(x => !x.paused);
  let tried; try { tried = sessionStorage.getItem('v'); sessionStorage.setItem('v', v); } catch { return; }
  if (busy) { try { sessionStorage.removeItem('v'); } catch {} } else if (tried !== v) location.reload();
}
freshen(); setInterval(() => { if (!document.hidden) freshen(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) freshen(); });
addEventListener('popstate', route);
route();
