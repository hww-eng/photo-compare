// صندوق ملاحظات العملاء لموقع photo-compare (نسخة 6: ملاحظات مكتوبة بس، بدون Drive)
// الإيميل يوصل لصاحب هذا الحساب بس، والعميل ما يوصله أي شي
const SITE = 'https://hww-eng.github.io/photo-compare/';
const store = PropertiesService.getScriptProperties();
const reply = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const okId = s => /^[a-z0-9-]{1,40}$/.test(s);

function doGet(e) {
  const q = e.parameter, out = {}, ping = {}, cache = CacheService.getScriptCache();
  if (q.clean) return reply(okId(q.clean) ? clean(q.clean) : { ok: false });
  if (q.ping) { if (okId(q.ping)) cache.put('ping:' + q.ping, String(Date.now()), 21600); return reply({ ok: true }); }
  const all = store.getProperties();
  String(q.p || '').split(',').filter(okId).forEach(id => { out[id] = []; });
  if (Object.keys(out).length === 1) Object.keys(out).forEach(id => { ping[id] = cache.get('ping:' + id); });
  Object.keys(all).forEach(k => {
    const id = k.split(':')[0];
    if (out[id]) { out[id].push(JSON.parse(all[k])); }
  });
  return reply({ ok: true, v: 6, notes: out, ping: ping });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const d = JSON.parse(e.postData.contents), all = store.getProperties(), add = {};
    if (!okId(d.p) || !Array.isArray(d.notes) || d.notes.length > 40) throw new Error('bad');
    if (Object.keys(all).filter(k => k.indexOf(d.p + ':') === 0).length + d.notes.length > 300) throw new Error('full');
    d.notes.forEach(n => {
      const key = d.p + ':' + n.id, rec = { id: n.id, item: n.item, k: n.k, t: String(n.t || '').slice(0, 500), p: n.p, at: Date.now() };
      if (!okId(n.id)) throw new Error('bad');
      if (all[key]) return;
      add[key] = JSON.stringify(rec);
      if (add[key].length > 4000) throw new Error('bad');
    });
    // المساحة محدودة: نمسح الأقدم إذا قربت تمتلي
    const notes = Object.keys(all).filter(k => k.indexOf(':') > 0);
    const old = notes.sort((a, b) => JSON.parse(all[a]).at - JSON.parse(all[b]).at);
    let size = JSON.stringify(all).length + JSON.stringify(add).length;
    while (size > 200000 && old.length) { const k = old.shift(); size -= k.length + all[k].length; store.deleteProperty(k); }
    store.setProperties(add);
    try { mail(d, add); } catch (err) { console.error(err); }
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: err.message });
  } finally { lock.releaseLock(); }
}

// إيميل إلك أنت بس من توصل ملاحظة أو رسالة، وبالكثير واحد كل 3 دقايق
function mail(d, add) {
  const list = Object.keys(add).map(k => JSON.parse(add[k])).filter(n => n.k !== 'del'), cache = CacheService.getScriptCache();
  if (!list.length || cache.get('mailed')) return;
  cache.put('mailed', '1', 180);
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'ملاحظة جديدة من العميل: ' + String(d.name || d.p).slice(0, 80),
    list.map(n => '• ' + (n.t || 'تحديد بدون كتابة')).join('\n') + '\n\nافتح المشروع:\n' + SITE + '?p=' + d.p);
}

// يمسح اللي حذفه صاحب الموقع فقط: القائمة تنقرا من مستودعه، وما يكدر يغيّرها غيره
function clean(p) {
  const file = 'projects/' + p + '/project.json', get = (u, h) => UrlFetchApp.fetch(u, { muteHttpExceptions: true, headers: h || {} });
  let r = get('https://api.github.com/repos/hww-eng/photo-compare/contents/' + file, { Accept: 'application/vnd.github.raw+json' }), code = r.getResponseCode();
  const sure = code === 200 || code === 404; // المصدر المباشر. إذا مشغول نقرا نسخة ممكن تتأخر 5 دقايق
  if (!sure) { r = get('https://raw.githubusercontent.com/hww-eng/photo-compare/main/' + file); code = r.getResponseCode(); }
  if (code !== 200 && code !== 404) return { ok: false };
  const gone = code === 200 ? JSON.parse(r.getContentText()).gone || [] : null, all = store.getProperties();
  let n = 0;
  Object.keys(all).filter(k => k.indexOf(p + ':') === 0).forEach(k => {
    const rec = JSON.parse(all[k]);
    if (gone ? gone.indexOf(rec.id) < 0 && !(rec.k === 'del' && gone.indexOf(rec.item) >= 0) : !sure && Date.now() - rec.at < 900000) return;
    store.deleteProperty(k); n++;
  });
  return { ok: true, sure: sure, deleted: n };
}

// شغّلها مرة وحدة من زر Run حتى توافق على الصلاحيات
function setup() { clean('setup-check'); MailApp.getRemainingDailyQuota(); Session.getEffectiveUser().getEmail(); }
