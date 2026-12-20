/* TutorNote — ผู้ช่วยหลังบ้านสำหรับครูสอนพิเศษ (ใช้คนเดียว)
 * ข้อมูลทั้งหมดเก็บในเครื่อง (IndexedDB) ไม่ส่งออกไปที่ไหน
 */
'use strict';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const baht = (n) => (n < 0 ? '-฿' : '฿') + nf.format(Math.abs(Math.round((n || 0) * 100) / 100));
const hrs = (h) => `${nf.format(Math.round((h || 0) * 100) / 100)} ชม.`;
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => isoOf(new Date());
const parseISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_DAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const thDate = (iso) => { const d = parseISO(iso); return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${String(d.getFullYear() + 543).slice(2)}`; };
const thDay = (iso) => { const d = parseISO(iso); return `${TH_DAYS[d.getDay()]} ${d.getDate()} ${TH_MONTHS[d.getMonth()]}`; };
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${TH_MONTHS_FULL[m - 1]} ${y + 543}`; };
const ymOf = (iso) => iso.slice(0, 7);
const shiftYM = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[,฿\s]/g, '')); return isFinite(n) ? n : 0; };
const weekStart = (iso) => { const d = parseISO(iso); const wd = (d.getDay() + 6) % 7; return addDays(iso, -wd); }; // Monday
const toMin = (hhmm) => { const [h, m] = (hhmm || '0:0').split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const COLORS = ['#4f46e5', '#2563eb', '#0f766e', '#c2410c', '#be185d', '#7c3aed', '#ca8a04', '#15803d', '#475569'];
const Cap = window.Capacitor;
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const plugin = (name) => (isNative && Cap.Plugins ? Cap.Plugins[name] : null);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2400);
}

// ---------- storage (IndexedDB) ----------
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('tutornote', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('files'); };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const s = t.objectStore(store);
      const req = fn(s); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  get(store, key) { return this.tx(store, 'readonly', (s) => s.get(key)); },
  put(store, key, val) { return this.tx(store, 'readwrite', (s) => s.put(val, key)); },
  del(store, key) { return this.tx(store, 'readwrite', (s) => s.delete(key)); },
  keys(store) { return this.tx(store, 'readonly', (s) => s.getAllKeys()); },
  clear(store) { return this.tx(store, 'readwrite', (s) => s.clear()); },
};

const DEFAULT_SETTINGS = { teacher: '', promptpay: '', cancelHours: 24, cancelPct: 50, travelMin: 30, remindMin: 60, defaultDur: 60 };
const freshState = () => ({ v: 1, students: [], lessons: [], packages: [], payments: [], docs: [], settings: { ...DEFAULT_SETTINGS } });
let S = freshState();

async function load() {
  await DB.open();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignore */ }
  const saved = await DB.get('kv', 'state');
  if (saved) { S = Object.assign(freshState(), saved); S.settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) }; }
}
async function save() {
  await DB.put('kv', 'state', S);
  updateBadge();
  scheduleNotifications();
}

// ---------- domain ----------
const activeStudents = () => S.students.filter((s) => !s.archived).sort((a, b) => a.name.localeCompare(b.name, 'th'));
const stuById = (id) => S.students.find((s) => s.id === id);
const stuName = (id) => { const s = stuById(id); return s ? (s.nickname ? `${s.nickname}` : s.name) : '—'; };
const stuFull = (s) => (s.nickname ? `${s.nickname} (${s.name})` : s.name);
const stuColor = (id) => stuById(id)?.color || COLORS[0];
const initial = (s) => (s.nickname || s.name || '?').trim().charAt(0).toUpperCase();
const lessonStart = (l) => { const d = parseISO(l.date); d.setMinutes(toMin(l.start)); return d; };
const lessonEnd = (l) => new Date(lessonStart(l).getTime() + l.dur * 60000);
const byStart = (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start);
const rateOf = (s, mode) => num(mode === 'online' ? s.rateOnline : s.rateOnsite) || num(s.rateOnsite) || num(s.rateOnline);
const placeOf = (l) => l.place || (l.mode === 'online' ? stuById(l.studentId)?.link : stuById(l.studentId)?.address) || '';
const isLink = (s) => /^https?:\/\//i.test(String(s || '').trim());
const needsMark = (l) => l.status === 'scheduled' && lessonEnd(l) < new Date();

// Fill in what a lesson costs when it is taught or cancelled.
function settle(l, chargePct = 100) {
  const s = stuById(l.studentId) || {};
  const h = (l.dur / 60) * (chargePct / 100);
  l.chargePct = chargePct;
  if (s.billing === 'package') { l.bill = 'package'; l.hoursUsed = h; l.charge = 0; }
  else { l.bill = 'session'; l.hoursUsed = 0; l.charge = Math.round(rateOf(s, l.mode) * h * 100) / 100; }
}
function unsettle(l) { delete l.bill; delete l.hoursUsed; delete l.charge; delete l.chargePct; }

// Money owed by a student. Optional date range [from, to] (ISO, inclusive).
function ledger(sid, from = '0000-00-00', to = '9999-99-99') {
  const inR = (d) => d >= from && d <= to;
  let charges = 0, packages = 0, paid = 0;
  for (const l of S.lessons) if (l.studentId === sid && l.charge && inR(l.date)) charges += l.charge;
  for (const p of S.packages) if (p.studentId === sid && inR(p.date)) packages += num(p.price);
  for (const p of S.payments) if (p.studentId === sid && inR(p.date)) paid += num(p.amount);
  return { charges, packages, paid, balance: charges + packages - paid };
}
const balanceOf = (sid) => ledger(sid).balance;
function hoursLeft(sid) {
  let bought = 0, used = 0;
  for (const p of S.packages) if (p.studentId === sid) bought += num(p.hours);
  for (const l of S.lessons) if (l.studentId === sid && l.hoursUsed) used += l.hoursUsed;
  return { bought, used, left: bought - used };
}
function monthEarned(ym) {
  let session = 0, pkg = 0, hours = 0, count = 0;
  for (const l of S.lessons) if (ymOf(l.date) === ym && (l.status === 'done' || l.charge || l.hoursUsed)) {
    session += l.charge || 0; if (l.status === 'done') { hours += l.dur / 60; count++; }
  }
  for (const p of S.packages) if (ymOf(p.date) === ym) pkg += num(p.price);
  const paid = S.payments.filter((p) => ymOf(p.date) === ym).reduce((a, p) => a + num(p.amount), 0);
  return { session, pkg, total: session + pkg, hours, count, paid };
}

// Overlap / travel-time checks against the same day's other lessons.
function conflictsFor(l) {
  const out = [];
  const a0 = toMin(l.start), a1 = a0 + l.dur;
  for (const o of S.lessons) {
    if (o.id === l.id || o.date !== l.date || o.status === 'cancel') continue;
    const b0 = toMin(o.start), b1 = b0 + o.dur;
    if (a0 < b1 && b0 < a1) { out.push(`ชนกับคลาส ${stuName(o.studentId)} ${o.start}–${fromMin(b1)}`); continue; }
    if (l.mode === 'onsite' || o.mode === 'onsite') {
      const gap = a0 >= b1 ? a0 - b1 : b0 - a1;
      const need = l.mode === 'onsite' && o.mode === 'onsite' ? S.settings.travelMin : Math.round(S.settings.travelMin / 2);
      if (gap < need && placeOf(l) !== placeOf(o)) out.push(`ห่างจากคลาส ${stuName(o.studentId)} แค่ ${gap} นาที (ควรเผื่อเดินทาง ${need} นาที)`);
    }
  }
  return out;
}

// ---------- PromptPay QR (EMVCo) ----------
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const tlv = (id, v) => id + pad(v.length) + v;
function promptpayPayload(target, amount) {
  const t = String(target || '').replace(/\D/g, '');
  let acc;
  if (t.length === 10 && t[0] === '0') acc = tlv('01', '0066' + t.slice(1));
  else if (t.length === 13) acc = tlv('02', t);
  else if (t.length === 15) acc = tlv('03', t);
  else return null;
  let p = tlv('00', '01') + tlv('01', amount ? '12' : '11') + tlv('29', tlv('00', 'A000000677010111') + acc) + tlv('53', '764');
  if (amount) p += tlv('54', (Math.round(amount * 100) / 100).toFixed(2));
  p += tlv('58', 'TH') + '6304';
  return p + crc16(p);
}
function qrMatrix(text) {
  if (typeof qrcode !== 'function') return null;
  const q = qrcode(0, 'M'); q.addData(text); q.make(); return q;
}
function qrSvg(text, size = 220) {
  const q = qrMatrix(text); if (!q) return '';
  const n = q.getModuleCount(), m = 4, total = n + m * 2; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m},${r + m}h1v1h-1z`;
  return `<svg viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" style="background:#fff;border-radius:10px"><path d="${d}" fill="#000"/></svg>`;
}

// ---------- files ----------
function compressImage(file, maxSide = 1600, q = 0.75) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = (e) => { URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}
const readDataURL = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
const dataURLtoBlob = (u) => { const [h, b] = u.split(','); const mime = h.match(/:(.*?);/)[1]; const bin = atob(b); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: mime }); };

// Share a file (data URL or text) via the Android share sheet or the browser.
async function shareFile(name, dataUrlOrText, mime, isText = false) {
  try {
    const FS = plugin('Filesystem'), Share = plugin('Share');
    if (FS && Share) {
      const r = isText
        ? await FS.writeFile({ path: name, data: dataUrlOrText, directory: 'CACHE', encoding: 'utf8' })
        : await FS.writeFile({ path: name, data: dataUrlOrText.split(',')[1], directory: 'CACHE' });
      await Share.share({ title: name, url: r.uri, dialogTitle: 'ส่ง/บันทึกไฟล์' });
      return true;
    }
    const blob = isText ? new Blob([dataUrlOrText], { type: mime }) : dataURLtoBlob(dataUrlOrText);
    const file = new File([blob], name, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return true; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return true;
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
    console.error(e); toast('ส่งไฟล์ไม่สำเร็จ'); return false;
  }
}
async function shareText(text) {
  try {
    const Share = plugin('Share');
    if (Share) { await Share.share({ text, dialogTitle: 'ส่งข้อความ' }); return; }
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  copyText(text);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('คัดลอกแล้ว วางในแชต LINE ได้เลย'); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('คัดลอกแล้ว'); }
}
function openExternal(url) {
  const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.click();
}
const mapUrl = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

// ---------- notifications (Android app only) ----------
let notifTimer = null;
function scheduleNotifications() {
  const LN = plugin('LocalNotifications');
  if (!LN) return;
  clearTimeout(notifTimer);
  notifTimer = setTimeout(async () => {
    try {
      const perm = await LN.checkPermissions();
      if (perm.display !== 'granted') return;
      const pending = await LN.getPending();
      if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      const now = Date.now(); const list = []; let id = 1;
      const upcoming = S.lessons.filter((l) => l.status === 'scheduled' && lessonEnd(l).getTime() + 15 * 60000 > now).sort(byStart).slice(0, 30);
      for (const l of upcoming) {
        const where = placeOf(l);
        const before = new Date(lessonStart(l).getTime() - S.settings.remindMin * 60000);
        if (S.settings.remindMin > 0 && before.getTime() > now) list.push({
          id: id++, title: `อีก ${S.settings.remindMin >= 60 ? S.settings.remindMin / 60 + ' ชม.' : S.settings.remindMin + ' นาที'}: ${stuName(l.studentId)} ${l.start}`,
          body: `${l.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์'}${where ? ' · ' + where : ''}`, schedule: { at: before, allowWhileIdle: true },
        });
        const after = new Date(lessonEnd(l).getTime() + 15 * 60000);
        if (after.getTime() > now) list.push({
          id: id++, title: `บันทึกคลาส ${stuName(l.studentId)} หรือยัง?`, body: 'กด "สอนแล้ว" และจดการบ้านไว้ เพื่อให้ยอดค่าเรียนถูกต้อง',
          schedule: { at: after, allowWhileIdle: true },
        });
      }
      if (list.length) await LN.schedule({ notifications: list });
    } catch (e) { console.warn('notif', e); }
  }, 500);
}
async function askNotifPermission() {
  const LN = plugin('LocalNotifications');
  if (!LN) return false;
  try { const r = await LN.requestPermissions(); scheduleNotifications(); return r.display === 'granted'; } catch { return false; }
}
function updateBadge() {
  const n = S.lessons.filter(needsMark).length;
  const b = $('#todoBadge'); b.hidden = !n; b.textContent = n;
  try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* ignore */ }
}

// ---------- sheet (bottom modal) with Android back support ----------
let sheetOpen = false;
function openSheet(html, onMount) {
  $('#sheetBody').innerHTML = html;
  $('#sheetWrap').hidden = false;
  $('.sheet').scrollTop = 0;
  if (!sheetOpen) { history.pushState({ sheet: true }, ''); sheetOpen = true; }
  document.body.style.overflow = 'hidden';
  onMount && onMount($('#sheetBody'));
}
function closeSheet() { if (sheetOpen) history.back(); }
// Close the current sheet, then open another once the history has settled.
function swapSheet(fn) { if (!sheetOpen) return fn(); closeSheet(); setTimeout(fn, 60); }
window.addEventListener('popstate', () => {
  if (sheetOpen) {
    sheetOpen = false; $('#sheetWrap').hidden = true; $('#sheetBody').innerHTML = ''; document.body.style.overflow = '';
  }
});
$('#sheetWrap').addEventListener('click', (e) => { if (e.target.matches('[data-close]')) closeSheet(); });

// ---------- router ----------
const routes = { '': viewHome, schedule: viewSchedule, students: viewStudents, student: viewStudent, money: viewMoney, settings: viewSettings };
let lastScroll = {};
function render(keepScroll = false) {
  const [, name = '', arg] = location.hash.replace(/^#/, '').split('/');
  const fn = routes[name] || viewHome;
  const tab = name === 'student' ? 'students' : (name || 'home');
  $$('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  $('#backBtn').hidden = !(name === 'student' || name === 'settings');
  $('#gearBtn').hidden = name === 'settings';
  $('#topAction').innerHTML = '';
  const y = window.scrollY;
  if (!S.students.length && !['settings', 'students'].includes(name)) viewOnboard(); else fn(arg && decodeURIComponent(arg));
  window.scrollTo(0, keepScroll ? y : 0);
}
const refresh = () => render(true);
window.addEventListener('hashchange', () => render());
$('#backBtn').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));
$('#fab').addEventListener('click', () => (S.students.some((s) => !s.archived) ? lessonSheet() : studentSheet()));
const setTitle = (t) => ($('#title').textContent = t);
const view = (html) => ($('#view').innerHTML = html);

// ---------- shared row renderers ----------
function lessonRow(l, { showDate = false } = {}) {
  const s = stuById(l.studentId) || {};
  const end = fromMin(toMin(l.start) + l.dur);
  let st = '';
  if (l.status === 'done') st = '<span class="status done">✓ สอนแล้ว</span>';
  else if (l.status === 'cancel') st = `<span class="status cancel">ยกเลิก${l.chargePct ? ` · คิด ${l.chargePct}%` : ''}</span>`;
  else if (needsMark(l)) st = '<span class="status todo">รอบันทึก</span>';
  const where = placeOf(l);
  return `<div class="lesson ${l.status === 'cancel' ? 'cancelled' : ''}" data-lesson="${l.id}" style="--c:${s.color || COLORS[0]}">
    <div class="time">${l.start}<small>${end}</small></div><div class="bar-c"></div>
    <div class="grow"><div class="t1">${esc(stuName(l.studentId))} <span class="tag ${l.mode}">${l.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์'}</span></div>
      <div class="t2">${[showDate && thDay(l.date), s.subject, where && !isLink(where) && where, l.topic].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div>
    ${st}</div>`;
}
function bindLessons(root = document) {
  $$('[data-lesson]', root).forEach((el) => (el.onclick = () => lessonActionSheet(S.lessons.find((l) => l.id === el.dataset.lesson))));
}
function studentRow(s) {
  const bal = balanceOf(s.id);
  const hl = s.billing === 'package' ? hoursLeft(s.id).left : null;
  let right = '';
  if (bal > 0.005) right = `<span class="pill overdue">ค้าง ${baht(bal)}</span>`;
  else if (hl !== null) right = `<span class="pill ${hl <= 2 ? 'soon' : ''}">เหลือ ${hrs(hl)}</span>`;
  else if (bal < -0.005) right = `<span class="pill">เครดิต ${baht(-bal)}</span>`;
  return `<a class="row" href="#/student/${s.id}" style="--c:${s.color}">
    <div class="avatar">${esc(initial(s))}</div>
    <div class="grow"><div class="t1">${esc(stuFull(s))}${s.archived ? ' <span class="pill">หยุดเรียน</span>' : ''}</div>
    <div class="t2">${esc([s.subject, s.level].filter(Boolean).join(' · ') || (s.billing === 'package' ? 'แพ็กเกจชั่วโมง' : 'จ่ายรายครั้ง'))}</div></div>${right}</a>`;
}

// ---------- views ----------
function viewOnboard() {
  setTitle('TutorNote');
  view(`<div class="onboard">
    <div class="logo">📚</div>
    <h2>ยินดีต้อนรับคุณครู</h2>
    <p class="muted">เริ่มจากเพิ่มนักเรียนคนแรก พร้อมราคาต่อชั่วโมง<br>จากนั้นลงตารางสอน กด "สอนแล้ว" หลังจบคลาส<br>แล้วแอพจะนับชั่วโมงและค่าเรียนให้เอง</p>
    <button class="btn block" id="addFirst">＋ เพิ่มนักเรียนคนแรก</button>
    <button class="btn ghost block" style="margin-top:10px" id="goSet">ตั้งค่าพร้อมเพย์ / กติกายกเลิก</button>
    <p class="small muted" style="margin-top:18px">ข้อมูลเก็บในเครื่องนี้เท่านั้น สำรองข้อมูลได้ที่หน้าตั้งค่า</p>
  </div>`);
  $('#addFirst').onclick = () => studentSheet();
  $('#goSet').onclick = () => (location.hash = '#/settings');
}

function viewHome() {
  setTitle('วันนี้');
  const today = todayISO();
  const now = new Date();
  const todays = S.lessons.filter((l) => l.date === today).sort(byStart);
  const todo = S.lessons.filter((l) => needsMark(l) && l.date !== today).sort(byStart);
  const upcoming = S.lessons.filter((l) => l.status === 'scheduled' && l.date > today && l.date <= addDays(today, 7)).sort(byStart);
  const ws = weekStart(today);
  const weekHours = S.lessons.filter((l) => l.date >= ws && l.date <= addDays(ws, 6) && l.status !== 'cancel').reduce((a, l) => a + l.dur / 60, 0);
  const owing = activeStudents().map((s) => ({ s, b: balanceOf(s.id) })).filter((x) => x.b > 0.005).sort((a, b) => b.b - a.b);
  const totalOwing = S.students.reduce((a, s) => a + Math.max(0, balanceOf(s.id)), 0);
  const lowPkg = activeStudents().filter((s) => s.billing === 'package').map((s) => ({ s, h: hoursLeft(s.id).left })).filter((x) => x.h <= 2);
  const h = now.getHours();
  const greet = h < 12 ? 'อรุณสวัสดิ์' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
  const left = todays.filter((l) => l.status === 'scheduled' && lessonEnd(l) > now).length;

  view(`
    <div class="card hero">
      <div class="small muted">${greet}${S.settings.teacher ? ' ครู' + esc(S.settings.teacher) : ''} · ${TH_DAYS_FULL[now.getDay()]} ${thDate(today)}</div>
      <div class="big">${todays.filter((l) => l.status !== 'cancel').length ? `วันนี้มี ${todays.filter((l) => l.status !== 'cancel').length} คลาส` : 'วันนี้ไม่มีคลาส'}</div>
      <div class="stats" style="margin-top:10px">
        <div class="stat"><div class="v">${left}</div><div class="l">คลาสที่เหลือวันนี้</div></div>
        <div class="stat"><div class="v">${nf.format(Math.round(weekHours * 10) / 10)}</div><div class="l">ชม.สอนสัปดาห์นี้</div></div>
        <div class="stat"><div class="v">${baht(totalOwing)}</div><div class="l">ค้างรับทั้งหมด</div></div>
      </div>
    </div>

    ${todo.length ? `<div class="section-title"><span class="warn">รอบันทึก ${todo.length} คลาส</span><span class="small">แตะเพื่อกด "สอนแล้ว"</span></div>
      <div class="list">${todo.map((l) => lessonRow(l, { showDate: true })).join('')}</div>` : ''}

    <div class="section-title">ตารางวันนี้ <a class="link-btn" href="#/schedule">ทั้งสัปดาห์</a></div>
    <div class="list">${todays.length ? todays.map((l) => lessonRow(l)).join('') : '<div class="empty">ว่างทั้งวัน ☕ กด ＋ เพื่อลงคลาส</div>'}</div>

    ${lowPkg.length ? `<div class="section-title">แพ็กเกจใกล้หมด</div><div class="list">${lowPkg.map((x) => `<a class="row" href="#/student/${x.s.id}" style="--c:${x.s.color}"><div class="avatar">${esc(initial(x.s))}</div>
      <div class="grow"><div class="t1">${esc(stuFull(x.s))}</div><div class="t2">ควรแจ้งต่อแพ็กเกจ</div></div><span class="pill ${x.h <= 0 ? 'overdue' : 'soon'}">เหลือ ${hrs(x.h)}</span></a>`).join('')}</div>` : ''}

    ${owing.length ? `<div class="section-title">ค้างจ่าย <a class="link-btn" href="#/money">ดูทั้งหมด</a></div><div class="list">${owing.slice(0, 5).map((x) => studentRow(x.s)).join('')}</div>` : ''}

    <div class="section-title">7 วันข้างหน้า</div>
    <div class="list">${upcoming.length ? upcoming.slice(0, 12).map((l) => lessonRow(l, { showDate: true })).join('') : '<div class="empty">ยังไม่มีคลาสล่วงหน้า</div>'}</div>
  `);
  bindLessons();
}

let schedWeek = null;
function viewSchedule() {
  setTitle('ตารางสอน');
  $('#topAction').innerHTML = '<button class="link-btn" id="addL">＋ คลาส</button>';
  $('#addL').onclick = () => lessonSheet();
  const today = todayISO();
  const ws = schedWeek || weekStart(today);
  const days = [...Array(7)].map((_, i) => addDays(ws, i));
  const inWeek = S.lessons.filter((l) => l.date >= ws && l.date <= days[6]).sort(byStart);
  const active = inWeek.filter((l) => l.status !== 'cancel');
  const hours = active.reduce((a, l) => a + l.dur / 60, 0);
  const d0 = parseISO(ws), d6 = parseISO(days[6]);
  const range = d0.getMonth() === d6.getMonth() ? `${d0.getDate()}–${d6.getDate()} ${TH_MONTHS[d6.getMonth()]}` : `${d0.getDate()} ${TH_MONTHS[d0.getMonth()]} – ${d6.getDate()} ${TH_MONTHS[d6.getMonth()]}`;
  view(`
    <div class="month-nav"><button id="pw">‹</button><div style="text-align:center"><b>${range} ${d6.getFullYear() + 543}</b><div class="small muted">${active.length} คลาส · ${hrs(hours)}</div></div><button id="nw">›</button></div>
    <div class="week-strip">${days.map((d) => { const n = inWeek.filter((l) => l.date === d && l.status !== 'cancel').length; return `<button data-day="${d}" class="${d === today ? 'today' : ''}">${TH_DAYS[parseISO(d).getDay()]}<b>${parseISO(d).getDate()}</b><i>${'•'.repeat(Math.min(n, 4))}</i></button>`; }).join('')}</div>
    ${ws !== weekStart(today) ? '<div style="text-align:center"><button class="link-btn" id="thisW">กลับไปสัปดาห์นี้</button></div>' : ''}
    ${days.map((d) => { const ls = inWeek.filter((l) => l.date === d); return `<div class="day-head ${d === today ? 'today' : ''}" id="d-${d}"><span>${TH_DAYS_FULL[parseISO(d).getDay()]} ${thDate(d)}${d === today ? ' · วันนี้' : ''}</span><button class="link-btn small" data-add="${d}">＋</button></div>
      <div class="list">${ls.length ? ls.map((l) => lessonRow(l)).join('') : '<div class="empty" style="padding:10px">—</div>'}</div>`; }).join('')}
    <button class="btn ghost block" id="copyW" style="margin-top:6px">คัดลอกตารางสัปดาห์นี้ไปสัปดาห์หน้า</button>
  `);
  $('#pw').onclick = () => { schedWeek = addDays(ws, -7); render(); };
  $('#nw').onclick = () => { schedWeek = addDays(ws, 7); render(); };
  const tw = $('#thisW'); if (tw) tw.onclick = () => { schedWeek = null; render(); };
  $$('[data-day]').forEach((b) => (b.onclick = () => { const el = $('#d-' + b.dataset.day); window.scrollTo({ top: el.offsetTop - 70, behavior: 'smooth' }); }));
  $$('[data-add]').forEach((b) => (b.onclick = () => lessonSheet(null, { date: b.dataset.add })));
  $('#copyW').onclick = async () => {
    const src = inWeek.filter((l) => l.status !== 'cancel');
    if (!src.length) return toast('สัปดาห์นี้ยังไม่มีคลาส');
    const next = S.lessons.filter((l) => l.date > days[6] && l.date <= addDays(days[6], 7));
    const copies = src.filter((l) => !next.some((n) => n.studentId === l.studentId && n.date === addDays(l.date, 7) && n.start === l.start))
      .map((l) => ({ id: uid(), studentId: l.studentId, date: addDays(l.date, 7), start: l.start, dur: l.dur, mode: l.mode, place: l.place || '', plan: '', status: 'scheduled', seriesId: l.seriesId || null }));
    if (!copies.length) return toast('สัปดาห์หน้ามีคลาสเหล่านี้อยู่แล้ว');
    if (!confirm(`คัดลอก ${copies.length} คลาสไปสัปดาห์หน้า?`)) return;
    S.lessons.push(...copies); await save(); schedWeek = addDays(ws, 7); render(); toast(`เพิ่ม ${copies.length} คลาสแล้ว`);
  };
  bindLessons();
  if (ws === weekStart(today) && !schedWeek) setTimeout(() => { const el = $('#d-' + today); if (el && el.offsetTop > 300) window.scrollTo(0, el.offsetTop - 70); }, 0);
}

let showArchived = false;
function viewStudents() {
  setTitle('นักเรียน');
  $('#topAction').innerHTML = '<button class="link-btn" id="addS">＋ เพิ่ม</button>';
  $('#addS').onclick = () => studentSheet();
  const act = activeStudents();
  const arch = S.students.filter((s) => s.archived);
  view(`
    ${S.students.length > 6 ? '<input class="input" id="q" placeholder="🔍 ค้นหาชื่อ / วิชา" style="margin-bottom:10px">' : ''}
    <div class="list" id="slist">${act.length ? act.map(studentRow).join('') : '<div class="empty">ยังไม่มีนักเรียน<br><br><button class="btn" id="addS2">＋ เพิ่มนักเรียน</button></div>'}</div>
    ${arch.length ? `<div class="section-title">หยุดเรียน (${arch.length}) <button class="link-btn" id="togA">${showArchived ? 'ซ่อน' : 'แสดง'}</button></div>
      ${showArchived ? `<div class="list">${arch.map(studentRow).join('')}</div>` : ''}` : ''}
  `);
  const a2 = $('#addS2'); if (a2) a2.onclick = () => studentSheet();
  const tg = $('#togA'); if (tg) tg.onclick = () => { showArchived = !showArchived; refresh(); };
  const q = $('#q');
  if (q) q.oninput = () => {
    const k = q.value.trim().toLowerCase();
    $('#slist').innerHTML = act.filter((s) => [s.name, s.nickname, s.subject, s.level, s.parent].join(' ').toLowerCase().includes(k)).map(studentRow).join('') || '<div class="empty">ไม่พบ</div>';
  };
}

const stuTab = {};
async function viewStudent(id) {
  const s = stuById(id);
  if (!s) { location.hash = '#/students'; return; }
  setTitle(s.nickname || s.name);
  $('#topAction').innerHTML = '<button class="link-btn" id="editS">แก้ไข</button>';
  $('#editS').onclick = () => studentSheet(s);
  const today = todayISO();
  const ls = S.lessons.filter((l) => l.studentId === id);
  const upcoming = ls.filter((l) => l.status === 'scheduled' && !needsMark(l)).sort(byStart).slice(0, 6);
  const pendingMark = ls.filter(needsMark).sort(byStart);
  const history = ls.filter((l) => l.status !== 'scheduled').sort((a, b) => byStart(b, a));
  const bal = balanceOf(id), hl = hoursLeft(id);
  const docs = S.docs.filter((d) => d.studentId === id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const tab = stuTab[id] || 'lessons';
  const ym = ymOf(today);
  const month = ls.filter((l) => ymOf(l.date) === ym && l.status === 'done');
  const phone = (s.phone || '').replace(/[^\d+]/g, '');

  let body = '';
  if (tab === 'lessons') {
    body = `${pendingMark.length ? `<div class="section-title"><span class="warn">รอบันทึก</span></div><div class="list">${pendingMark.map((l) => lessonRow(l, { showDate: true })).join('')}</div>` : ''}
      <div class="section-title">คลาสถัดไป <button class="link-btn" id="addL2">＋ ลงคลาส</button></div>
      <div class="list">${upcoming.length ? upcoming.map((l) => lessonRow(l, { showDate: true })).join('') : '<div class="empty">ยังไม่มีคลาสล่วงหน้า</div>'}</div>
      <div class="section-title">บันทึกการเรียน & การบ้าน <span class="small">${history.length} ครั้ง</span></div>
      <div class="list">${history.length ? history.slice(0, 40).map((l) => `<div class="row" data-lesson="${l.id}" style="display:block">
        <div class="kv" style="font-size:14px"><b>${thDay(l.date)} · ${l.start} <span class="tag ${l.mode}">${l.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์'}</span></b>
          <span class="${l.status === 'done' ? 'in' : 'muted'}">${l.status === 'done' ? hrs(l.dur / 60) : 'ยกเลิก' + (l.chargePct ? ` (${l.chargePct}%)` : '')}</span></div>
        ${l.topic ? `<div class="hw">📖 ${esc(l.topic)}</div>` : ''}
        ${l.homework ? `<div class="hw"><b>การบ้าน:</b> ${esc(l.homework)} ${l.hwDone ? '<span class="pill">ส่งแล้ว</span>' : ''}</div>` : ''}
        ${l.note ? `<div class="hw muted">📝 ${esc(l.note)}</div>` : ''}
        ${l.status === 'done' && !l.topic && !l.homework ? '<div class="hw muted">แตะเพื่อจดเนื้อหา/การบ้าน</div>' : ''}
      </div>`).join('') : '<div class="empty">ยังไม่มีประวัติ</div>'}</div>`;
  } else if (tab === 'money') {
    const items = [
      ...ls.filter((l) => l.charge).map((l) => ({ date: l.date, t: `${l.status === 'cancel' ? 'ยกเลิก (คิด ' + l.chargePct + '%)' : 'เรียน'} ${hrs(l.dur / 60 * (l.chargePct || 100) / 100)}`, amt: l.charge, kind: 'out' })),
      ...S.packages.filter((p) => p.studentId === id).map((p) => ({ date: p.date, t: `แพ็กเกจ ${hrs(num(p.hours))}${p.note ? ' · ' + p.note : ''}`, amt: num(p.price), kind: 'out', pkg: p.id })),
      ...S.payments.filter((p) => p.studentId === id).map((p) => ({ date: p.date, t: `รับเงิน${p.note ? ' · ' + p.note : ''}`, amt: num(p.amount), kind: 'in', pay: p.id })),
    ].sort((a, b) => b.date.localeCompare(a.date));
    body = `<div class="btn-row" style="margin-top:0"><button class="btn ghost" id="addPkg">＋ แพ็กเกจชั่วโมง</button><button class="btn ghost" id="bill">🧾 ใบสรุปยอด</button></div>
      <div class="section-title">รายการเงิน</div>
      <div class="list">${items.length ? items.slice(0, 80).map((x) => `<div class="row" ${x.pkg ? `data-pkg="${x.pkg}"` : ''} ${x.pay ? `data-pay="${x.pay}"` : ''}>
        <div class="grow"><div class="t1">${esc(x.t)}</div><div class="t2">${thDate(x.date)}</div></div>
        <b class="num ${x.kind === 'in' ? 'in' : ''}">${x.kind === 'in' ? '−' : '+'}${baht(x.amt)}</b></div>`).join('') : '<div class="empty">ยังไม่มีรายการ</div>'}</div>
      <p class="small muted">+ คือยอดที่ต้องเก็บ (ค่าเรียน/แพ็กเกจ) − คือเงินที่ได้รับแล้ว แตะรายการแพ็กเกจหรือรับเงินเพื่อแก้ไข</p>`;
  } else {
    body = `<div class="section-title">เอกสาร / ใบงาน / รูปการบ้าน <label class="link-btn" for="upDoc">＋ เพิ่มไฟล์</label></div>
      <input type="file" id="upDoc" multiple hidden accept="image/*,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt">
      ${docs.length ? `<div class="docs">${await Promise.all(docs.map(async (d) => {
        const isImg = /^image\//.test(d.type);
        const src = isImg ? await DB.get('files', d.id) : null;
        return `<div class="doc" data-doc="${d.id}">${src ? `<img src="${src}" alt="">` : `<div class="ic">${/pdf/.test(d.type) ? '📕' : '📄'}</div><span>${esc(d.name)}</span><span class="muted">${thDate(d.date)}</span>`}</div>`;
      })).then((a) => a.join(''))}</div>` : '<div class="card empty">ยังไม่มีไฟล์ เก็บใบงาน รูปการบ้าน หรือผลสอบไว้ที่นี่ได้</div>'}
      <div class="section-title">โน้ตเกี่ยวกับนักเรียน <button class="link-btn" id="editNote">แก้ไข</button></div>
      <div class="card note-box">${s.notes ? esc(s.notes) : '<span class="muted">เช่น จุดอ่อน เป้าหมาย สไตล์การเรียน วันสอบ</span>'}</div>`;
  }

  view(`
    <div class="card">
      <div class="prof" style="--c:${s.color}"><div class="avatar lg">${esc(initial(s))}</div>
        <div class="grow"><h2>${esc(stuFull(s))}</h2><div class="small muted">${esc([s.subject, s.level].filter(Boolean).join(' · '))}${s.parent ? `<br>ผู้ปกครอง: ${esc(s.parent)}` : ''}</div></div></div>
      <div class="actions">
        ${phone ? `<a href="tel:${esc(phone)}"><span class="ic">📞</span>โทร</a>` : '<button disabled style="opacity:.4"><span class="ic">📞</span>โทร</button>'}
        ${s.link ? `<button id="openLink"><span class="ic">💻</span>ลิงก์เรียน</button>` : s.address ? `<button id="openMap"><span class="ic">📍</span>แผนที่</button>` : '<button disabled style="opacity:.4"><span class="ic">📍</span>สถานที่</button>'}
        <button id="addL"><span class="ic">🗓️</span>ลงคลาส</button>
        <button id="pay"><span class="ic">💵</span>รับเงิน</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><div class="v ${bal > 0.005 ? 'danger' : 'in'}">${bal > 0.005 ? baht(bal) : bal < -0.005 ? '+' + baht(-bal) : '฿0'}</div><div class="l">${bal < -0.005 ? 'เครดิตคงเหลือ' : 'ค้างจ่าย'}</div></div>
      ${s.billing === 'package' ? `<div class="stat"><div class="v ${hl.left <= 2 ? 'warn' : ''}">${nf.format(Math.round(hl.left * 100) / 100)}</div><div class="l">ชม.คงเหลือในแพ็กเกจ</div></div>`
        : `<div class="stat"><div class="v">${baht(rateOf(s, s.mode || 'onsite'))}</div><div class="l">ต่อชั่วโมง${s.rateOnline && s.rateOnsite && num(s.rateOnline) !== num(s.rateOnsite) ? ` (${s.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์'})` : ''}</div></div>`}
      <div class="stat"><div class="v">${month.length}</div><div class="l">ครั้งเดือนนี้ (${nf.format(month.reduce((a, l) => a + l.dur / 60, 0))} ชม.)</div></div>
    </div>
    <div class="seg seg3" id="stab" style="margin-top:14px">
      <button class="plain ${tab === 'lessons' ? 'on' : ''}" data-t="lessons">การเรียน</button>
      <button class="plain ${tab === 'money' ? 'on' : ''}" data-t="money">ค่าเรียน</button>
      <button class="plain ${tab === 'docs' ? 'on' : ''}" data-t="docs">เอกสาร/โน้ต</button>
    </div>
    ${body}
  `);
  $('#stab').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; stuTab[id] = b.dataset.t; refresh(); };
  const ol = $('#openLink'); if (ol) ol.onclick = () => openExternal(s.link);
  const om = $('#openMap'); if (om) om.onclick = () => openExternal(mapUrl(s.address));
  $('#addL').onclick = () => lessonSheet(null, { studentId: id });
  const al2 = $('#addL2'); if (al2) al2.onclick = () => lessonSheet(null, { studentId: id });
  $('#pay').onclick = () => paymentSheet(id);
  const ap = $('#addPkg'); if (ap) ap.onclick = () => packageSheet(id);
  const bl = $('#bill'); if (bl) bl.onclick = () => billSheet(id, ymOf(today));
  $$('[data-pkg]').forEach((el) => (el.onclick = () => packageSheet(id, S.packages.find((p) => p.id === el.dataset.pkg))));
  $$('[data-pay]').forEach((el) => (el.onclick = () => paymentSheet(id, S.payments.find((p) => p.id === el.dataset.pay))));
  const up = $('#upDoc'); if (up) up.onchange = (e) => addDocs(id, [...e.target.files]);
  $$('[data-doc]').forEach((el) => (el.onclick = () => docSheet(S.docs.find((d) => d.id === el.dataset.doc))));
  const en = $('#editNote'); if (en) en.onclick = () => noteSheet(s);
  bindLessons();
}

let moneyYM = null;
function viewMoney() {
  setTitle('ค่าเรียน');
  const ym = moneyYM || ymOf(todayISO());
  const m = monthEarned(ym);
  const owing = S.students.map((s) => ({ s, b: balanceOf(s.id) })).filter((x) => x.b > 0.005).sort((a, b) => b.b - a.b);
  const totalOwing = owing.reduce((a, x) => a + x.b, 0);
  const [y] = ym.split('-').map(Number);
  const months = [...Array(12)].map((_, i) => `${y}-${pad(i + 1)}`);
  const vals = months.map((k) => monthEarned(k).total);
  const max = Math.max(...vals, 1);
  const yearTotal = vals.reduce((a, b) => a + b, 0);
  // per-student for the month
  const perStu = S.students.map((s) => {
    const l = S.lessons.filter((x) => x.studentId === s.id && ymOf(x.date) === ym && x.status === 'done');
    const e = ledger(s.id, ym + '-01', ym + '-31');
    return { s, n: l.length, h: l.reduce((a, x) => a + x.dur / 60, 0), amt: e.charges + e.packages };
  }).filter((x) => x.n || x.amt).sort((a, b) => b.amt - a.amt);
  view(`
    <div class="month-nav"><button id="pm">‹</button><b>${monthLabel(ym)}</b><button id="nm">›</button></div>
    <div class="card hero" style="margin-top:10px">
      <div class="small muted">รายได้เดือนนี้ (ค่าเรียนที่สอนแล้ว + แพ็กเกจที่ขาย)</div>
      <div class="big num">${baht(m.total)}</div>
      <div class="stats" style="margin-top:10px">
        <div class="stat"><div class="v">${m.count}</div><div class="l">คลาสที่สอน</div></div>
        <div class="stat"><div class="v">${nf.format(Math.round(m.hours * 10) / 10)}</div><div class="l">ชั่วโมง</div></div>
        <div class="stat"><div class="v">${baht(m.paid)}</div><div class="l">รับเงินแล้ว</div></div>
      </div>
    </div>

    <div class="section-title">ค้างจ่ายตอนนี้ <span class="num danger">${baht(totalOwing)}</span></div>
    <div class="list">${owing.length ? owing.map((x) => `<div class="row" data-owe="${x.s.id}" style="--c:${x.s.color}"><div class="avatar">${esc(initial(x.s))}</div>
      <div class="grow"><div class="t1">${esc(stuFull(x.s))}</div><div class="t2">แตะเพื่อส่งใบสรุปยอด / บันทึกรับเงิน</div></div><b class="num danger">${baht(x.b)}</b></div>`).join('') : '<div class="empty">ไม่มียอดค้าง 🎉</div>'}</div>

    <div class="section-title">แยกตามนักเรียน (${TH_MONTHS[Number(ym.slice(5)) - 1]})</div>
    <div class="list">${perStu.length ? perStu.map((x) => `<a class="row" href="#/student/${x.s.id}" style="--c:${x.s.color}"><span class="dot"></span>
      <div class="grow"><div class="t1">${esc(stuFull(x.s))}</div><div class="t2">${x.n} ครั้ง · ${hrs(x.h)}</div></div><b class="num">${baht(x.amt)}</b></a>`).join('') : '<div class="empty">ยังไม่มีคลาสที่บันทึกในเดือนนี้</div>'}</div>

    <div class="section-title">รายได้ปี ${y + 543} <span class="num">${baht(yearTotal)}</span></div>
    <div class="card"><div class="chart">${months.map((k, i) => `<div class="${k === ym ? 'cur' : ''}" data-ym="${k}"><i style="height:${(vals[i] / max) * 100}%"></i>${TH_MONTHS[i]}</div>`).join('')}</div></div>
    <button class="btn ghost block" id="csv">⬇️ ส่งออกรายการปี ${y + 543} (CSV สำหรับยื่นภาษี)</button>
  `);
  $('#pm').onclick = () => { moneyYM = shiftYM(ym, -1); refresh(); };
  $('#nm').onclick = () => { moneyYM = shiftYM(ym, 1); refresh(); };
  $$('[data-ym]').forEach((el) => (el.onclick = () => { moneyYM = el.dataset.ym; refresh(); }));
  $$('[data-owe]').forEach((el) => (el.onclick = () => oweSheet(el.dataset.owe)));
  $('#csv').onclick = () => exportCSV(y);
}

function viewSettings() {
  setTitle('ตั้งค่า');
  const st = S.settings;
  view(`
    <div class="section-title">ข้อมูลครู</div>
    <div class="card">
      <label class="f" style="margin-top:0">ชื่อที่แสดงในใบสรุปยอด</label><input class="input" id="tn" value="${esc(st.teacher)}" placeholder="เช่น ครูแพม">
      <label class="f">พร้อมเพย์ (เบอร์มือถือ / เลขบัตรประชาชน)</label><input class="input" id="pp" inputmode="numeric" value="${esc(st.promptpay)}" placeholder="08xxxxxxxx">
      <p class="small muted" style="margin:6px 0 0">ใช้สร้าง QR ตามยอดในใบสรุป เงินโอนเข้าบัญชีครูโดยตรง</p>
    </div>
    <div class="section-title">กติกาคลาส</div>
    <div class="card">
      <div class="two"><div><label class="f" style="margin-top:0">ยกเลิกกะทันหันภายใน (ชม.)</label><input class="input" id="ch" inputmode="numeric" value="${st.cancelHours}"></div>
        <div><label class="f" style="margin-top:0">คิดค่าเรียน (%)</label><input class="input" id="cp" inputmode="numeric" value="${st.cancelPct}"></div></div>
      <div class="two"><div><label class="f">เผื่อเวลาเดินทาง (นาที)</label><input class="input" id="tm" inputmode="numeric" value="${st.travelMin}"></div>
        <div><label class="f">ความยาวคลาสปกติ (นาที)</label><input class="input" id="dd" inputmode="numeric" value="${st.defaultDur}"></div></div>
      ${isNative ? `<label class="f">แจ้งเตือนก่อนคลาส (นาที, 0 = ไม่เตือน)</label><input class="input" id="rm" inputmode="numeric" value="${st.remindMin}">` : ''}
      <button class="btn block" id="saveSet" style="margin-top:14px">บันทึกการตั้งค่า</button>
    </div>
    ${isNative ? `<div class="list"><div class="row" id="notif"><div class="grow"><div class="t1">🔔 เปิดการแจ้งเตือน</div><div class="t2">เตือนก่อนคลาส และเตือนให้บันทึกหลังคลาสจบ 15 นาที</div></div><span class="muted">›</span></div></div>` : ''}

    <div class="section-title">สำรองข้อมูล</div>
    <div class="list">
      <div class="row" id="exportBtn"><div class="grow"><div class="t1">⬆️ ส่งออกไฟล์สำรอง (.json)</div><div class="t2">รวมเอกสาร/รูป เก็บไว้ใน Drive หรือ LINE Keep</div></div></div>
      <label class="row" for="importFile"><div class="grow"><div class="t1">⬇️ นำเข้าไฟล์สำรอง</div><div class="t2">แทนที่ข้อมูลทั้งหมดในเครื่องนี้</div></div></label>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </div>
    <p class="small muted">ข้อมูลทั้งหมดอยู่ในเครื่องนี้เท่านั้น ถ้าลบแอพหรือเปลี่ยนเครื่องข้อมูลจะหาย ควรส่งออกไฟล์สำรองทุกสัปดาห์
    ${S.lastBackup ? `<br>สำรองล่าสุด: ${thDate(S.lastBackup)}` : ''}</p>

    <div class="section-title">ล้างข้อมูล</div>
    <button class="btn danger block" id="wipe">ลบข้อมูลทั้งหมดในเครื่องนี้</button>
    <p class="small muted" style="text-align:center;margin-top:20px">TutorNote v1.0 · ${isNative ? 'Android' : 'PWA'}</p>
  `);
  $('#saveSet').onclick = async () => {
    const pp = $('#pp').value.replace(/\D/g, '');
    if (pp && !promptpayPayload(pp, 1)) return toast('พร้อมเพย์ต้องเป็นเบอร์ 10 หลัก หรือเลขบัตร 13 หลัก');
    Object.assign(S.settings, {
      teacher: $('#tn').value.trim(), promptpay: pp,
      cancelHours: Math.max(0, num($('#ch').value)), cancelPct: Math.min(100, Math.max(0, num($('#cp').value))),
      travelMin: Math.max(0, num($('#tm').value)), defaultDur: Math.max(15, num($('#dd').value) || 60),
      remindMin: $('#rm') ? Math.max(0, num($('#rm').value)) : S.settings.remindMin,
    });
    await save(); toast('บันทึกแล้ว');
  };
  const nb = $('#notif'); if (nb) nb.onclick = async () => toast((await askNotifPermission()) ? 'เปิดแจ้งเตือนแล้ว' : 'ยังไม่ได้รับอนุญาตแจ้งเตือน');
  $('#exportBtn').onclick = exportBackup;
  $('#importFile').onchange = (e) => e.target.files[0] && importBackup(e.target.files[0]);
  $('#wipe').onclick = async () => {
    if (!confirm('ลบข้อมูลทั้งหมด? ย้อนกลับไม่ได้ ควรส่งออกไฟล์สำรองก่อน')) return;
    if (!confirm('ยืนยันอีกครั้ง: ลบทุกอย่างในเครื่องนี้')) return;
    await DB.clear('files'); S = freshState();
    await save(); toast('ลบข้อมูลแล้ว'); location.hash = '#/'; render();
  };
}

// ---------- form helpers ----------
function wireChips(root, onChange) {
  $$('[data-group]', root).forEach((g) => g.addEventListener('click', (e) => {
    const c = e.target.closest('.chip'); if (!c) return;
    $$('.chip', g).forEach((x) => x.classList.remove('on')); c.classList.add('on');
    onChange && onChange(g.dataset.group, c.dataset.v);
  }));
}
const chipVal = (root, group) => $(`[data-group="${group}"] .chip.on`, root)?.dataset.v;
const segVal = (root, id) => $(`#${id} button.on`, root)?.dataset.v;
function wireSeg(root, id, onChange) {
  const el = $('#' + id, root);
  el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); onChange && onChange(b.dataset.v); };
}

// ---------- student ----------
function studentSheet(s = null) {
  const isNew = !s;
  s = s ? { ...s } : { id: uid(), name: '', nickname: '', subject: '', level: '', parent: '', phone: '', line: '', mode: 'onsite', rateOnsite: '', rateOnline: '', address: '', link: '', billing: 'session', color: COLORS[S.students.length % COLORS.length], notes: '' };
  openSheet(`
    <h2>${isNew ? 'เพิ่มนักเรียน' : 'แก้ไขข้อมูลนักเรียน'}</h2>
    <div class="two"><div><label class="f">ชื่อเล่น</label><input class="input" id="sn" value="${esc(s.nickname)}" placeholder="น้องมิว"></div>
      <div><label class="f">ชื่อ-นามสกุล</label><input class="input" id="sf" value="${esc(s.name)}" placeholder="ไม่บังคับ"></div></div>
    <div class="two"><div><label class="f">วิชา</label><input class="input" id="ss" value="${esc(s.subject)}" placeholder="คณิต / อังกฤษ" list="subjList"></div>
      <div><label class="f">ระดับชั้น</label><input class="input" id="sl" value="${esc(s.level)}" placeholder="ม.3"></div></div>
    <datalist id="subjList">${[...new Set(S.students.map((x) => x.subject).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="two"><div><label class="f">ผู้ปกครอง</label><input class="input" id="sp" value="${esc(s.parent)}" placeholder="คุณแม่..."></div>
      <div><label class="f">เบอร์โทร</label><input class="input" id="sph" inputmode="tel" value="${esc(s.phone)}" placeholder="08x"></div></div>
    <label class="f">เรียนแบบไหนเป็นหลัก</label>
    <div class="seg" id="smode"><button type="button" class="plain ${s.mode !== 'online' ? 'on' : ''}" data-v="onsite">📍 ออนไซต์</button><button type="button" class="plain ${s.mode === 'online' ? 'on' : ''}" data-v="online">💻 ออนไลน์</button></div>
    <div class="two"><div><label class="f">ราคา/ชม. ออนไซต์</label><input class="input num" id="ro" inputmode="decimal" value="${s.rateOnsite || ''}" placeholder="0"></div>
      <div><label class="f">ราคา/ชม. ออนไลน์</label><input class="input num" id="rl" inputmode="decimal" value="${s.rateOnline || ''}" placeholder="เท่ากัน"></div></div>
    <label class="f">สถานที่เรียน (ออนไซต์)</label><input class="input" id="sa" value="${esc(s.address)}" placeholder="บ้านนักเรียน / ร้านกาแฟ / ลิงก์ Google Maps">
    <label class="f">ลิงก์ห้องเรียนออนไลน์</label><input class="input" id="sk" inputmode="url" value="${esc(s.link)}" placeholder="https://zoom.us/j/... หรือ meet.google.com/...">
    <label class="f">การเก็บเงิน</label>
    <div class="seg" id="sbill"><button type="button" class="plain ${s.billing !== 'package' ? 'on' : ''}" data-v="session">จ่ายรายครั้ง/รายเดือน</button><button type="button" class="plain ${s.billing === 'package' ? 'on' : ''}" data-v="package">ซื้อแพ็กเกจชั่วโมง</button></div>
    <p class="small muted" id="billHint" style="margin:6px 0 0"></p>
    <label class="f">สี</label><div class="swatches">${COLORS.map((c) => `<button type="button" class="swatch ${c === s.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
    ${!isNew ? `<label class="check"><input type="checkbox" id="arch" ${s.archived ? 'checked' : ''}> หยุดเรียนแล้ว (ซ่อนจากรายชื่อ ข้อมูลยังอยู่)</label>` : ''}
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delS">ลบ</button>' : ''}<button class="btn" id="saveS">บันทึก</button></div>
  `, (root) => {
    let color = s.color;
    const hint = () => ($('#billHint', root).textContent = segVal(root, 'sbill') === 'package'
      ? 'ผู้ปกครองจ่ายล่วงหน้าเป็นก้อน (เช่น 10 ชม.) แอพจะหักชั่วโมงทุกครั้งที่กด "สอนแล้ว"'
      : 'แอพคิดค่าเรียนตามชั่วโมงที่สอนจริง แล้วสรุปยอดค้างให้ส่งทวงได้');
    wireSeg(root, 'smode'); wireSeg(root, 'sbill', hint); hint();
    $('.swatches', root).onclick = (e) => { const w = e.target.closest('.swatch'); if (!w) return; color = w.dataset.c; $$('.swatch', root).forEach((x) => x.classList.toggle('on', x === w)); };
    if (isNew) setTimeout(() => $('#sn', root).focus(), 250);
    $('#saveS', root).onclick = async () => {
      const nickname = $('#sn', root).value.trim(), name = $('#sf', root).value.trim();
      if (!nickname && !name) return toast('ใส่ชื่อนักเรียน');
      let link = $('#sk', root).value.trim();
      if (link && !isLink(link) && /\./.test(link)) link = 'https://' + link;
      Object.assign(s, {
        nickname: name ? nickname : '', name: name || nickname, subject: $('#ss', root).value.trim(), level: $('#sl', root).value.trim(),
        parent: $('#sp', root).value.trim(), phone: $('#sph', root).value.trim(), mode: segVal(root, 'smode'),
        rateOnsite: num($('#ro', root).value), rateOnline: num($('#rl', root).value) || num($('#ro', root).value),
        address: $('#sa', root).value.trim(), link, billing: segVal(root, 'sbill'), color, archived: !!$('#arch', root)?.checked,
      });
      if (!s.rateOnsite && s.rateOnline) s.rateOnsite = s.rateOnline;
      if (isNew) S.students.push(s); else S.students[S.students.findIndex((x) => x.id === s.id)] = s;
      await save(); closeSheet();
      if (isNew) { setTimeout(() => (location.hash = '#/student/' + s.id), 60); toast('เพิ่มนักเรียนแล้ว ลงคลาสได้เลย'); } else { refresh(); toast('บันทึกแล้ว'); }
    };
    const d = $('#delS', root);
    if (d) d.onclick = async () => {
      const n = S.lessons.filter((l) => l.studentId === s.id).length;
      if (!confirm(n ? `ลบ "${stuFull(s)}" พร้อมคลาส ${n} รายการ และประวัติเงินทั้งหมด? (ถ้าแค่หยุดเรียน แนะนำติ๊ก "หยุดเรียนแล้ว" แทน)` : `ลบ "${stuFull(s)}"?`)) return;
      for (const doc of S.docs.filter((x) => x.studentId === s.id)) await DB.del('files', doc.id);
      S.lessons = S.lessons.filter((l) => l.studentId !== s.id); S.packages = S.packages.filter((p) => p.studentId !== s.id);
      S.payments = S.payments.filter((p) => p.studentId !== s.id); S.docs = S.docs.filter((x) => x.studentId !== s.id);
      S.students = S.students.filter((x) => x.id !== s.id);
      await save(); closeSheet(); setTimeout(() => (location.hash = '#/students'), 60);
    };
  });
}
function noteSheet(s) {
  openSheet(`<h2>โน้ต: ${esc(stuName(s.id))}</h2>
    <textarea class="input" id="nt" rows="10" placeholder="จุดอ่อน เป้าหมาย วันสอบ สิ่งที่ผู้ปกครองขอ">${esc(s.notes || '')}</textarea>
    <div class="btn-row"><button class="btn" id="saveN">บันทึก</button></div>`, (root) => {
    $('#saveN', root).onclick = async () => { s.notes = $('#nt', root).value.trim(); await save(); closeSheet(); refresh(); toast('บันทึกแล้ว'); };
  });
}

// ---------- lessons ----------
function lessonSheet(l = null, preset = {}) {
  const isNew = !l;
  const studs = activeStudents();
  if (!studs.length) return studentSheet();
  const first = stuById(preset.studentId) || studs[0];
  l = l ? { ...l } : { id: uid(), studentId: first.id, date: preset.date || todayISO(), start: '16:00', dur: S.settings.defaultDur, mode: first.mode || 'onsite', place: '', plan: '', status: 'scheduled' };
  // Default start time: same as this student's most recent lesson.
  if (isNew) { const prev = S.lessons.filter((x) => x.studentId === l.studentId).sort(byStart).at(-1); if (prev) { l.start = prev.start; l.dur = prev.dur; } }
  const durs = [45, 60, 90, 120];
  const stuOpts = (sel) => (studs.some((x) => x.id === sel) ? studs : [stuById(sel), ...studs].filter(Boolean))
    .map((x) => `<button type="button" class="chip ${x.id === sel ? 'on' : ''}" data-v="${x.id}"><span class="dot" style="--c:${x.color}"></span>${esc(stuName(x.id))}</button>`).join('');
  openSheet(`
    <h2>${isNew ? 'ลงคลาส' : 'แก้ไข / เลื่อนคลาส'}</h2>
    <label class="f" style="margin-top:0">นักเรียน</label><div class="chips" data-group="stu">${stuOpts(l.studentId)}</div>
    <div class="two"><div><label class="f">วันที่</label><input type="date" class="input" id="ld" value="${l.date}"></div>
      <div><label class="f">เวลาเริ่ม</label><input type="time" class="input" id="lt" value="${l.start}" step="300"></div></div>
    <label class="f">ความยาว</label>
    <div class="chips" data-group="dur">${durs.map((d) => `<button type="button" class="chip ${d === l.dur ? 'on' : ''}" data-v="${d}">${d >= 60 ? (d / 60) + ' ชม.' : d + ' นาที'}</button>`).join('')}
      <button type="button" class="chip ${durs.includes(l.dur) ? '' : 'on'}" data-v="x">อื่นๆ</button></div>
    <input class="input" id="ldx" inputmode="numeric" placeholder="นาที" value="${durs.includes(l.dur) ? '' : l.dur}" style="margin-top:8px" ${durs.includes(l.dur) ? 'hidden' : ''}>
    <label class="f">รูปแบบ</label>
    <div class="seg" id="lmode"><button type="button" class="plain ${l.mode !== 'online' ? 'on' : ''}" data-v="onsite">📍 ออนไซต์</button><button type="button" class="plain ${l.mode === 'online' ? 'on' : ''}" data-v="online">💻 ออนไลน์</button></div>
    <label class="f" id="placeLbl">สถานที่</label><input class="input" id="lp" value="${esc(l.place)}">
    ${isNew ? `<label class="f">ทำซ้ำทุกสัปดาห์</label><div class="chips" data-group="rep">${[[1, 'ครั้งเดียว'], [4, '4 สัปดาห์'], [8, '8 สัปดาห์'], [12, '12 สัปดาห์']].map(([v, t]) => `<button type="button" class="chip ${v === 1 ? 'on' : ''}" data-v="${v}">${t}</button>`).join('')}</div>` : ''}
    <label class="f">แผนการสอน (ไม่บังคับ)</label><input class="input" id="lpl" value="${esc(l.plan || '')}" placeholder="เช่น ทบทวนบทที่ 3 ก่อนสอบ">
    <div id="warn"></div>
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delL">ลบ</button>' : ''}<button class="btn" id="saveL">บันทึก</button></div>
  `, (root) => {
    const updPlace = () => {
      const st = stuById(chipVal(root, 'stu')); const mode = segVal(root, 'lmode');
      $('#placeLbl', root).textContent = mode === 'online' ? 'ลิงก์ห้องเรียน' : 'สถานที่';
      $('#lp', root).placeholder = (mode === 'online' ? st?.link : st?.address) || (mode === 'online' ? 'ใช้ลิงก์ประจำของนักเรียน' : 'ใช้สถานที่ประจำของนักเรียน');
    };
    wireChips(root, (g, v) => {
      if (g === 'dur') $('#ldx', root).hidden = v !== 'x';
      if (g === 'stu') {
        const st = stuById(v); const btn = $(`#lmode [data-v="${st.mode || 'onsite'}"]`, root);
        $$('#lmode button', root).forEach((x) => x.classList.toggle('on', x === btn));
        const prev = S.lessons.filter((x) => x.studentId === v).sort(byStart).at(-1);
        if (isNew && prev) $('#lt', root).value = prev.start;
        updPlace();
      }
    });
    wireSeg(root, 'lmode', updPlace); updPlace();
    const collect = () => {
      const dv = chipVal(root, 'dur');
      const dur = dv === 'x' ? Math.round(num($('#ldx', root).value)) : Number(dv);
      return { ...l, studentId: chipVal(root, 'stu'), date: $('#ld', root).value || todayISO(), start: $('#lt', root).value || '16:00', dur, mode: segVal(root, 'lmode'), place: $('#lp', root).value.trim(), plan: $('#lpl', root).value.trim() };
    };
    let warned = '';
    $('#saveL', root).onclick = async () => {
      const n = collect();
      if (!n.dur || n.dur < 5) return toast('ใส่ความยาวคลาส');
      const rep = isNew ? Number(chipVal(root, 'rep') || 1) : 1;
      const list = [];
      const series = rep > 1 ? uid() : (l.seriesId || null);
      for (let i = 0; i < rep; i++) list.push({ ...n, id: i ? uid() : n.id, date: addDays(n.date, i * 7), seriesId: series });
      const issues = list.flatMap((x) => conflictsFor(x).map((t) => (rep > 1 ? thDay(x.date) + ': ' : '') + t));
      const key = issues.join('|');
      if (issues.length && warned !== key) {
        warned = key;
        $('#warn', root).innerHTML = `<div class="warnbox">⚠️ ${issues.slice(0, 4).map(esc).join('<br>⚠️ ')}${issues.length > 4 ? `<br>และอีก ${issues.length - 4} รายการ` : ''}<br><b>กดบันทึกอีกครั้งเพื่อยืนยัน</b></div>`;
        $('#warn', root).scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (isNew) S.lessons.push(...list);
      else {
        const i = S.lessons.findIndex((x) => x.id === n.id);
        if (n.status !== 'scheduled') { const keepPct = n.chargePct ?? 100; settle(n, keepPct); }
        S.lessons[i] = n;
      }
      await save(); closeSheet(); refresh();
      toast(rep > 1 ? `ลงคลาส ${rep} สัปดาห์แล้ว` : 'บันทึกแล้ว');
      if (isNew && S.lessons.length === 1) askNotifPermission();
    };
    const del = $('#delL', root);
    if (del) del.onclick = () => deleteLesson(l);
  });
}
async function deleteLesson(l) {
  const later = l.seriesId ? S.lessons.filter((x) => x.seriesId === l.seriesId && x.date > l.date && x.status === 'scheduled') : [];
  if (later.length) {
    const all = confirm(`คลาสนี้อยู่ในชุดที่ทำซ้ำ\nกด OK = ลบคลาสนี้และอีก ${later.length} คลาสถัดไป\nกด Cancel = เลือกลบเฉพาะคลาสนี้`);
    if (all) { const ids = new Set([l.id, ...later.map((x) => x.id)]); S.lessons = S.lessons.filter((x) => !ids.has(x.id)); }
    else { if (!confirm('ลบเฉพาะคลาสนี้?')) return; S.lessons = S.lessons.filter((x) => x.id !== l.id); }
  } else {
    if (!confirm('ลบคลาสนี้? (ถ้านักเรียนขอยกเลิก แนะนำให้กด "ยกเลิก" แทน เพื่อเก็บประวัติ)')) return;
    S.lessons = S.lessons.filter((x) => x.id !== l.id);
  }
  await save(); closeSheet(); refresh(); toast('ลบแล้ว');
}

function lessonActionSheet(l) {
  if (!l) return;
  const s = stuById(l.studentId) || {};
  const where = placeOf(l);
  const end = fromMin(toMin(l.start) + l.dur);
  const head = `<div class="prof" style="--c:${s.color}"><div class="avatar">${esc(initial(s))}</div><div class="grow">
      <h2 style="margin:0">${esc(stuName(l.studentId))} <span class="tag ${l.mode}">${l.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์'}</span></h2>
      <div class="small muted">${TH_DAYS_FULL[parseISO(l.date).getDay()]} ${thDate(l.date)} · ${l.start}–${end} (${hrs(l.dur / 60)})</div></div></div>
    ${where ? `<div class="btn-row"><button class="btn ghost" id="go">${l.mode === 'online' || isLink(where) ? '💻 เปิดลิงก์เรียน' : '📍 นำทาง'}</button></div>` : ''}
    ${l.plan ? `<p class="small" style="margin-bottom:0">📋 แผน: ${esc(l.plan)}</p>` : ''}`;

  if (l.status === 'scheduled') {
    const prevHw = S.lessons.filter((x) => x.studentId === l.studentId && x.homework && byStart(x, l) < 0).sort(byStart).at(-1);
    openSheet(`${head}
      ${prevHw ? `<div class="card" style="margin:12px 0 0;padding:10px 12px"><div class="small muted">การบ้านครั้งก่อน (${thDay(prevHw.date)})</div>
        <div>${esc(prevHw.homework)}</div><label class="check" style="margin-top:6px"><input type="checkbox" id="hwd" ${prevHw.hwDone ? 'checked' : ''}> นักเรียนส่งการบ้านแล้ว</label></div>` : ''}
      <label class="f">สอนเรื่องอะไร</label><input class="input" id="tp" value="${esc(l.topic || l.plan || '')}" placeholder="เช่น สมการกำลังสอง ข้อ 1–20">
      <label class="f">การบ้าน</label><input class="input" id="hw" value="${esc(l.homework || '')}" placeholder="เช่น แบบฝึกหัด 3.2 ข้อคี่">
      <label class="f">บันทึกถึงตัวเอง / ผู้ปกครอง</label><input class="input" id="nt" value="${esc(l.note || '')}" placeholder="เช่น ยังสับสนเรื่องเครื่องหมาย">
      <div class="two"><div><label class="f">สอนจริง (นาที)</label><input class="input" id="ad" inputmode="numeric" value="${l.dur}"></div><div></div></div>
      <button class="btn block" id="done" style="margin-top:14px">✓ สอนแล้ว</button>
      <div class="btn-row"><button class="btn ghost" id="cancel">ยกเลิกคลาส</button><button class="btn ghost" id="edit">แก้ไข / เลื่อน</button></div>
    `, (root) => {
      const g = $('#go', root); if (g) g.onclick = () => openExternal(l.mode === 'online' || isLink(where) ? (isLink(where) ? where : 'https://' + where) : mapUrl(where));
      const hwd = $('#hwd', root); if (hwd) hwd.onchange = async () => { prevHw.hwDone = hwd.checked; await save(); };
      $('#done', root).onclick = async () => {
        const dur = Math.round(num($('#ad', root).value)) || l.dur;
        Object.assign(l, { status: 'done', dur, topic: $('#tp', root).value.trim(), homework: $('#hw', root).value.trim(), note: $('#nt', root).value.trim(), doneAt: Date.now() });
        settle(l, 100);
        await save(); closeSheet(); refresh();
        const hl = s.billing === 'package' ? hoursLeft(s.id).left : null;
        toast(hl !== null ? `บันทึกแล้ว · แพ็กเกจเหลือ ${hrs(hl)}` : `บันทึกแล้ว · ${baht(l.charge)}`);
      };
      $('#cancel', root).onclick = () => swapSheet(() => cancelSheet(l));
      $('#edit', root).onclick = () => swapSheet(() => lessonSheet(l));
    });
    return;
  }
  const isDone = l.status === 'done';
  openSheet(`${head}
    <div class="card" style="margin:12px 0 0;padding:10px 12px">
      <div class="kv"><span>${isDone ? '✓ สอนแล้ว' : `ยกเลิก${l.cancelReason ? ' · ' + esc(l.cancelReason) : ''}`}</span>
      <b class="num">${l.bill === 'package' ? `หัก ${hrs(l.hoursUsed)}` : baht(l.charge || 0)}${!isDone ? ` (${l.chargePct || 0}%)` : ''}</b></div>
    </div>
    ${isDone ? `<label class="f">สอนเรื่องอะไร</label><input class="input" id="tp" value="${esc(l.topic || '')}">
      <label class="f">การบ้าน</label><input class="input" id="hw" value="${esc(l.homework || '')}">
      <label class="check"><input type="checkbox" id="hwd" ${l.hwDone ? 'checked' : ''}> นักเรียนส่งการบ้านนี้แล้ว</label>
      <label class="f">บันทึก</label><input class="input" id="nt" value="${esc(l.note || '')}">
      <button class="btn block" id="saveRec" style="margin-top:14px">บันทึก</button>
      <button class="btn ghost block" id="shareRec" style="margin-top:8px">📤 ส่งสรุปคลาสให้ผู้ปกครอง</button>` : ''}
    <div class="btn-row"><button class="btn ghost" id="undo">↩︎ กลับเป็น "ยังไม่สอน"</button><button class="btn ghost" id="edit">แก้ไขเวลา</button></div>
  `, (root) => {
    const g = $('#go', root); if (g) g.onclick = () => openExternal(l.mode === 'online' || isLink(where) ? (isLink(where) ? where : 'https://' + where) : mapUrl(where));
    const sr = $('#saveRec', root);
    if (sr) sr.onclick = async () => {
      Object.assign(l, { topic: $('#tp', root).value.trim(), homework: $('#hw', root).value.trim(), hwDone: $('#hwd', root).checked, note: $('#nt', root).value.trim() });
      await save(); closeSheet(); refresh(); toast('บันทึกแล้ว');
    };
    const sh = $('#shareRec', root);
    if (sh) sh.onclick = () => {
      const lines = [`สรุปการเรียน ${stuName(l.studentId)} วัน${TH_DAYS_FULL[parseISO(l.date).getDay()]}ที่ ${thDate(l.date)} (${hrs(l.dur / 60)})`];
      const tp = $('#tp', root).value.trim(), hw = $('#hw', root).value.trim(), nt = $('#nt', root).value.trim();
      if (tp) lines.push(`📖 เรียน: ${tp}`); if (hw) lines.push(`✏️ การบ้าน: ${hw}`); if (nt) lines.push(`📝 ${nt}`);
      if (s.billing === 'package') lines.push(`⏱️ ชั่วโมงคงเหลือ: ${hrs(hoursLeft(s.id).left)}`);
      const next = S.lessons.filter((x) => x.studentId === l.studentId && x.status === 'scheduled' && byStart(x, l) > 0).sort(byStart)[0];
      if (next) lines.push(`📅 คลาสถัดไป: ${TH_DAYS_FULL[parseISO(next.date).getDay()]} ${thDate(next.date)} ${next.start} น.`);
      if (S.settings.teacher) lines.push(`— ครู${S.settings.teacher}`);
      shareText(lines.join('\n'));
    };
    $('#undo', root).onclick = async () => {
      l.status = 'scheduled'; unsettle(l); delete l.cancelReason;
      await save(); closeSheet(); refresh(); toast('กลับเป็นยังไม่สอนแล้ว');
    };
    $('#edit', root).onclick = () => swapSheet(() => lessonSheet(l));
  });
}

function cancelSheet(l) {
  const hoursBefore = (lessonStart(l) - new Date()) / 3600000;
  const late = hoursBefore < S.settings.cancelHours;
  const def = late ? S.settings.cancelPct : 0;
  const s = stuById(l.studentId) || {};
  const opts = [...new Set([0, S.settings.cancelPct, 100])];
  openSheet(`
    <h2>ยกเลิกคลาส ${esc(stuName(l.studentId))}</h2>
    <p class="muted" style="margin-top:-6px">${thDay(l.date)} ${l.start} · ${hoursBefore > 0 ? `อีก ${hoursBefore >= 24 ? Math.floor(hoursBefore / 24) + ' วัน' : Math.max(0, Math.round(hoursBefore)) + ' ชม.'}` : 'เลยเวลาเรียนแล้ว'}</p>
    ${late && S.settings.cancelPct ? `<div class="warnbox">ยกเลิกน้อยกว่า ${S.settings.cancelHours} ชม. ตามกติกาคิด ${S.settings.cancelPct}%</div>` : ''}
    <label class="f">ใครยกเลิก</label>
    <div class="chips" data-group="who">${['นักเรียนยกเลิก', 'นักเรียนไม่มา', 'ครูยกเลิก', 'วันหยุด'].map((w, i) => `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-v="${w}">${w}</button>`).join('')}</div>
    <label class="f">คิดค่าเรียน</label>
    <div class="chips" data-group="pct">${opts.map((p) => `<button type="button" class="chip ${p === def ? 'on' : ''}" data-v="${p}">${p === 0 ? 'ไม่คิด' : p + '%'}</button>`).join('')}</div>
    <p class="small muted" id="amtHint"></p>
    <label class="check"><input type="checkbox" id="mk"> ลงคลาสชดเชยต่อเลย</label>
    <div class="btn-row"><button class="btn" id="ok">ยืนยันยกเลิก</button></div>
  `, (root) => {
    const hint = () => {
      const p = Number(chipVal(root, 'pct'));
      $('#amtHint', root).textContent = p ? (s.billing === 'package' ? `หักชั่วโมงแพ็กเกจ ${hrs(l.dur / 60 * p / 100)}` : `คิดค่าเรียน ${baht(rateOf(s, l.mode) * l.dur / 60 * p / 100)}`) : 'ไม่คิดเงินและไม่หักชั่วโมง';
    };
    wireChips(root, (g, v) => {
      if (g === 'who' && (v === 'ครูยกเลิก' || v === 'วันหยุด')) { $$('[data-group="pct"] .chip', root).forEach((c) => c.classList.toggle('on', c.dataset.v === '0')); }
      if (g === 'who' && v === 'นักเรียนไม่มา') { $$('[data-group="pct"] .chip', root).forEach((c) => c.classList.toggle('on', c.dataset.v === String(late ? Math.max(def, S.settings.cancelPct) : 0))); }
      hint();
    });
    hint();
    $('#ok', root).onclick = async () => {
      const pct = Number(chipVal(root, 'pct'));
      l.status = 'cancel'; l.cancelReason = chipVal(root, 'who');
      if (pct) settle(l, pct); else { unsettle(l); l.chargePct = 0; }
      await save();
      const mk = $('#mk', root).checked;
      if (mk) swapSheet(() => lessonSheet(null, { studentId: l.studentId, date: addDays(l.date, 1) }));
      else { closeSheet(); refresh(); toast('ยกเลิกคลาสแล้ว'); }
      if (mk) setTimeout(refresh, 100);
    };
  });
}

// ---------- money ----------
function paymentSheet(sid, p = null) {
  const isNew = !p;
  const bal = balanceOf(sid);
  p = p ? { ...p } : { id: uid(), studentId: sid, date: todayISO(), amount: bal > 0 ? Math.round(bal * 100) / 100 : '', note: '' };
  openSheet(`
    <h2>${isNew ? 'รับเงิน' : 'แก้ไขการรับเงิน'}: ${esc(stuName(sid))}</h2>
    ${isNew ? `<p class="muted" style="margin-top:-6px">ยอดค้างตอนนี้ ${baht(Math.max(0, bal))}</p>` : ''}
    <label class="f">จำนวนเงิน (บาท)</label><input class="input amount-input num" id="pa" inputmode="decimal" value="${p.amount}" placeholder="0">
    <div class="two"><div><label class="f">วันที่ได้รับ</label><input type="date" class="input" id="pd" value="${p.date}"></div>
      <div><label class="f">ช่องทาง</label><input class="input" id="pn" value="${esc(p.note)}" placeholder="โอน / เงินสด" list="payWays"></div></div>
    <datalist id="payWays"><option value="โอนพร้อมเพย์"><option value="เงินสด"><option value="โอนธนาคาร"></datalist>
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delP">ลบ</button>' : ''}<button class="btn" id="saveP">บันทึก</button></div>
  `, (root) => {
    if (isNew) setTimeout(() => $('#pa', root).select(), 250);
    $('#saveP', root).onclick = async () => {
      const amount = num($('#pa', root).value); if (amount <= 0) return toast('ใส่จำนวนเงิน');
      Object.assign(p, { amount, date: $('#pd', root).value || todayISO(), note: $('#pn', root).value.trim() });
      if (isNew) S.payments.push(p); else S.payments[S.payments.findIndex((x) => x.id === p.id)] = p;
      await save(); closeSheet(); refresh();
      const nb = balanceOf(sid);
      toast(nb > 0.005 ? `บันทึกแล้ว · ยังค้าง ${baht(nb)}` : 'บันทึกแล้ว · ชำระครบ ✓');
    };
    const d = $('#delP', root);
    if (d) d.onclick = async () => { if (!confirm('ลบรายการรับเงินนี้?')) return; S.payments = S.payments.filter((x) => x.id !== p.id); await save(); closeSheet(); refresh(); };
  });
}

function packageSheet(sid, p = null) {
  const isNew = !p;
  const s = stuById(sid);
  p = p ? { ...p } : { id: uid(), studentId: sid, date: todayISO(), hours: 10, price: Math.round(rateOf(s, s.mode) * 10) || '', note: '' };
  openSheet(`
    <h2>${isNew ? 'ซื้อแพ็กเกจชั่วโมง' : 'แก้ไขแพ็กเกจ'}: ${esc(stuName(sid))}</h2>
    <div class="chips" style="margin-bottom:4px">${[4, 8, 10, 12, 20].map((h) => `<button type="button" class="chip" data-h="${h}">${h} ชม.</button>`).join('')}</div>
    <div class="two"><div><label class="f">จำนวนชั่วโมง</label><input class="input num" id="kh" inputmode="decimal" value="${p.hours}"></div>
      <div><label class="f">ราคาแพ็กเกจ (บาท)</label><input class="input num" id="kp" inputmode="decimal" value="${p.price}"></div></div>
    <div class="two"><div><label class="f">วันที่ซื้อ</label><input type="date" class="input" id="kd" value="${p.date}"></div>
      <div><label class="f">หมายเหตุ</label><input class="input" id="kn" value="${esc(p.note)}" placeholder="เช่น คอร์สปิดเทอม"></div></div>
    ${isNew ? '<label class="check"><input type="checkbox" id="kpaid" checked> ผู้ปกครองจ่ายเงินแล้ว (บันทึกรับเงินพร้อมกัน)</label>' : ''}
    ${s.billing !== 'package' ? '<p class="small warn">นักเรียนคนนี้ตั้งเป็น "จ่ายรายครั้ง" แอพจะเปลี่ยนเป็น "แพ็กเกจชั่วโมง" ให้ เพื่อหักชั่วโมงอัตโนมัติ</p>' : ''}
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delK">ลบ</button>' : ''}<button class="btn" id="saveK">บันทึก</button></div>
  `, (root) => {
    const rate = rateOf(s, s.mode);
    $$('[data-h]', root).forEach((c) => (c.onclick = () => { $('#kh', root).value = c.dataset.h; if (rate) $('#kp', root).value = Math.round(rate * Number(c.dataset.h)); }));
    $('#saveK', root).onclick = async () => {
      const hours = num($('#kh', root).value), price = num($('#kp', root).value);
      if (hours <= 0) return toast('ใส่จำนวนชั่วโมง');
      Object.assign(p, { hours, price, date: $('#kd', root).value || todayISO(), note: $('#kn', root).value.trim() });
      if (isNew) {
        S.packages.push(p);
        if ($('#kpaid', root).checked && price > 0) S.payments.push({ id: uid(), studentId: sid, date: p.date, amount: price, note: 'ค่าแพ็กเกจ', pkgId: p.id });
        if (s.billing !== 'package') s.billing = 'package';
      } else S.packages[S.packages.findIndex((x) => x.id === p.id)] = p;
      await save(); closeSheet(); refresh(); toast(`บันทึกแล้ว · คงเหลือ ${hrs(hoursLeft(sid).left)}`);
    };
    const d = $('#delK', root);
    if (d) d.onclick = async () => {
      if (!confirm('ลบแพ็กเกจนี้? (การรับเงินที่บันทึกพร้อมกันจะถูกลบด้วย)')) return;
      S.packages = S.packages.filter((x) => x.id !== p.id); S.payments = S.payments.filter((x) => x.pkgId !== p.id);
      await save(); closeSheet(); refresh();
    };
  });
}

function oweSheet(sid) {
  const s = stuById(sid);
  openSheet(`<h2>${esc(stuFull(s))}</h2><p class="muted" style="margin-top:-6px">ค้างจ่าย ${baht(balanceOf(sid))}</p>
    <button class="btn block" id="b1">🧾 ส่งใบสรุปยอดพร้อม QR</button>
    <button class="btn ghost block" id="b2" style="margin-top:8px">💵 บันทึกรับเงิน</button>
    <a class="btn ghost block" href="#/student/${sid}" style="margin-top:8px" id="b3">ดูข้อมูลนักเรียน</a>`, (root) => {
    $('#b1', root).onclick = () => swapSheet(() => billSheet(sid, ymOf(todayISO())));
    $('#b2', root).onclick = () => swapSheet(() => paymentSheet(sid));
    $('#b3', root).onclick = (e) => { e.preventDefault(); swapSheet(() => (location.hash = '#/student/' + sid)); };
  });
}

// Statement for one student and month.
function billData(sid, ym) {
  const from = ym + '-01', to = ym + '-31';
  const prev = ledger(sid, '0000-00-00', addDays(from, -1)).balance;
  const items = [
    ...S.lessons.filter((l) => l.studentId === sid && ymOf(l.date) === ym && (l.charge || l.hoursUsed || l.status === 'done'))
      .sort(byStart).map((l) => ({ date: l.date, t: `${l.status === 'cancel' ? `ยกเลิก (${l.chargePct}%)` : (l.mode === 'online' ? 'ออนไลน์' : 'ออนไซต์')} ${l.start} น. · ${hrs(l.dur / 60)}`, amt: l.charge || 0, pkgH: l.hoursUsed || 0 })),
    ...S.packages.filter((p) => p.studentId === sid && ymOf(p.date) === ym).map((p) => ({ date: p.date, t: `แพ็กเกจ ${hrs(num(p.hours))}`, amt: num(p.price) })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const paid = S.payments.filter((p) => p.studentId === sid && ymOf(p.date) === ym).reduce((a, p) => a + num(p.amount), 0);
  const charges = items.reduce((a, x) => a + x.amt, 0);
  const due = Math.round((prev + charges - paid) * 100) / 100;
  return { prev, items, paid, charges, due, to };
}
function drawBill(sid, ym) {
  const s = stuById(sid), d = billData(sid, ym), st = S.settings;
  const payload = d.due > 0 && st.promptpay ? promptpayPayload(st.promptpay, d.due) : null;
  const W = 720, rowH = 40, lines = Math.max(d.items.length, 1);
  const H = 300 + lines * rowH + 190 + (payload ? 420 : 40);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const font = (w, sz) => `${w} ${sz}px "Noto Sans Thai", "Sarabun", system-ui, sans-serif`;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = s.color || '#4f46e5'; g.fillRect(0, 0, W, 130);
  g.fillStyle = '#fff'; g.font = font(800, 38); g.fillText('ใบสรุปค่าเรียน', 40, 62);
  g.font = font(500, 24); g.fillText(`${monthLabel(ym)}${st.teacher ? ' · ครู' + st.teacher : ''}`, 40, 104);
  g.fillStyle = '#1b1c2b'; g.font = font(700, 28); g.fillText(stuFull(s), 40, 180);
  g.fillStyle = '#6b6f82'; g.font = font(400, 20); g.fillText([s.subject, s.level].filter(Boolean).join(' · ') || ' ', 40, 212);
  let y = 260;
  g.strokeStyle = '#e4e5ef'; g.lineWidth = 2;
  const row = (left, right, opt = {}) => {
    g.fillStyle = opt.color || '#1b1c2b'; g.font = font(opt.bold ? 700 : 400, opt.size || 22);
    g.textAlign = 'left'; g.fillText(left, 40, y);
    g.textAlign = 'right'; g.fillText(right, W - 40, y); g.textAlign = 'left';
    y += opt.h || rowH;
  };
  if (Math.abs(d.prev) > 0.005) row(d.prev > 0 ? 'ยอดค้างยกมา' : 'เครดิตยกมา', baht(d.prev), { color: '#6b6f82' });
  if (!d.items.length) row('ไม่มีรายการในเดือนนี้', '', { color: '#6b6f82' });
  for (const it of d.items) row(`${thDate(it.date)}  ${it.t}`, it.amt ? baht(it.amt) : (it.pkgH ? `หัก ${hrs(it.pkgH)}` : '—'));
  if (d.paid) row('ชำระแล้วในเดือนนี้', '−' + baht(d.paid), { color: '#15803d' });
  y += 6; g.beginPath(); g.moveTo(40, y - 30); g.lineTo(W - 40, y - 30); g.stroke();
  row(d.due > 0 ? 'ยอดที่ต้องชำระ' : d.due < 0 ? 'เครดิตคงเหลือ' : 'ชำระครบแล้ว', baht(Math.abs(d.due)), { bold: true, size: 30, h: 50, color: d.due > 0 ? '#b91c1c' : '#15803d' });
  if (s.billing === 'package') row('ชั่วโมงคงเหลือในแพ็กเกจ', hrs(hoursLeft(sid).left), { color: '#4f46e5', bold: true });
  if (payload) {
    const q = qrMatrix(payload); const n = q.getModuleCount(); const size = 300; const cell = Math.floor(size / (n + 8)); const qs = cell * (n + 8);
    const x0 = (W - qs) / 2, y0 = y + 10;
    g.fillStyle = '#fff'; g.fillRect(x0, y0, qs, qs); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect(x0 + (k + 4) * cell, y0 + (r + 4) * cell, cell, cell);
    g.fillStyle = '#1b1c2b'; g.font = font(700, 22); g.textAlign = 'center';
    g.fillText(`สแกนจ่ายพร้อมเพย์ ${baht(d.due)}`, W / 2, y0 + qs + 34);
    g.fillStyle = '#6b6f82'; g.font = font(400, 18); g.fillText(`พร้อมเพย์: ${maskPP(st.promptpay)}`, W / 2, y0 + qs + 62); g.textAlign = 'left';
  }
  g.fillStyle = '#9a9db3'; g.font = font(400, 16); g.textAlign = 'center'; g.fillText(`ออกเมื่อ ${thDate(todayISO())} · TutorNote`, W / 2, H - 18);
  return { url: c.toDataURL('image/png'), d, payload };
}
const maskPP = (pp) => (pp.length === 10 ? `${pp.slice(0, 3)}-xxx-${pp.slice(6)}` : `x-xxxx-xxxxx-${pp.slice(-3)}`);
function billText(sid, ym) {
  const s = stuById(sid), d = billData(sid, ym);
  const L = [`📚 สรุปค่าเรียน ${monthLabel(ym)}`, `${stuFull(s)}${S.settings.teacher ? ' · ครู' + S.settings.teacher : ''}`, ''];
  if (Math.abs(d.prev) > 0.005) L.push(`ยอดยกมา ${baht(d.prev)}`);
  for (const it of d.items) L.push(`• ${thDate(it.date)} ${it.t}${it.amt ? ' = ' + baht(it.amt) : ''}`);
  if (d.paid) L.push(`ชำระแล้ว −${baht(d.paid)}`);
  L.push('', d.due > 0 ? `💰 ยอดที่ต้องชำระ ${baht(d.due)}` : '✅ ชำระครบแล้ว');
  if (s.billing === 'package') L.push(`⏱️ ชั่วโมงคงเหลือ ${hrs(hoursLeft(sid).left)}`);
  if (d.due > 0 && S.settings.promptpay) L.push(`พร้อมเพย์: ${S.settings.promptpay}`);
  L.push('ขอบคุณค่ะ 🙏');
  return L.join('\n');
}
function billSheet(sid, ym) {
  const { url, d, payload } = drawBill(sid, ym);
  openSheet(`
    <h2>ใบสรุปยอด</h2>
    <div class="month-nav"><button id="bp">‹</button><b>${monthLabel(ym)}</b><button id="bn">›</button></div>
    ${!S.settings.promptpay ? '<div class="warnbox">ยังไม่ได้ตั้งพร้อมเพย์ ใบสรุปจะไม่มี QR — ตั้งได้ที่หน้าตั้งค่า</div>' : ''}
    <img class="bill-img" src="${url}" alt="ใบสรุปยอด">
    <div class="btn-row"><button class="btn" id="shImg">📤 ส่งรูปใบสรุป</button><button class="btn ghost" id="shTxt">📋 ส่งเป็นข้อความ</button></div>
    ${d.due > 0 ? '<button class="btn ghost block" id="gotPay" style="margin-top:8px">💵 ได้รับเงินแล้ว</button>' : ''}
    <p class="small muted">ส่งเข้า LINE ผู้ปกครองได้จากหน้าแชร์ ${payload ? 'QR มียอดเงินฝังไว้ ผู้ปกครองสแกนจ่ายได้ทันที' : ''}</p>
  `, (root) => {
    $('#bp', root).onclick = () => billSheet(sid, shiftYM(ym, -1));
    $('#bn', root).onclick = () => billSheet(sid, shiftYM(ym, 1));
    $('#shImg', root).onclick = () => shareFile(`ค่าเรียน-${stuName(sid)}-${ym}.png`, url, 'image/png');
    $('#shTxt', root).onclick = () => shareText(billText(sid, ym));
    const gp = $('#gotPay', root); if (gp) gp.onclick = () => swapSheet(() => paymentSheet(sid));
  });
}

// ---------- documents ----------
async function addDocs(sid, files) {
  let n = 0;
  for (const f of files) {
    try {
      let data;
      if (/^image\//.test(f.type) && !/gif|svg/.test(f.type)) data = await compressImage(f);
      else { if (f.size > 15 * 1024 * 1024) { toast(`${f.name} ใหญ่เกิน 15MB`); continue; } data = await readDataURL(f); }
      const id = uid();
      await DB.put('files', id, data);
      S.docs.push({ id, studentId: sid, name: f.name || 'ไฟล์', type: /^image\//.test(f.type) ? 'image/jpeg' : (f.type || 'application/octet-stream'), date: todayISO(), caption: '' });
      n++;
    } catch (e) { console.error(e); toast('เพิ่มไฟล์ไม่สำเร็จ'); }
  }
  if (n) { await save(); refresh(); toast(`เพิ่ม ${n} ไฟล์แล้ว`); }
}
async function docSheet(d) {
  if (!d) return;
  const data = await DB.get('files', d.id);
  const isImg = /^image\//.test(d.type);
  openSheet(`
    <h2 style="word-break:break-all">${esc(d.name)}</h2>
    <p class="small muted" style="margin-top:-8px">${thDate(d.date)}</p>
    ${isImg && data ? `<img src="${data}" class="photo-prev" style="max-height:60vh;margin:0 auto" alt="">` : `<div class="card empty"><div style="font-size:40px">${/pdf/.test(d.type) ? '📕' : '📄'}</div>${esc(d.type)}</div>`}
    <label class="f">คำอธิบาย</label><input class="input" id="dc" value="${esc(d.caption || '')}" placeholder="เช่น ใบงานบทที่ 2 / ผลสอบกลางภาค">
    <div class="btn-row"><button class="btn danger" id="delD">ลบ</button><button class="btn ghost" id="openD">${isImg ? '📤 ส่ง/บันทึก' : '📂 เปิด/ส่งไฟล์'}</button><button class="btn" id="saveD">บันทึก</button></div>
  `, (root) => {
    $('#saveD', root).onclick = async () => { d.caption = $('#dc', root).value.trim(); await save(); closeSheet(); toast('บันทึกแล้ว'); };
    $('#openD', root).onclick = () => data && shareFile(d.name.includes('.') ? d.name : d.name + (isImg ? '.jpg' : ''), data, d.type);
    $('#delD', root).onclick = async () => {
      if (!confirm('ลบไฟล์นี้?')) return;
      await DB.del('files', d.id); S.docs = S.docs.filter((x) => x.id !== d.id);
      await save(); closeSheet(); refresh();
    };
  });
}

// ---------- export ----------
function exportCSV(year) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['วันที่', 'นักเรียน', 'วิชา', 'ประเภท', 'รายละเอียด', 'ชั่วโมง', 'จำนวนเงิน']];
  for (const l of S.lessons.filter((x) => x.date.startsWith(String(year)) && (x.status === 'done' || x.charge || x.hoursUsed)).sort(byStart)) {
    const s = stuById(l.studentId) || {};
    rows.push([l.date, stuFull(s), s.subject, l.status === 'done' ? (l.mode === 'online' ? 'สอนออนไลน์' : 'สอนออนไซต์') : 'ยกเลิก (คิดเงิน)', l.topic || '', (l.dur / 60).toFixed(2), l.charge || 0]);
  }
  for (const p of S.packages.filter((x) => x.date.startsWith(String(year)))) {
    const s = stuById(p.studentId) || {};
    rows.push([p.date, stuFull(s), s.subject, 'ขายแพ็กเกจ', `${p.hours} ชม. ${p.note || ''}`, '', num(p.price)]);
  }
  for (const p of S.payments.filter((x) => x.date.startsWith(String(year)))) {
    const s = stuById(p.studentId) || {};
    rows.push([p.date, stuFull(s), s.subject, 'รับเงิน', p.note || '', '', num(p.amount)]);
  }
  const csv = '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n');
  shareFile(`tutornote-${year}.csv`, csv, 'text/csv', true);
}
async function exportBackup() {
  try {
    const files = {};
    for (const k of await DB.keys('files')) files[k] = await DB.get('files', k);
    const data = JSON.stringify({ app: 'tutornote', exported: new Date().toISOString(), state: S, files });
    const ok = await shareFile(`tutornote-backup-${todayISO()}.json`, data, 'application/json', true);
    if (ok) { S.lastBackup = todayISO(); await save(); refresh(); }
  } catch (e) { console.error(e); toast('ส่งออกไม่สำเร็จ'); }
}
async function importBackup(file) {
  try {
    const obj = JSON.parse(await file.text());
    if (obj.app !== 'tutornote' || !obj.state) throw new Error('bad file');
    if (!confirm(`นำเข้าข้อมูลจากไฟล์วันที่ ${obj.exported?.slice(0, 10) || '?'}? ข้อมูลปัจจุบันในเครื่องนี้จะถูกแทนที่`)) return;
    await DB.clear('files');
    for (const [k, v] of Object.entries(obj.files || {})) await DB.put('files', k, v);
    S = Object.assign(freshState(), obj.state); S.settings = { ...DEFAULT_SETTINGS, ...(obj.state.settings || {}) };
    await save(); toast('นำเข้าข้อมูลแล้ว'); location.hash = '#/'; render();
  } catch (e) { console.error(e); toast('ไฟล์ไม่ถูกต้อง'); }
}

// ---------- boot ----------
(async function boot() {
  try { await load(); } catch (e) { console.error(e); toast('เปิดฐานข้อมูลไม่ได้'); }
  updateBadge();
  render();
  // Refresh "pending" markers when the app comes back to the foreground.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !sheetOpen) { updateBadge(); refresh(); } });
  if (isNative) {
    try { const SB = plugin('StatusBar'); SB && SB.setOverlaysWebView && SB.setOverlaysWebView({ overlay: false }); } catch { /* ignore */ }
    const LN = plugin('LocalNotifications');
    if (LN && S.lessons.length) {
      try { const p = await LN.checkPermissions(); if (p.display === 'prompt') await LN.requestPermissions(); } catch { /* ignore */ }
    }
    scheduleNotifications();
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
