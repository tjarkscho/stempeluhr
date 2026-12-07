import { createClient } from '@supabase/supabase-js';
import './style.css';
import { CONFIG } from './config.js';
import {
  dayKey, hhmm, zurichToDate, addDays, weekday, mondayOf, isoWeek,
  fmtDate, fmtMin,
} from './lib/time.js';
import { prefs, setPref, applyPrefs, T, label, THEMES } from './i18n.js';
import { holidayName } from './lib/holidays.js';
import { legalText } from './lib/legal.js';
import { applyProfile, withProfile, withProfileSync, nameFromEmail } from './lib/profile.js';
import { backupSupported, backupState, chooseFolder, runBackup } from './lib/backup.js';
import { fmtChf as chfOf, vacationAccount, upcomingHolidays, forecastMonthEnd, workStats, timeOfDay } from './lib/extras.js';
import { parseReceipt, expenseTotals, fmtChf, CATEGORIES, PHOTO_CATS, kmAmount, lastWorkday, cleanRoute } from './lib/receipt.js';
import { groupByDay, dayStats, dayTargets, weekStats, saldoThrough, validateDay, rangeStats, saldoAt, dayRecord, lawBreak } from './lib/calc.js';

const URL_ = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const app = document.getElementById('app');
applyPrefs();

if (!URL_ || !KEY) {
  app.innerHTML = `<div class="center"><div class="card"><h2>Konfiguration fehlt</h2>
  <p>VITE_SUPABASE_URL und VITE_SUPABASE_ANON_KEY in <code>.env</code> setzen (siehe README).</p></div></div>`;
  document.getElementById('splash')?.remove();
  throw new Error('Supabase env fehlt');
}

const sb = createClient(URL_, KEY);

// Nach einem Update fehlen die alten Programmteile auf dem Server -> Seite einmal neu laden
function reloadForUpdate() {
  try {
    const last = +sessionStorage.getItem('stempeluhr.reload') || 0;
    if (Date.now() - last < 60000) return false;          // keine Endlosschleife
    sessionStorage.setItem('stempeluhr.reload', String(Date.now()));
  } catch { /* egal */ }
  location.reload();
  return true;
}
window.addEventListener('vite:preloadError', (e) => { if (reloadForUpdate()) e.preventDefault(); });

const S = {
  locked: (() => { try { return !!JSON.parse(localStorage.getItem('stempeluhr.lock') || 'null')?.id; } catch { return false; } })(),
  bioAvail: false,
  user: null,
  entries: [],
  byDay: new Map(),
  absences: new Map(),
  notes: new Map(),          // Notiz zum Tag: 'YYYY-MM-DD' -> Text
  reports: [],
  view: 'stamp',
  weekMonday: mondayOf(dayKey(new Date())),
  calYear: Math.max(CONFIG.calendarFrom, +dayKey(new Date()).slice(0, 4)),
  calMonth: +dayKey(new Date()).slice(5, 7) - 1,
  drawer: false,
  settings: false,
  archTab: 'weeks',
  expMonth: dayKey(new Date()).slice(0, 7),
  expenses: [],
  expReports: [],
  thumbs: {},
  exp: null,      // offener Beleg { id?, day, amount, category, note, blob?, url, ocr }
  chartSel: null,
  editor: null,   // { day, rows: [{id?, kind, time}] }
  busy: false,
  toast: null,
};

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Minimalistische Linien-Icons
// feine Linien-Symbole für Statistik, Ausblick usw. (statt Emojis)
const SYM = (d, size = 16) => `<svg class="sym" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SY = {
  sunrise: '<path d="M4 18h16M7 14a5 5 0 0 1 10 0M12 4v3M5.6 7.6l1.5 1.5M18.4 7.6l-1.5 1.5M3 14h1.5M19.5 14H21"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2h5"/>',
  streak: '<path d="M4 17l5-5 4 4 7-8"/><path d="M15 8h5v5"/>',
  avg: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  cup: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>',
  enter: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M4 12h11M11 8l4 4-4 4"/>',
  leave: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M20 12H9M16 8l4 4-4 4"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1.1 1.6 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5v1.5M12 16v1.5"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  car: '<path d="M5 16V11l2-5h10l2 5v5M3 16h18v3h-3M6 19H3M7.5 13.5h.01M16.5 13.5h.01M5 11h14"/>',
  snow: '<path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};

const ICON = {
  pen: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  prev: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  download: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9.5 17h-19L12 3z"/><path d="M12 10v4M12 17.5v.01"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5H7z"/><path d="M4 4l16 16"/></svg>',
  face: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16c1.4 1 3.6 1 5 0"/></svg>',
  camera: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.6-2.2A1.5 1.5 0 0 1 9.8 5h4.4a1.5 1.5 0 0 1 1.2.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  car: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16V11.5l1.6-4.2A2 2 0 0 1 8.5 6h7a2 2 0 0 1 1.9 1.3l1.6 4.2V16"/><path d="M3.5 16h17v2.5a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5V18h-11v.5a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5z"/><path d="M5 11.5h14"/><circle cx="8" cy="14" r=".6"/><circle cx="16" cy="14" r=".6"/></svg>',
  image: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 16l-5-5-8 8.5"/></svg>',
  eye: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  out: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M9 16l-4-4 4-4M5 12h10"/></svg>',
};

function toast(msg, err = false) {
  if (err && /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(msg) && reloadForUpdate()) return;
  S.toast = { msg, err };
  render();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { S.toast = null; render(); }, 3500);
}

// ---------------- Daten ----------------
// ---------------- Offline: Cache + Warteschlange ----------------
// pro Benutzer getrennt (mehrere Konten auf einem Gerät)
const KEYS = {
  get Q() { return `stempeluhr.queue.${S.user?.id || 'x'}`; },
  get C() { return `stempeluhr.cache.${S.user?.id || 'x'}`; },
  get P() { return `stempeluhr.profile.${S.user?.id || 'x'}`; },
};
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* voll/gesperrt */ } };
const isNetErr = (e) => !navigator.onLine || /fetch|network|load failed|timeout/i.test(e?.message || String(e));

function queue() { return lsGet(KEYS.Q, []); }
function setEntries(serverRows) {
  // ausstehende Offline-Stempel sichtbar mitführen
  const pending = queue().map((r, i) => ({ id: `q${i}`, ...r, manual: false, pending: true }));
  S.entries = [...serverRows, ...pending].sort((a, b) => new Date(a.ts) - new Date(b.ts));
  S.byDay = groupByDay(S.entries);
}
function saveCache() {
  lsSet(KEYS.C, { entries: S.entries.filter((e) => !e.pending), absences: [...S.absences], notes: [...S.notes], reports: S.reports });
}
function loadCache() {
  const c = lsGet(KEYS.C, null);
  if (!c) return false;
  setEntries(c.entries || []); S.absences = new Map(c.absences || []); S.notes = new Map(c.notes || []); S.reports = c.reports || [];
  return true;
}
let flushing = false;
async function flushQueue() {
  const q = queue();
  if (!q.length || flushing || !navigator.onLine) return;
  flushing = true;
  const { error } = await sb.from('entries').insert(q);
  flushing = false;
  if (error) return;
  lsSet(KEYS.Q, []);
  await loadEntries().catch(() => {});
  toast(T().synced(q.length));
}

async function loadEntries() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('entries').select('id,kind,ts,manual').eq('user_id', S.user.id).order('ts').range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  setEntries(all);
  saveCache();
}
async function loadAbsences() {
  const { data, error } = await sb.from('absences').select('day,kind').eq('user_id', S.user.id);
  if (error) throw error;
  S.absences = new Map(data.map((a) => [a.day, a.kind]));
  saveCache();
}
async function loadNotes() {
  const { data, error } = await sb.from('day_notes').select('day,note').eq('user_id', S.user.id);
  if (error) throw error;
  S.notes = new Map(data.map((n) => [n.day, n.note]));
  saveCache();
}
// Notiz speichern (leer = löschen)
async function saveNote(day, text) {
  const v = String(text || '').trim().slice(0, 200);
  if ((S.notes.get(day) || '') === v) return true;
  const prev = S.notes.get(day);
  if (v) S.notes.set(day, v); else S.notes.delete(day);
  const res = v
    ? await sb.from('day_notes').upsert({ day, note: v }, { onConflict: 'user_id,day' })
    : await sb.from('day_notes').delete().eq('user_id', S.user.id).eq('day', day);
  if (res.error) {
    if (prev) S.notes.set(day, prev); else S.notes.delete(day);
    toast(T().error + res.error.message, true); return false;
  }
  saveCache();
  return true;
}
async function loadReports() {
  const { data, error } = await sb.from('weekly_reports').select('*').eq('user_id', S.user.id).order('week_start', { ascending: false });
  if (error) throw error;
  S.reports = data;
}
// PDF-Sprache = App-Sprache; auch für die automatischen Blätter (Server liest sie aus dem Benutzerprofil)
const pdfLang = () => ({ lang: prefs.lang, notes: S.notes });
function syncLang(byUser = false) {
  if (S.user && S.user.user_metadata?.lang !== prefs.lang) {
    const changed = !!S.user.user_metadata?.lang;
    sb.auth.updateUser({ data: { lang: prefs.lang } }).then(({ data }) => { if (data?.user) S.user = data.user; }).catch(() => {});
    // nur wenn du die Sprache selbst umstellst: gespeicherte Spesenblätter still in der neuen Sprache ablegen
    if (byUser && changed && S.expReports.length) refreshSheets(S.expReports.map((r) => `${r.month}-01`));
  }
}

// ---- Profil (Name, Zählbeginn, Ferien, Admin) ----
function setProfile(p) {
  S.profile = p;
  applyProfile(p || { email: S.user?.email, name: nameFromEmail(S.user?.email) });
}
async function loadProfile() {
  const { data, error } = await sb.from('profiles').select('*').eq('user_id', S.user.id).maybeSingle();
  if (error) throw error;
  setProfile(data);
  lsSet(KEYS.P, data);
}
// alte Speicherstände (vor Mehrbenutzer) dem ersten Konto auf diesem Gerät zuordnen
function migrateKeys() {
  for (const [old, now] of [['stempeluhr.queue', KEYS.Q], ['stempeluhr.cache', KEYS.C]]) {
    try { const v = localStorage.getItem(old); if (v != null) { if (localStorage.getItem(now) == null) localStorage.setItem(now, v); localStorage.removeItem(old); } } catch { /* egal */ }
  }
}

async function loadAll() {
  syncLang();
  migrateKeys();
  const cachedProfile = lsGet(KEYS.P, null);
  setProfile(cachedProfile);
  if (!cachedProfile) { try { await loadProfile(); } catch (e) { console.warn('Profil', e); } }
  else loadProfile().then(render).catch(() => {});
  loadCache();
  const hadCache = S.entries.length > 0;
  countUpNext = hadCache;                     // mit Cache sofort hochzählen, sonst nach dem Laden
  render();                      // sofort aus dem Cache anzeigen
  await flushQueue();
  loadExpenses().catch(() => {});
  try { await Promise.all([loadEntries(), loadAbsences(), loadReports(), loadNotes().catch((e) => console.warn('Notizen', e))]); saveCache(); }
  catch (e) { if (!isNetErr(e)) toast(T().loadFailed + e.message, true); }
  if (!hadCache) countUpNext = true;
  render();
  checkHash();
  checkBackup();
}

// ---- Monatliche Sicherung auf den PC ----
async function checkBackup() {
  if (!backupSupported()) return;
  S.backup = await backupState().catch(() => null);
  if (S.backup?.dir && S.backup.due && S.backup.perm === 'granted') await doBackup(true);
  else render();
}
async function doBackup(auto = false) {
  const L = T();
  try {
    if (!S.backup?.dir) await chooseFolder();
    if (!S.expenses?.length) await loadExpenses().catch(() => {});
    await runBackup({ entries: S.entries.filter((e) => !e.pending), absences: S.absences, expenses: S.expenses, byDay: S.byDay, notes: S.notes });
    toast(L.bkDone);
  } catch (e) {
    if (e?.name !== 'AbortError' && !auto) toast(L.bkFail + (e.message || e), true);
  }
  S.backup = await backupState().catch(() => null);
  render();
}

// Link aus dem iPhone-Kurzbefehl (#ein / #aus): nachfragen statt blind stempeln
function checkHash() {
  const h = location.hash.replace('#', '');
  if (h !== 'ein' && h !== 'aus') return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!S.user) return;
  const st = todayInfo().st.state;
  if (h === 'ein' && st === 'off') S.prompt = 'in';
  else if (h === 'aus' && st !== 'off') S.prompt = 'out';
  else return;
  enterAnim = 'sheet'; render();
}
window.addEventListener('hashchange', checkHash);

function viewPrompt() {
  const L = T(), inn = S.prompt === 'in';
  return `<div class="modal" data-act="promptclose"><div class="sheet prompt" data-stop="1">
    <div class="prompt-ic">${SYM(inn ? SY.pin : SY.car, 40)}</div>
    <h3>${inn ? L.arrive : L.leave}</h3><p>${inn ? L.arriveText : L.leaveText}</p>
    <button class="big ${inn ? 'go' : 'stop'}" data-act="stampnow">${inn ? L.clockIn : L.clockOut}</button>
    <button class="link" data-act="promptclose">${L.notNow}</button>
  </div></div>`;
}

// Saldo-Wert in Stunden oder Franken (Einstellung)
const inChf = () => prefs.money === 'chf' && CONFIG.hourlyRate > 0;
const balTxt = (m) => (inChf() ? chfOf(m) : fmtMin(m, true));
const balB = (m, extra = '') => `<b class="${m < 0 ? 'neg' : m > 0 ? 'pos' : ''}" data-count="${m}" data-signed="1" ${inChf() ? 'data-chf="1"' : ''}${extra}>${balTxt(m)}</b>`;

// ---------------- Stempeln ----------------
// Arbeitstag, zu dem der aktuelle Einsatz gehört (nach Mitternacht noch der Vortag, solange eingestempelt)
function shiftDay(now = new Date()) {
  const today = dayKey(now), yd = addDays(today, -1);
  const ye = S.byDay.get(yd);
  if (!(S.byDay.get(today) || []).length && ye && dayStats(ye, false, now).open) return yd;
  return today;
}

function todayInfo() {
  const now = new Date();
  const today = shiftDay(now);
  const events = S.byDay.get(today) || [];
  const st = dayStats(events, true, now);
  // vergessen auszustempeln?
  const last = S.entries[S.entries.length - 1];
  const lastDay = [...S.byDay.keys()].pop() || null;
  const forgot = last && lastDay !== today && last.kind !== 'out' ? lastDay : null;
  return { now, today, events, st, forgot };
}

// Haptik: Android per vibrate; iOS (Safari 18+) über den nativen Schalter-Trick
function haptic() {
  try { if (navigator.vibrate) { navigator.vibrate(35); return; } } catch { /* egal */ }
  try {
    let lab = document.getElementById('hap');
    if (!lab) {
      lab = document.createElement('label'); lab.id = 'hap'; lab.style.cssText = 'position:fixed;opacity:0;pointer-events:none;width:1px;height:1px;overflow:hidden';
      lab.innerHTML = '<input type="checkbox" switch>'; document.body.appendChild(lab);
    }
    lab.click();
  } catch { /* egal */ }
}

// Bestätigung nach dem Stempeln: Häkchen zeichnet sich, kurz halten, ausblenden
function confirmStamp(kind, ts, offline) {
  const L = T();
  const color = { in: 'var(--go)', out: 'var(--stop)', break_start: 'var(--pause)', break_end: 'var(--go)' }[kind];
  document.querySelector('.confirm')?.remove();
  const el = document.createElement('div');
  el.className = 'confirm';
  el.style.setProperty('--cc', color);
  el.innerHTML = `<div class="confirm-box">
    <svg viewBox="0 0 64 64" width="84" height="84"><circle class="cc-ring" cx="32" cy="32" r="28"/><path class="cc-check" d="M19 33.5l8.5 8.5L45.5 23"/></svg>
    <b>${L.done[kind]}</b><span>${L.at(hhmm(ts))}${offline ? `<br>${L.offlineSaved}` : ''}</span></div>`;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 1250);
  setTimeout(() => el.remove(), 1650);
}

// Feierabend-Moment: Ring füllt sich, Tagesbilanz, kurz halten (Tippen schliesst)
function feierabend(fb, ts) {
  const L = T();
  document.querySelector('.confirm')?.remove();
  const el = document.createElement('div');
  el.className = 'confirm fb';
  const pos = fb.diff >= 0;
  el.style.setProperty('--cc', pos ? 'var(--go)' : 'var(--accent)');
  const icon = SY.check;
  el.innerHTML = `<div class="confirm-box fb-box">
    <svg viewBox="0 0 64 64" width="96" height="96"><circle class="cc-ring" cx="32" cy="32" r="28"/><g transform="translate(18 18) scale(1.17)" fill="none" stroke="var(--cc)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${icon}</g></svg>
    <b>${L.feierabend}</b>
    <div class="fb-num">${fmtMin(fb.total)}<small>${L.fbToday}</small></div>
    <div class="fb-row"><span class="fb-chip ${pos ? 'pos' : 'neg'}">${balTxt(fb.diff)}</span><span class="fb-sal">${L.fbSaldo} ${balTxt(fb.saldo)}</span></div>
    <span>${L.at(hhmm(ts))}</span></div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); };
  el.addEventListener('click', close);
  el.style.pointerEvents = 'auto';
  setTimeout(close, 3200);
}

async function stamp(kinds) {
  if (S.busy) return;
  haptic();
  S.busy = true; render();
  const ts = new Date();
  const rows = kinds.map((kind, i) => ({ kind, ts: new Date(ts.getTime() + i * 1000).toISOString() }));
  // Feierabend: Tagesbilanz schon vor dem Speichern ausrechnen (wie nach dem Ausstempeln)
  let fb = null;
  if (kinds.includes('out')) {
    try {
      const day = shiftDay(ts), t = dayTargets(day, S.absences);
      const evs = [...(S.byDay.get(day) || []), ...rows.map((x) => ({ ...x }))];
      const stx = dayStats(evs, false, ts);
      const diff = stx.total + t.credit - t.soll;
      fb = { total: stx.total, diff, saldo: saldoThrough(mondayOf(dayKey(ts)), S.byDay, S.absences, ts) + diff };
    } catch { fb = null; }
  }
  let error = null;
  if (navigator.onLine && !queue().length) {
    try { ({ error } = await sb.from('entries').insert(rows)); } catch (e) { error = e; }
  } else error = new Error('offline');
  S.busy = false;
  if (error && !isNetErr(error) && error.message !== 'offline') return toast(T().error + error.message, true);
  const lastKind = kinds[kinds.length - 1];
  if (error) {
    // offline -> lokal merken, später hochladen
    lsSet(KEYS.Q, [...queue(), ...rows]);
    setEntries(S.entries.filter((e) => !e.pending));
    render();
    return fb ? feierabend(fb, ts) : confirmStamp(lastKind, ts, true);
  }
  if (fb) feierabend(fb, ts); else confirmStamp(lastKind, ts, false);
  await loadEntries().catch(() => {});
  render();
}

// ---------------- Wisch-Regler (Touch) / Knopf (Maus) ----------------
const touchUI = () => matchMedia('(pointer: coarse)').matches;
function stampControl(act, cls, label, slideLabel) {
  if (!touchUI()) return `<button class="big ${cls}" data-act="${act}" ${S.busy ? 'disabled' : ''}>${label}</button>`;
  return `<div class="slider ${cls}" data-slide="${act}" ${S.busy ? 'aria-disabled="true"' : ''}>
    <span class="slider-fill"></span><span class="slider-label">${slideLabel}</span>
    <span class="slider-knob"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span>
  </div>`;
}
let slide = null;
app.addEventListener('pointerdown', (e) => {
  const knob = e.target.closest('.slider-knob');
  if (!knob || S.busy) return;
  const sl = knob.closest('.slider');
  const max = sl.clientWidth - knob.offsetWidth - 8;
  slide = { sl, knob, x0: e.clientX, max, act: sl.dataset.slide, dx: 0 };
  knob.setPointerCapture(e.pointerId);
  sl.classList.add('dragging');
});
app.addEventListener('pointermove', (e) => {
  if (!slide) return;
  slide.dx = Math.max(0, Math.min(slide.max, e.clientX - slide.x0));
  const p = slide.dx / slide.max;
  slide.knob.style.transform = `translateX(${slide.dx}px)`;
  slide.sl.style.setProperty('--p', p.toFixed(3));
});
const endSlide = () => {
  if (!slide) return;
  const s_ = slide; slide = null;
  s_.sl.classList.remove('dragging');
  if (s_.dx / s_.max > 0.85) {
    s_.knob.style.transform = `translateX(${s_.max}px)`;
    s_.sl.style.setProperty('--p', '1');
    if (s_.act === 'in') stamp(['in']);
    else if (s_.act === 'out') stamp(todayInfo().st.state === 'break' ? ['break_end', 'out'] : ['out']);
  } else {
    s_.knob.animate([{ transform: `translateX(${s_.dx}px)` }, { transform: 'translateX(0)' }], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' });
    s_.knob.style.transform = '';
    s_.sl.style.setProperty('--p', '0');
  }
};
app.addEventListener('pointerup', endSlide);
app.addEventListener('pointercancel', endSlide);

/** Differenz des noch laufenden heutigen Tages (0, wenn nicht eingestempelt) */
function liveToday(now = new Date()) {
  const today = shiftDay(now);
  const st = dayStats(S.byDay.get(today) || [], true, now);
  if (!st.open || today < CONFIG.startDate) return 0;
  const t = dayTargets(today, S.absences);
  return st.total + t.credit - t.soll;
}

function viewStamp() {
  const { today, st, forgot } = todayInfo();
  const t = dayTargets(today, S.absences);
  const L = T();
  const stateTxt = { off: st.in ? L.stateOff : L.stateNone, work: L.stateWork, break: L.stateBreak }[st.state];
  const now = new Date();
  // Bilanz: „Heute“ läuft live mit; Woche und Saldo zeigen nur abgeschlossene Tage
  // (der laufende Tag zählt erst nach dem Ausstempeln -> echte Überstunden, keine Hochrechnung)
  const todayDiff = st.total + t.credit - t.soll;
  const wk = weekStats(mondayOf(today), S.byDay, S.absences, now, today);
  const weekDiff = wk.diffToDate;
  const saldo = saldoThrough(mondayOf(today), S.byDay, S.absences, now);
  const need = st.state !== 'off' ? Math.max(0, (t.soll - t.credit) - st.total) : null;
  const sg = (m) => balB(m);
  // Begrüssung + voraussichtlicher Feierabend (inkl. noch fehlender gesetzlicher Pause)
  const hr = +hhmm(now).slice(0, 2);
  const name = CONFIG.employee.split(' ')[0];
  let endTxt = '', endTs = st.out || null;
  if (st.state !== 'off') {
    const target = Math.max(0, t.soll - t.credit);
    const extra = Math.max(0, lawBreak(target) - st.pause);   // noch fehlende gesetzliche Pause
    if (target && need === 0) endTxt = st.total > target ? L.overNow(fmtMin(st.total - target)) + (extra && st.state !== 'break' ? ' · ' + L.pauseMissing(fmtMin(extra)) : '') : L.sollReached;
    else if (target) {
      endTs = new Date(now.getTime() + (need + extra) * 60000);
      endTxt = st.state === 'break' ? L.endAfterBreak(fmtMin(need)) : L.endAt(hhmm(endTs));
    }
  } else if (st.in) endTxt = L.niceEvening;
  let buttons = '';
  if (st.state === 'off') buttons = stampControl('in', 'go', L.clockIn, L.slideIn);
  else if (st.state === 'work') buttons = `
    ${stampControl('out', 'stop', L.clockOut, L.slideOut)}
    <button class="big pause" data-act="pause" ${S.busy ? 'disabled' : ''}>${L.pause}</button>`;
  else buttons = `
    <button class="big go" data-act="pause_end" ${S.busy ? 'disabled' : ''}>${L.pauseEnd}</button>
    ${stampControl('out', 'stop', L.clockOut, L.slideOut)}`;

  const pend = queue().length;
  return `<div class="bandhead">
  <div class="greet"><h2>${L.greet(hr)}, ${esc(name)}</h2>${endTxt ? `<p>${endTxt}</p>` : ''}</div>
  ${pend ? `<div class="offline">${ICON.cloud}<span>${T().pending(pend)}</span></div>` : ''}
  ${forgot ? `<div class="warn" data-act="edit" data-day="${forgot}">${ICON.warn}<span>${L.forgot(fmtDate(forgot))}</span></div>` : ''}
  ${S.backup?.dir && S.backup.due ? `<div class="offline bk-due" data-act="backup">${ICON.download}<span>${L.bkDue}</span></div>` : ''}
  </div>
  <section class="card hero">
    <div class="state s-${st.state}"><span class="dot"></span>${stateTxt}</div>
    ${gauge(st, Math.max(0, t.soll - t.credit), L, now, endTs)}
    ${prefs.gauge === 'schlicht' || prefs.gauge === 'zeit' ? (t.label ? `<div class="sub">${esc(label(t.label))}</div>` : '') : `<div class="sub">${L.workedToday}${t.label ? ` · ${esc(label(t.label))}` : ''}</div>`}
    <div class="facts">
      <div><span>${L.in}</span><b>${st.in ? hhmm(st.in) : '–'}</b></div>
      <div><span>${L.pause}</span><b>${fmtMin(st.pause)}</b></div>
      <div><span>${L.remaining}</span><b>${need != null ? fmtMin(need) : '–'}</b></div>
    </div>
  </section>
  ${CONFIG.tracking === false ? `<p class="hint trackoff">${L.trackOffStamp}</p>` : `<div class="balance">
    <div><span>${L.diffToday}</span>${sg(todayDiff)}</div>
    <div><span>${L.tabWeek}</span>${sg(weekDiff)}</div>
    <div><span>${L.balanceTotal}</span>${sg(saldo)}</div>
  </div>`}
  <div class="buttons">${buttons}</div>
  <label class="daynote">${ICON.pen}<input data-note="${today}" maxlength="200" enterkeyhint="done" autocomplete="off"
    placeholder="${esc(L.notePh)}" aria-label="${esc(L.noteLabel)}" value="${esc(S.noteDraft?.day === today ? S.noteDraft.v : (S.notes.get(today) || ''))}" /></label>
  <p class="hint">${L.breakHint}</p>
  <button class="link" data-act="edit" data-day="${today}">${L.correctToday}</button>
  ${CONFIG.tracking === false ? '' : outlook(L, today, 0, now)}`;
}

// Ausblick: Prognose Monatsende + nächster Feiertag / Brückentag
function outlook(L, today, live, now) {
  const fc = forecastMonthEnd(S.byDay, S.absences, now, live);
  const hol = upcomingHolidays(today, 1)[0];
  const wdName = (d) => L.daysShort[weekday(d)];
  return `<section class="card outlook">
    ${fc ? `<div class="ol-row"><span class="ol-ic">${SYM(SY.trend, 20)}</span><div><span>${L.forecast} (${fmtDate(fc.monthEnd).slice(0, 5)})</span><small>${L.forecastSub(balTxt(Math.round(fc.avg)))}</small></div>${balB(fc.value)}</div>` : ''}
    ${hol ? `<div class="ol-row"><span class="ol-ic">${SYM(SY.cal, 20)}</span><div><span>${L.nextHol}</span><small>${esc(label(hol.name))} · ${wdName(hol.day)} ${fmtDate(hol.day).slice(0, 5)}${hol.bridge ? ` · ${L.bridge(`${wdName(hol.bridge)} ${fmtDate(hol.bridge).slice(0, 5)}`)}` : ''}</small></div><b>${L.inDays(hol.inDays)}</b></div>` : ''}
  </section>`;
}

// ---------------- Woche ----------------
function viewWeek() {
  const now = new Date();
  const today = dayKey(now);
  const L = T();
  const m = S.weekMonday;
  const isCurrent = m === mondayOf(today);
  const w = weekStats(m, S.byDay, S.absences, now, isCurrent ? today : null);
  // laufende Woche: nur abgeschlossene Tage (heute erst nach dem Ausstempeln) – wie auf der Stempel-Seite
  const saldo = saldoThrough(m, S.byDay, S.absences, now);
  const dw = isCurrent ? w.diffToDate : w.diff;
  const rows = w.days.map((d, i) => {
    const has = !!d.in;
    const cls = [i >= 5 ? 'we' : '', d.day === today ? 'today' : '', d.day < CONFIG.startDate ? 'pre' : ''].join(' ');
    const mark = (b) => (b ? '<sup>*</sup>' : '');
    return `<tr class="${cls}" data-act="edit" data-day="${d.day}">
      <td>${L.daysShort[i]} <small>${fmtDate(d.day).slice(0, 5)}</small></td>
      <td>${has ? hhmm(d.in) + mark(d.manualIn) : ''}</td>
      <td>${has ? (d.out ? hhmm(d.out) + mark(d.manualOut) : (d.open ? '…' : '<b class="neg">?</b>')) : ''}</td>
      <td>${has ? fmtMin(d.pause) + mark(d.manualPause) : ''}</td>
      <td class="r"><b>${d.dayTotal ? fmtMin(d.dayTotal) : (d.soll ? '0:00' : '')}</b>${d.label ? `<div class="tag">${esc(label(d.label))}</div>` : ''}${d.bonus ? `<div class="tag">${L.bonusTag(fmtMin(d.bonus))}${d.nightMin ? ` · ${L.nightTag}` : ''}</div>` : ''}</td>
    </tr>${S.notes.get(d.day) ? `<tr class="${cls} noterow" data-act="edit" data-day="${d.day}"><td colspan="5"><div class="dnote">${esc(S.notes.get(d.day))}</div></td></tr>` : ''}`;
  }).join('');
  const done = addDays(m, 6) < today;
  const rep = S.reports.find((r) => r.week_start === m);
  return `
  <div class="bandhead"><div class="weeknav">
    <button class="icon" data-act="wprev">${ICON.prev}</button>
    <div><b>${L.week} ${w.week} / ${w.year}</b><small>${fmtDate(w.monday)} – ${fmtDate(w.sunday)}</small></div>
    <button class="icon" data-act="wnext" ${isCurrent ? 'disabled' : ''}>${ICON.next}</button>
  </div></div>
  <section class="card pad0">
    <table class="week">
      <thead><tr><th>${L.day}</th><th>${L.in}</th><th>${L.out}</th><th>${L.pause}</th><th class="r">${L.total}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>
  ${CONFIG.tracking === false ? `<p class="hint trackoff">${L.trackOffStamp}</p>` : `<div class="stats">
    <div><span>${L.targetWeek}</span><b>${fmtMin(w.soll)}</b></div>
    <div><span>${L.actualWeek}</span><b>${fmtMin(w.ist + w.days.reduce((a, d) => a + (d.open && d.counted ? d.dayTotal : 0), 0))}</b>${w.bonus ? `<small class="sub2">${L.bonus} ${fmtMin(w.bonus)}</small>` : ''}</div>
    <div><span>${L.diffWeek}</span>${balB(dw)}${isCurrent ? `<small class="sub2">${L.untilToday}</small>` : ''}</div>
    <div><span>${L.balanceTotal}</span>${balB(saldo)}<small class="sub2">${L.since(fmtDate(CONFIG.startDate))}</small></div>
  </div>
  ${saldoChart(L, now)}`}
  <p class="hint">${L.weekHint}</p>
  ${done && addDays(m, 6) >= CONFIG.startDate ? `<button class="btn" data-act="genpdf" ${S.busy ? 'disabled' : ''}>${rep ? L.pdfRemake : L.pdfMake}</button>` : ''}
  ${isCurrent ? `<button class="btn ghost" data-act="draftpdf" ${S.busy ? 'disabled' : ''}>${L.pdfDraft}</button><p class="hint">${L.pdfDraftHint}</p>` : ''}
  ${rep ? `<button class="btn ghost" data-act="sheet" data-kind="week" data-key="${m}">${L.pdfDownload}</button>` : ''}`;
}

// ---------------- Archiv ----------------
function viewArchive() {
  const L = T();
  const tab = (v, l) => `<button type="button" class="${S.archTab === v ? 'on' : ''}" data-act="arch" data-v="${v}">${l}</button>`;
  const tabs = `<div class="bandhead"><div class="greet"><h2>${L.tabArchive}</h2></div><div class="seg seg4" data-seg="arch"><span class="ind"></span>${tab('weeks', L.archWeeks)}${tab('months', L.archMonths)}${tab('years', L.archYears)}${tab('stats', L.archStats)}</div></div>`;
  if (S.archTab === 'months' || S.archTab === 'years') return tabs + viewPeriods(L);
  if (S.archTab === 'stats') return tabs + viewStats(L);
  if (!S.reports.length) return tabs + `<section class="card"><p>${L.archiveEmpty}</p></section>`;
  return tabs + `<section class="card pad0"><ul class="list">${S.reports.map((r) => `
    <li data-act="sheet" data-kind="week" data-key="${r.week_start}">
      <div><b>${L.week} ${r.week} / ${r.year}</b><small>${fmtDate(r.week_start)} – ${fmtDate(addDays(r.week_start, 6))}</small></div>
      <div class="r"><span class="${r.diff < 0 ? 'neg' : 'pos'}">${fmtMin(r.diff, true)}</span><small>${L.balance} ${fmtMin(r.saldo, true)}</small></div>
      <span class="dl">${ICON.download}</span>
    </li>`).join('')}</ul></section>`;
}

// Statistik
function viewStats(L) {
  const st = workStats(S.byDay, S.absences);
  if (!st) return `<section class="card"><p>${L.stNone}</p></section>`;
  const tm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const saldo = saldoAt(dayKey(new Date()), S.byDay, S.absences);
  const tile = (ic, k, v, sub = '') => `<div><span>${ic} ${k}</span><b>${v}</b>${sub ? `<small class="sub2">${sub}</small>` : ''}</div>`;
  return `<div class="stats stats-x">
    ${tile(SYM(SY.sunrise), L.stEarliest, st.earliest.time, fmtDate(st.earliest.day))}
    ${st.latest ? tile(SYM(SY.moon), L.stLatest, st.latest.time, fmtDate(st.latest.day)) : ''}
    ${tile(SYM(SY.timer), L.stLongest, fmtMin(st.longest.min), fmtDate(st.longest.day))}
    ${tile(SYM(SY.streak), L.stStreak, st.streak, L.stStreakSub(st.streak))}
    ${tile(SYM(SY.avg), L.stAvgWork, fmtMin(st.avgWork), L.stDays(st.count))}
    ${tile(SYM(SY.cup), L.stAvgPause, fmtMin(st.avgPause))}
    ${tile(SYM(SY.enter), L.stAvgIn, tm(st.avgIn))}
    ${st.avgOut != null ? tile(SYM(SY.leave), L.stAvgOut, tm(st.avgOut)) : ''}
  </div>
  ${CONFIG.hourlyRate > 0 ? `<div class="stats stats-x one">${tile(SYM(SY.coin), L.stChf, `<span class="${saldo < 0 ? 'neg' : 'pos'}">${chfOf(saldo)}</span>`, `${fmtMin(saldo, true)} · ${L.stChfSub(CONFIG.hourlyRate.toFixed(2))}`)}</div>` : ''}`;
}

// ---------------- Ring ----------------
function ring(worked, target, L, running = false) {
  const R = 84, CIRC = 2 * Math.PI * R;
  const ref = target > 0 ? target : CONFIG.sollDayMin;          // Wochenende/Feiertag: alles ist Überzeit
  const base = target > 0 ? Math.min(worked / target, 1) : 0;
  const over = Math.min(Math.max(0, worked - target) / ref, 1);
  const arc = (f, cls) => (f > 0
    ? `<circle class="${cls}" cx="100" cy="100" r="${R}" stroke-dasharray="${(f * CIRC).toFixed(1)} ${CIRC.toFixed(1)}"/>` : '');
  const sub = target > 0
    ? (worked > target ? `<b class="over">+${fmtMin(worked - target)}</b> ${L.overtime}` : `${L.of} ${fmtMin(target)}`)
    : (worked ? `<b class="over">+${fmtMin(worked)}</b> ${L.overtime}` : L.noTarget);
  return `<div class="ring" role="img" aria-label="${fmtMin(worked)} / ${fmtMin(target)}">
    <svg viewBox="0 0 200 200"><g transform="rotate(-90 100 100)">
      <circle class="r-track" cx="100" cy="100" r="${R}"/>
      ${arc(base, 'r-base')}${arc(over, 'r-over')}
    </g></svg>
    <div class="ring-in"><div class="clock" data-count="${worked}">${fmtMin(worked)}</div><div class="ring-sub">${sub}</div></div>
  </div>`;
}

// Darstellung der Arbeitszeit (Einstellung): Ring, Glas, Zeitleiste, Schlicht
function gauge(st, target, L, now, endTs) {
  const worked = st.total;
  const g = prefs.gauge;
  if (g === 'ring' || !st) return ring(worked, target, L, st.state === 'work');
  const ref = target > 0 ? target : CONFIG.sollDayMin;
  const frac = Math.min(1, worked / ref);
  const pct = Math.round((worked / ref) * 100);
  const sub = target > 0
    ? (worked > target ? `<b class="over">+${fmtMin(worked - target)}</b> ${L.overtime}` : `${L.of} ${fmtMin(target)}`)
    : (worked ? `<b class="over">+${fmtMin(worked)}</b> ${L.overtime}` : L.noTarget);
  const clock = `<span class="clock" data-count="${worked}">${fmtMin(worked)}</span>`;
  if (g === 'glas') {
    const lvl = 196 - 192 * frac;                                    // Füllhöhe im Kreis
    const over = target > 0 && worked > target;
    const wave = (y, d) => `M-200 ${y} q25 -${d} 50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 V210 H-200Z`;
    return `<div class="ring gl ${over ? 'is-over' : ''} ${frac > 0.55 ? 'is-high' : ''}" role="img" aria-label="${fmtMin(worked)} / ${fmtMin(target)}">
      <svg viewBox="0 0 200 200"><defs><clipPath id="glc"><circle cx="100" cy="100" r="92"/></clipPath>
        <linearGradient id="glw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="glw1"/><stop offset="1" class="glw2"/></linearGradient></defs>
        <circle cx="100" cy="100" r="94" class="gl-glass"/>
        <g clip-path="url(#glc)">${worked > 0 ? `<path class="gl-wave gl-back" d="${wave(lvl + 3, 7)}"/><path class="gl-wave" fill="url(#glw)" d="${wave(lvl, 8)}"/>` : ''}</g>
        <ellipse cx="70" cy="48" rx="30" ry="11" transform="rotate(-25 70 48)" class="gl-shine"/>
      </svg>
      <div class="ring-in">${clock.replace('class="clock"', 'class="clock gl-num"')}<div class="ring-sub">${sub}</div></div>
    </div>`;
  }
  if (g === 'schlicht') {
    return `<div class="gs">
      <span class="gs-lbl">${L.gWorked}</span>
      <div class="gs-num">${clock}</div>
      <i class="gs-bar"><span style="width:${(frac * 100).toFixed(1)}%"></span>${target > 0 && worked > target ? `<em style="width:${Math.min(100, ((worked - target) / ref) * 100).toFixed(1)}%"></em>` : ''}</i>
      <div class="gs-row"><span>${st.in ? hhmm(st.in) : '–'}</span><span>${target > 0 ? L.gPct(pct, fmtMin(target)) : sub}</span><span>${endTs ? hhmm(endTs) : '–'}</span></div>
    </div>`;
  }
  // Zeitleiste: Achse mind. 06–18 Uhr, Arbeit grün, Pausen als Lücken, Rest bis Feierabend gestrichelt
  const hOf = (d) => { const [h, m] = hhmm(d).split(':').map(Number); return h + m / 60; };
  const nowH = hOf(now), inH = st.in ? hOf(st.in) : nowH, endH = endTs ? hOf(endTs) : nowH;
  let a = Math.min(6, Math.floor(inH)), b = Math.max(18, Math.ceil(Math.max(endH, nowH)));
  if (endH < inH) b = 24;                                             // über Mitternacht
  const X = (h) => 2 + ((h - a) / (b - a)) * 96;                     // in %
  const segs = (st.segs || []).map(([s, e]) => [hOf(new Date(s)), hOf(new Date(e))]).filter(([s, e]) => e > s);
  const live = st.state === 'work' || st.state === 'break';
  const ticks = []; for (let h = a; h <= b; h += 2) ticks.push(h);
  return `<div class="gt">
    <div class="gt-head">${clock}<span class="ring-sub">${sub}</span></div>
    <div class="gt-lbls"><span>${st.in ? hhmm(st.in) : ''}</span><span>${endTs ? `${L.gEnd} ${hhmm(endTs)}` : ''}</span></div>
    <div class="gt-track">
      ${segs.map(([s, e]) => `<i class="gt-seg" style="left:${X(s)}%;width:${Math.max(0.6, X(e) - X(s))}%"></i>`).join('')}
      ${live && endTs && endH > nowH ? `<i class="gt-plan" style="left:${X(nowH)}%;width:${X(endH) - X(nowH)}%"></i>` : ''}
      ${live ? `<i class="gt-now" style="left:${X(nowH)}%"></i>` : ''}
    </div>
    <div class="gt-ticks">${ticks.map((h) => `<span style="left:${X(h)}%">${String(h % 24).padStart(2, '0')}</span>`).join('')}</div>
  </div>`;
}

// ---------------- Saldo-Verlauf ----------------
function saldoChart(L, now) {
  const today = dayKey(now);
  const pts = [];
  for (let m = mondayOf(CONFIG.startDate); m <= mondayOf(today); m = addDays(m, 7)) {
    const sun = addDays(m, 6);
    pts.push({ wk: isoWeek(m).week, v: saldoAt(sun, S.byDay, S.absences, now) });
  }
  const P = pts.slice(-12);
  const Wd = 320, Hd = 130, pl = 8, pr = 8, pt = 14, pb = 22;
  const vals = P.map((p) => p.v);
  const max = Math.max(60, ...vals), min = Math.min(-60, ...vals);
  const X = (i) => pl + (P.length === 1 ? (Wd - pl - pr) / 2 : i * (Wd - pl - pr) / (P.length - 1));
  const Y = (v) => pt + (max - v) * (Hd - pt - pb) / (max - min);
  const y0 = Y(0);
  const line = P.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  const area = P.length > 1 ? `${line} L${X(P.length - 1).toFixed(1)},${y0.toFixed(1)} L${X(0).toFixed(1)},${y0.toFixed(1)} Z` : '';
  const sel = S.chartSel != null && S.chartSel < P.length ? S.chartSel : P.length - 1;
  const step = Math.ceil(P.length / 6);
  const pts_ = P.map((p, i) => `
    <circle class="c-pt ${p.v < 0 ? 'neg' : 'pos'} ${i === sel ? 'sel' : ''}" cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="${i === sel ? 5 : 4}"/>
    <rect class="c-hit" data-act="pt" data-i="${i}" x="${(X(i) - 14).toFixed(1)}" y="0" width="28" height="${Hd}"/>
    ${i % step === 0 || i === P.length - 1 ? `<text class="c-x" x="${X(i).toFixed(1)}" y="${Hd - 6}" text-anchor="middle">${p.wk}</text>` : ''}`).join('');
  const s = P[sel];
  return `<section class="card chart">
    <div class="chart-head"><span>${L.saldoTrend}</span><b class="${s.v < 0 ? 'neg' : 'pos'}">${L.week} ${s.wk}: ${fmtMin(s.v, true)}</b></div>
    <svg viewBox="0 0 ${Wd} ${Hd}">
      <defs>
        <clipPath id="cpos"><rect x="0" y="0" width="${Wd}" height="${y0.toFixed(1)}"/></clipPath>
        <clipPath id="cneg"><rect x="0" y="${y0.toFixed(1)}" width="${Wd}" height="${(Hd - y0).toFixed(1)}"/></clipPath>
      </defs>
      <line class="c-zero" x1="0" x2="${Wd}" y1="${y0.toFixed(1)}" y2="${y0.toFixed(1)}"/>
      ${area ? `<path class="c-area pos" d="${area}" clip-path="url(#cpos)"/><path class="c-area neg" d="${area}" clip-path="url(#cneg)"/>` : ''}
      ${P.length > 1 ? `<path class="c-line" d="${line}"/>` : ''}
      ${pts_}
    </svg>
    ${P.length < 2 ? `<p class="hint">${L.chartSoon}</p>` : ''}
  </section>`;
}

// ---------------- Monate / Jahre ----------------
const lastOfMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1); };
function viewPeriods(L) {
  const now = new Date(), today = dayKey(now);
  const items = [];
  if (S.archTab === 'months') {
    for (let ym = today.slice(0, 7); ym >= CONFIG.startDate.slice(0, 7);) {
      const st = rangeStats(`${ym}-01`, lastOfMonth(ym), S.byDay, S.absences, now);
      items.push({ key: ym, title: `${L.months[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`, st, saldo: saldoAt(lastOfMonth(ym), S.byDay, S.absences, now) });
      const [y, m] = ym.split('-').map(Number);
      ym = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    }
  } else {
    for (let y = +today.slice(0, 4); y >= +CONFIG.startDate.slice(0, 4); y--) {
      const st = rangeStats(`${y}-01-01`, `${y}-12-31`, S.byDay, S.absences, now);
      items.push({ key: String(y), title: String(y), st, saldo: saldoAt(`${y}-12-31`, S.byDay, S.absences, now) });
    }
  }
  return `<section class="card pad0"><ul class="list">${items.map((it) => `
    <li data-act="rep" data-k="${it.key}">
      <div><b>${it.title}</b><small>${L.actual} ${fmtMin(it.st.ist)} · ${L.target} ${fmtMin(it.st.soll)}${it.st.partial ? ` · ${L.untilToday}` : ''}</small></div>
      <div class="r"><span class="${it.st.diff < 0 ? 'neg' : 'pos'}">${fmtMin(it.st.diff, true)}</span><small>${L.balance} ${fmtMin(it.saldo, true)}</small></div>
      <span class="dl">${ICON.download}</span>
    </li>`).join('')}</ul></section>
  <p class="hint">${L.periodHint}</p>`;
}

async function saveFile(bytes, name, type = 'application/pdf') {
  const file = new File([bytes], name, { type });
  try {
    // Teilen-Dialog nur am Handy (dort klappt "Sichern in Dateien" am besten); am PC direkt herunterladen
    const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
    if (mobile && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function periodPdf(key, D = S, prof = null) {
  if (S.busy) return;
  S.busy = true; render();
  try {
    const now = new Date();
    const { buildMonthPdf, buildYearPdf } = await import('./lib/pdf-report.js');
    const logo = await getLogo();
    let bytes, name;
    // PDF eines Kollegen: nur für die Rechnung kurz mit seinem Profil, die App zeichnet so lange nicht neu
    const build = async () => {
    if (key.length === 7) {
      const st = rangeStats(`${key}-01`, lastOfMonth(key), D.byDay, D.absences, now);
      bytes = await buildMonthPdf(key, st, saldoAt(lastOfMonth(key), D.byDay, D.absences, now), logo, { ...pdfLang(), notes: D.notes || new Map() });   // Notizen von Kollegen sind privat
      name = `${T().fileMonth}_${key}.pdf`;
    } else {
      const months = [];
      for (let m = 1; m <= 12; m++) {
        const ym = `${key}-${String(m).padStart(2, '0')}`;
        months.push({ ym, st: rangeStats(`${ym}-01`, lastOfMonth(ym), D.byDay, D.absences, now), saldo: saldoAt(lastOfMonth(ym), D.byDay, D.absences, now) });
      }
      bytes = await buildYearPdf(+key, months, rangeStats(`${key}-01-01`, `${key}-12-31`, D.byDay, D.absences, now), saldoAt(`${key}-12-31`, D.byDay, D.absences, now), logo, pdfLang());
      name = `${T().fileYear}_${key}.pdf`;
    }
    };
    if (prof) { cfgHold++; try { await withProfile(prof, build); } finally { cfgHold--; } }
    else await build();
    S.busy = false; render();
    await saveFile(bytes, name);
  } catch (e) { S.busy = false; toast(T().pdfError + e.message, true); }
}

// Gespeicherte Blätter immer frisch aus den Daten erstellen – so stimmen Sprache, Layout und Korrekturen immer
async function sheetPdf(kind, key) {
  if (S.busy) return;
  S.busy = true; render();
  try {
    const L = T(), now = new Date(), logo = await getLogo();
    let bytes, name;
    if (kind === 'week') {
      const w = weekStats(key, S.byDay, S.absences, now);
      const { buildWeekPdf } = await import('./lib/pdf.js');
      bytes = await buildWeekPdf(w, saldoThrough(key, S.byDay, S.absences, now), logo, pdfLang());
      name = `${L.fileWeek}_${w.year}-${L.fileKw}${String(w.week).padStart(2, '0')}.pdf`;
    } else {
      const { buildExpensePdf } = await import('./lib/pdf-expense.js');
      bytes = await buildExpensePdf(key, monthItems(key), new Map(), logo, pdfLang());
      name = `${L.fileExp}_${key}.pdf`;
    }
    S.busy = false; render();
    await saveFile(bytes, name);
  } catch (e) { S.busy = false; render(); toast(T().pdfError + (e.message || e), true); }
}

async function download(path, name) {
  if (S.busy) return;
  S.busy = true; render();
  try {
    // immer die aktuelle Fassung holen (kein Zwischenspeicher – Blätter werden überschrieben)
    const { data, error } = await sb.storage.from('reports').createSignedUrl(path, 120);
    if (error) throw error;
    const res = await fetch(`${data.signedUrl}&v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    S.busy = false; render();
    await saveFile(bytes, name || `Arbeitszeitnachweis_${path.split('/').pop()}`);
  } catch (e) { S.busy = false; render(); toast(T().downloadFailed + (e.message || e), true); }
}

let logoCache;
async function getLogo() {
  if (logoCache !== undefined) return logoCache;
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}logo-black.png`);
    logoCache = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { logoCache = null; }
  return logoCache;
}

// Zwischenstand der laufenden Woche: nur herunterladen, nicht im Archiv speichern
async function draftPdf() {
  if (S.busy) return;
  S.busy = true; render();
  try {
    const now = new Date(), today = dayKey(now), m = mondayOf(today);
    const w = weekStats(m, S.byDay, S.absences, now, today);
    const saldo = saldoThrough(m, S.byDay, S.absences, now);
    const stamp = `${T().pdfStand} ${fmtDate(today)}, ${hhmm(now)}`;
    const { buildWeekPdf } = await import('./lib/pdf.js');
    const bytes = await buildWeekPdf(w, saldo, await getLogo(), { draft: true, today, stamp, ...pdfLang() });
    S.busy = false; render();
    await saveFile(bytes, `${T().fileWeek}_${w.year}-${T().fileKw}${String(w.week).padStart(2, '0')}_${T().fileDraft}_${today.slice(8)}-${today.slice(5, 7)}.pdf`);
  } catch (e) { S.busy = false; render(); toast(T().pdfError + e.message, true); }
}

async function generatePdf(monday) {
  S.busy = true; render();
  try {
    await saveWeekPdf(monday);
    await loadReports();
    toast(T().pdfSaved);
  } catch (e) { toast(T().pdfError + e.message, true); }
  S.busy = false; render();
}
// Nach einer Korrektur: gespeicherte Wochen-PDFs ab dieser Woche still neu erstellen (Saldo zieht sich durch)
async function refreshWeekPdfs(day) {
  const m = mondayOf(day);
  const weeks = S.reports.filter((r) => r.week_start >= m).map((r) => r.week_start).sort();
  if (!weeks.length) return false;
  for (const w of weeks) { try { await saveWeekPdf(w); } catch (e) { console.warn('Wochen-PDF', w, e); } }
  await loadReports().catch(() => {});
  return true;
}
async function saveWeekPdf(monday) {
  {
    const now = new Date();
    const w = weekStats(monday, S.byDay, S.absences, now);
    const saldo = saldoThrough(monday, S.byDay, S.absences, now);
    const { buildWeekPdf } = await import('./lib/pdf.js');
    const bytes = await buildWeekPdf(w, saldo, await getLogo(), pdfLang());
    const path = `${S.user.id}/${w.year}-KW${String(w.week).padStart(2, '0')}.pdf`;
    const up = await sb.storage.from('reports').upload(path, new Blob([bytes], { type: 'application/pdf' }), { upsert: true, contentType: 'application/pdf', cacheControl: '0' });
    if (up.error) throw up.error;
    const { error } = await sb.from('weekly_reports').upsert({
      week_start: monday, year: w.year, week: w.week, soll: w.soll, ist: w.ist, diff: w.diff, saldo, pdf_path: path,
      created_at: new Date().toISOString(),
    }, { onConflict: 'user_id,week_start' });
    if (error) throw error;
  }
}

// ---------------- Tageskorrektur ----------------
function openEditor(day) {
  enterAnim = 'sheet';
  const events = S.byDay.get(day) || [];
  if (events.some((e) => e.pending) || !navigator.onLine) return toast(T().offlineEdit, true);
  S.editor = { day, note: S.notes.get(day) || '', rows: events.map((e) => ({ id: e.id, kind: e.kind, time: hhmm(new Date(e.ts)), orig: e })) };
  render();
}

function viewEditor() {
  const ed = S.editor;
  const L = T();
  const opts = (k) => Object.entries(L.kind).map(([v, l]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${l}</option>`).join('');
  return `<div class="modal"><div class="sheet">
    <div class="sheethead"><b>${L.days[weekday(ed.day)]}, ${fmtDate(ed.day)}</b><button class="icon" data-act="edclose">${ICON.close}</button></div>
    ${ed.rows.length ? '' : `<p class="hint">${L.noEntries}</p>`}
    ${(() => { let prev = '', nd = false; return ed.rows.map((r, i) => { if (prev && r.time && r.time < prev) nd = true; prev = r.time || prev; return `<div class="edrow">
      <select data-ed="kind" data-i="${i}">${opts(r.kind)}</select>
      <input type="time" value="${r.time}" data-ed="time" data-i="${i}" />${nd ? `<small class="nextday">${L.nextDay}</small>` : ''}
      <button class="icon del" data-act="edrm" data-i="${i}">${ICON.trash}</button></div>`; }).join(''); })()}
    <button class="btn ghost" data-act="edadd">${L.addEntry}</button>
    <label class="daynote ednote">${ICON.pen}<input data-ednote="1" maxlength="200" autocomplete="off" placeholder="${esc(L.notePh)}" aria-label="${esc(L.noteLabel)}" value="${esc(ed.note || '')}" /></label>
    <p class="hint">${L.manualHint}</p>
    <button class="btn" data-act="edsave" ${S.busy ? 'disabled' : ''}>${L.save}</button>
  </div></div>`;
}

async function saveEditor() {
  const ed = S.editor;
  if (ed.rows.some((r) => !/^\d\d:\d\d$/.test(r.time))) return toast(T().fillTimes, true);
  // Zeiten in Reihenfolge lesen: ist eine Zeit kleiner als die vorherige, liegt sie nach Mitternacht (Folgetag)
  let dayOff = 0, prev = '';
  const rows = ed.rows.map((r) => {
    if (prev && r.time < prev) dayOff = 1;
    prev = r.time;
    const ts = zurichToDate(addDays(ed.day, dayOff), r.time).toISOString();
    // unveränderte Zeit (gleiche Minute): Original mit Sekunden behalten -> nicht als „manuell korrigiert“ markieren
    const same = r.orig && Math.floor(new Date(r.orig.ts).getTime() / 60000) === Math.floor(new Date(ts).getTime() / 60000);
    return { ...r, ts: same ? r.orig.ts : ts };
  }).sort((a, b) => a.ts.localeCompare(b.ts));
  if (validateDay(rows)) return toast(T().badOrder, true);

  S.busy = true; render();
  try {
    const keep = new Set(rows.filter((r) => r.id).map((r) => r.id));
    const removed = (S.byDay.get(ed.day) || []).filter((e) => !keep.has(e.id)).map((e) => e.id);
    if (removed.length) { const { error } = await sb.from('entries').delete().in('id', removed); if (error) throw error; }
    for (const r of rows.filter((r) => r.id)) {
      const changed = r.kind !== r.orig.kind || new Date(r.ts).getTime() !== new Date(r.orig.ts).getTime();
      if (changed) {
        const { error } = await sb.from('entries').update({ kind: r.kind, ts: r.ts, manual: true }).eq('id', r.id);
        if (error) throw error;
      }
    }
    const added = rows.filter((r) => !r.id).map((r) => ({ kind: r.kind, ts: r.ts, manual: true }));
    if (added.length) { const { error } = await sb.from('entries').insert(added); if (error) throw error; }
    if (!(await saveNote(ed.day, ed.note))) throw new Error(T().noteLabel);
    S.editor = null;
    await loadEntries();
    toast(T().saved);
    refreshWeekPdfs(ed.day);
  } catch (e) { toast(T().error + e.message, true); }
  S.busy = false; render();
}

// ---------------- Ferienkalender ----------------
const ABS_CYCLE = [undefined, 'ferien', 'ferien_halb', 'krank', 'kompensation'];

function viewDrawer() {
  const y = S.calYear, mo = S.calMonth;
  const first = `${y}-${String(mo + 1).padStart(2, '0')}-01`;
  const start = mondayOf(first);
  const today = dayKey(new Date());
  const L = T();
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const inMonth = +d.slice(5, 7) === mo + 1;
    if (!inMonth && i >= 35) break;
    const wd = weekday(d);
    const hol = holidayName(d);
    const a = S.absences.get(d);
    // Heatmap: Farbton nach Arbeitszeit (gelb wenig -> grün Soll -> rot viel Überzeit)
    let heat = '';
    if (inMonth && d <= today && S.byDay.get(d)) {
      const r = dayRecord(d, S.byDay, S.absences);
      if (r.total > 0) {
        const ref = r.soll || CONFIG.sollDayMin;
        const q = r.total / ref;
        const h = q <= 1 ? 38 + 102 * q : Math.max(0, 140 - 280 * (q - 1));
        heat = `style="--h:${Math.round(h)}" data-min="${fmtMin(r.total)}"`;
      }
    }
    const cls = ['cd', inMonth ? '' : 'out', wd >= 5 ? 'we' : '', hol ? 'hol' : '', a ? 'a-' + a : '', d === today ? 'today' : '', heat ? 'heat' : ''].join(' ');
    const clickable = inMonth && wd < 5 && !hol;
    cells += `<div class="${cls}" ${heat} ${clickable ? `data-act="abs" data-day="${d}"` : ''} title="${esc(label(hol) || '')}">
      <span>${+d.slice(8)}</span>${a && inMonth ? `<i>${L.absShort[a]}</i>` : hol && inMonth ? `<i>${L.absShort.hol}</i>` : ''}</div>`;
  }
  const yearCount = [...S.absences.entries()].filter(([d]) => d.startsWith(String(y)))
    .reduce((s, [, k]) => s + (k === 'ferien' ? 1 : k === 'ferien_halb' ? 0.5 : 0), 0);
  const canPrev = y > CONFIG.calendarFrom || mo > 0;
  const canNext = y < CONFIG.calendarTo || mo < 11;
  return `<div class="drawer-bg" data-act="drawer"></div>
  <aside class="drawer">
    <div class="sheethead"><b>${L.absTitle}</b><button class="icon" data-act="drawer">${ICON.close}</button></div>
    <div class="weeknav">
      <button class="icon" data-act="cprev" ${canPrev ? '' : 'disabled'}>${ICON.prev}</button>
      <div><b>${L.months[mo]} ${y}</b></div>
      <button class="icon" data-act="cnext" ${canNext ? '' : 'disabled'}>${ICON.next}</button>
    </div>
    <div class="cal">${L.daysShort.map((d) => `<div class="ch">${d}</div>`).join('')}${cells}</div>
    <div class="legend"><span><i class="a-ferien">${L.absShort.ferien}</i> ${L.absF}</span><span><i class="a-ferien_halb">½</i> ${L.absH}</span><span><i class="a-krank">${L.absShort.krank}</i> ${L.absK}</span><span><i class="a-kompensation">${L.absShort.kompensation}</i> ${L.absC}</span><span><i class="hol">${L.absShort.hol}</i> ${L.absFT}</span></div>
    <div class="heat-legend"><span>${L.heatLow}</span><i></i><span>${L.heatHigh}</span></div>
    <p class="hint">${L.absHint}</p>
    ${vacBlock(L, y)}
  </aside>`;
}

function vacBlock(L, y) {
  const v = vacationAccount(y, S.absences);
  const n = (x) => String(x).replace('.', ',');
  const cell = (k, x, cls = '') => `<div class="${cls}"><span>${k}</span><b>${n(x)}</b></div>`;
  const [sy] = CONFIG.employmentStart.split('-').map(Number);
  return `<div class="vac">
    <div class="vac-head"><b>${L.vacAcc} ${y}</b></div>
    <div class="vac-grid">${cell(L.vacEnt, v.entitlement)}${cell(L.vacTaken, v.taken)}${cell(L.vacPlanned, v.planned)}${cell(L.vacLeft, v.left, v.left < 0 ? 'neg' : 'pos')}</div>
    <i class="vac-bar"><span style="width:${Math.min(100, v.entitlement ? (v.used / v.entitlement) * 100 : 0)}%"></span></i>
    ${y === sy ? `<p class="hint">${L.vacProRata(y)}</p>` : ''}
    ${v.closure ? `<p class="hint">${L.vacClosure(v.closure)}</p>` : ''}
  </div>`;
}

async function toggleAbsence(day) {
  const cur = S.absences.get(day);
  const next = ABS_CYCLE[(ABS_CYCLE.indexOf(cur) + 1) % ABS_CYCLE.length];
  // optimistisch
  if (next) S.absences.set(day, next); else S.absences.delete(day);
  render();
  const res = next
    ? await sb.from('absences').upsert({ day, kind: next }, { onConflict: 'user_id,day' })
    : await sb.from('absences').delete().eq('user_id', S.user.id).eq('day', day);
  if (res.error) { toast(T().error + res.error.message, true); await loadAbsences(); render(); return; }
  clearTimeout(toggleAbsence.t);   // mehrmals tippen (Ferien -> ½ -> Krank): erst danach PDFs erneuern
  toggleAbsence.from = toggleAbsence.from && toggleAbsence.from < day ? toggleAbsence.from : day;
  toggleAbsence.t = setTimeout(() => { const d = toggleAbsence.from; toggleAbsence.from = null; refreshWeekPdfs(d); }, 4000);
}

// ---------------- Login ----------------
function loginDial(v = '') {
  // Zifferblatt einer Stempeluhr: 60 Striche = Sekunden, Bogen läuft live mit, Mitte = Uhrzeit
  const now = new Date();
  const sec = now.getSeconds() + now.getMilliseconds() / 1000;
  const R = 92, C = 2 * Math.PI * R;
  let ticks = '';
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * 2 * Math.PI, big = i % 5 === 0;
    const r1 = big ? 104 : 107, r2 = 112;
    ticks += `<line data-i="${i}" class="${big ? 'tk tk-h' : 'tk'} ${i <= Math.floor(sec) ? 'past' : ''}" x1="${(120 + r1 * Math.sin(a)).toFixed(1)}" y1="${(120 - r1 * Math.cos(a)).toFixed(1)}" x2="${(120 + r2 * Math.sin(a)).toFixed(1)}" y2="${(120 - r2 * Math.cos(a)).toFixed(1)}"/>`;
  }
  if (v === 'mini') return `<span class="hclock" aria-hidden="true"><span class="dial dial-mini" data-v="mini"><svg viewBox="0 0 240 240">${ticks}
    <circle class="d-track" cx="120" cy="120" r="${R}"/>
    <circle class="d-arc" cx="120" cy="120" r="${R}" style="--c:${C.toFixed(1)};animation-delay:-${sec.toFixed(2)}s" transform="rotate(-90 120 120)"/>
    <g class="d-dot" style="animation-delay:-${sec.toFixed(2)}s"><circle cx="120" cy="28" r="14"/></g></svg></span><span class="dial-time">${hhmm(now)}</span></span>`;
  return `<div class="dial ${v ? `dial-${v}` : ''}" data-v="${v}" aria-hidden="true"><svg viewBox="0 0 240 240">${ticks}
    <circle class="d-track" cx="120" cy="120" r="${R}"/>
    <circle class="d-arc" cx="120" cy="120" r="${R}" style="--c:${C.toFixed(1)};animation-delay:-${sec.toFixed(2)}s" transform="rotate(-90 120 120)"/>
    <g class="d-dot" style="animation-delay:-${sec.toFixed(2)}s"><circle cx="120" cy="28" r="4.5"/></g></svg>
    <div class="dial-in"><span class="dial-time">${hhmm(now)}</span>
    <span class="dial-date">${now.toLocaleDateString(prefs.lang === 'fr' ? 'fr-CH' : 'de-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Zurich' })}</span></div></div>`;
}
// Login-Uhr jede Sekunde nachführen, ohne die Eingaben anzufassen
function tickDial() {
  const tod = timeOfDay();
  if (document.documentElement.dataset.tod !== tod) document.documentElement.dataset.tod = tod;
  const now = new Date(), sec = now.getSeconds();
  app.querySelectorAll('.dial').forEach((d) => {
    const v = d.dataset.v || '';
    const box = v === 'mini' ? d.closest('.hclock') : d;
    if (sec === 0) { box.outerHTML = loginDial(v); return; }   // neue Minute: Bogen sauber neu starten
    d.querySelectorAll('.tk').forEach((l) => l.classList.toggle('past', +l.dataset.i <= sec));
    const t = box.querySelector('.dial-time');
    if (t && t.textContent !== hhmm(now)) t.textContent = hhmm(now);
  });
}

function viewLogin() {
  const L = T();
  return `<div class="login-wrap">
    <img class="login-logo" src="${import.meta.env.BASE_URL}logo.png" alt="Net Powersafe SA" />
    ${loginDial()}
    <form class="login" id="login" novalidate>
      <h1>${L.appName}</h1>
      <label class="fld"><span>${L.email}</span><input type="email" name="email" autocomplete="username" inputmode="email" required /></label>
      <label class="fld"><span>${L.password}</span><span class="pw"><input type="password" name="pw" autocomplete="current-password" required />
        <button type="button" class="pw-eye" data-act="pweye" aria-label="${L.showPw}">${ICON.eye}</button></span></label>
      <button class="btn login-btn" ${S.busy ? 'disabled' : ''}>${S.busy ? L.loggingIn : L.login}</button>
      ${S.loginErr ? `<p class="login-err">${esc(S.loginErr)}</p>` : ''}
    </form>
  </div>`;
}

// ---------------- Einstellungen ----------------
function prefsControls() {
  const L = T();
  const seg = (k, vals, lab) => `<div class="seg ${vals.length > 2 ? `seg${vals.length}` : ''}" data-seg="${k}"><span class="ind"></span>${vals.map((v) =>
    `<button type="button" class="${prefs[k] === v ? 'on' : ''}" data-act="pref" data-k="${k}" data-v="${v}">${lab(v)}</button>`).join('')}</div>`;
  return `<div class="prefs">
    <span class="plabel">${L.language}</span>
    ${seg('lang', ['de', 'fr'], (v) => v.toUpperCase())}
    ${S.user ? `${CONFIG.hourlyRate > 0 ? `<span class="plabel">${L.money}</span>` : ''}
    ${CONFIG.hourlyRate > 0 ? seg('money', ['time', 'chf'], (v) => (v === 'chf' ? `${L.moneyChf} (${CONFIG.hourlyRate.toFixed(2)})` : L.moneyTime)) : ''}
    <span class="plabel">${L.gauge}</span>
    ${seg('gauge', ['ring', 'glas', 'zeit', 'schlicht'], (v) => L.gauges[v])}` : ''}
    ${S.user ? `<span class="plabel">${L.reminder}</span>
    <button type="button" class="toggle ${S.pushOn ? 'on' : ''}" data-act="push" ${S.busy ? 'disabled' : ''}>
      <span>${L.reminderText}</span><i></i></button>
    ${S.pushHint ? `<p class="hint">${esc(S.pushHint)}</p>` : ''}
    ${S.bioAvail ? `<span class="plabel">${L.bioTitle}</span>
    <button type="button" class="toggle ${lockId() ? 'on' : ''}" data-act="bio" ${S.busy ? 'disabled' : ''}>
      <span>${L.bioText}</span><i></i></button>
    ${S.bioHint ? `<p class="hint">${esc(S.bioHint)}</p>` : ''}` : ''}` : ''}
  </div>`;
}

function viewSettings() {
  const G = legalText(prefs.lang);
  if (S.settings === 'legal') return `<div class="modal" data-act="setclose"><div class="sheet legal" data-stop="1">
    <div class="sheethead"><button class="icon" data-act="legalback" aria-label="${prefs.lang === 'fr' ? 'Retour' : 'Zurück'}">${ICON.prev}</button><b>${G.title}</b><button class="icon" data-act="setclose">${ICON.close}</button></div>
    <p class="legal-intro">${esc(G.intro)}</p>
    ${G.sections.map(([t, ps]) => `<details><summary>${esc(t)}</summary>${ps.map((x) => `<p>${esc(x)}</p>`).join('')}</details>`).join('')}
    <span class="plabel">${G.sources}</span>
    <div class="legal-links">${G.links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)}</a>`).join('')}</div>
  </div></div>`;
  if (S.settings === 'admin') return viewAdmin();
  if (S.settings === 'admuser') return viewAdmUser();
  if (S.settings === 'auto') {
    const L = T(), base = location.origin + location.pathname;
    const link = (k, u) => `<div class="autolink"><span>${k}</span><code>${esc(u)}</code><button type="button" class="btn ghost" data-act="copylink" data-url="${esc(u)}">⧉</button></div>`;
    return `<div class="modal" data-act="setclose"><div class="sheet legal" data-stop="1">
    <div class="sheethead"><button class="icon" data-act="legalback" aria-label="${prefs.lang === 'fr' ? 'Retour' : 'Zurück'}">${ICON.prev}</button><b>${L.autoTitle}</b><button class="icon" data-act="setclose">${ICON.close}</button></div>
    <ol class="steps">${L.autoSteps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    ${link(L.autoIn, base + '#ein')}${link(L.autoOut, base + '#aus')}
  </div></div>`;
  }
  return `<div class="modal" data-act="setclose"><div class="sheet" data-stop="1">
    <div class="sheethead"><b>${T().settings}</b><button class="icon" data-act="setclose">${ICON.close}</button></div>
    ${prefsControls()}
    ${backupSupported() ? (() => { const L = T(), b = S.backup; return `<div class="prefs"><span class="plabel">${L.bkTitle}</span>
      <div class="bk-box"><span>${b?.dir ? L.bkFolder(esc(b.name)) : L.bkHint}</span>${b?.dir ? `<small>${b.last ? L.bkLast(fmtDate(dayKey(new Date(b.last)))) : L.bkNever}</small>` : ''}
      <div class="bk-btns">${b?.dir ? `<button type="button" class="btn" data-act="backup" ${S.busy ? 'disabled' : ''}>${L.bkNow}</button>` : ''}
      <button type="button" class="btn ghost" data-act="bkfolder">${L.bkChoose}</button></div></div></div>`; })() : ''}
    ${viewProfileBox()}
    ${S.profile?.is_admin ? `<div class="prefs"><span class="plabel">${T().admTitle}</span>
    <button type="button" class="toggle navrow" data-act="admin"><span>${T().admRow}</span>${ICON.next}</button></div>` : ''}
    <div class="prefs"><span class="plabel">${T().autoTitle}</span>
    <button type="button" class="toggle navrow" data-act="auto"><span>${T().autoRow}</span>${ICON.next}</button></div>
    <div class="prefs"><span class="plabel">${G.title}</span>
    <button type="button" class="toggle navrow" data-act="legal"><span>${G.rowText}</span>${ICON.next}</button></div>
  </div></div>`;
}

// Datumsfeld: echtes iOS-Datumsfeld (unsichtbarer Text) + eigene Anzeige darüber -> sieht überall gleich aus
const dateIn = (attrs, val) => `<span class="datebox"><input type="date" ${attrs} value="${esc(val || '')}" /><span class="dv">${val ? fmtDate(val) : '–'}</span></span>`;

// ---------------- Konto: Passwort beim ersten Anmelden ----------------
function viewSetPw() {
  const L = T();
  return `<div class="login-wrap">
    <img class="login-logo" src="${import.meta.env.BASE_URL}logo.png" alt="Net Powersafe SA" />
    <form class="login" id="setpw" novalidate>
      <h1>${L.pwNewTitle}</h1>
      <p class="pw-info">${L.pwNewInfo(esc(S.user?.email || ''))}</p>
      <label class="fld"><span>${L.pwNew}</span><span class="pw"><input type="password" name="pw1" autocomplete="new-password" minlength="8" required />
        <button type="button" class="pw-eye" data-act="pweye" aria-label="${L.showPw}">${ICON.eye}</button></span></label>
      <label class="fld"><span>${L.pwRepeat}</span><input type="password" name="pw2" autocomplete="new-password" minlength="8" required /></label>
      <button class="btn login-btn" ${S.busy ? 'disabled' : ''}>${L.pwSave}</button>
      ${S.loginErr ? `<p class="login-err">${esc(S.loginErr)}</p>` : ''}
      <button type="button" class="link" data-act="logout">${L.logout}</button>
    </form>
  </div>`;
}
async function submitNewPw(f) {
  const L = T(), a = String(f.get('pw1') || ''), b = String(f.get('pw2') || '');
  S.loginErr = a.length < 8 ? L.pwShort : a !== b ? L.pwMismatch : null;
  if (S.loginErr) return render();
  S.busy = true; render();
  try {
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) throw error;
    const r = await sb.rpc('finish_setup');
    if (r.error) throw r.error;
    await loadProfile();
    S.busy = false; S.loginErr = null;
    await loadAll();
    toast(L.pwSaved);
  } catch (e) {
    S.busy = false;
    S.loginErr = /different|same/i.test(e.message || '') ? L.pwSame : L.error + (e.message || e);
    render();
  }
}

// ---------------- Profil (eigene Angaben) ----------------
function viewProfileBox() {
  const L = T(), p = S.profile;
  if (!p) return '';
  const on = CONFIG.tracking !== false;
  return `<div class="prefs"><span class="plabel">${L.profTitle}</span>
    <button type="button" class="toggle ${on ? 'on' : ''}" data-act="tracking" ${S.busy ? 'disabled' : ''}><span>${L.trackLabel}</span><i></i></button>
    <p class="hint">${on ? L.trackOnHint(fmtDate(CONFIG.startDate)) : L.trackOffHint}</p>
    <label class="fld"><span>${L.profName}</span><input data-prof="name" maxlength="60" value="${esc(p.name || '')}" /></label>
    ${p.is_admin ? `<div class="exp-grid">
      <label class="fld"><span>${L.profVac}</span><input data-prof="vacation_days" inputmode="decimal" value="${esc(String(Number(p.vacation_days ?? 20)))}" /></label>
      <label class="fld"><span>${L.profEntry}</span>${dateIn('data-prof="employment_start"', p.employment_start)}</label>
    </div>` : `<div class="exp-grid">
      <label class="fld"><span>${L.profVac}</span><input value="${esc(String(Number(p.vacation_days ?? 20)).replace('.', ','))}" disabled /></label>
      <label class="fld"><span>${L.profEntry}</span><input value="${p.employment_start ? fmtDate(p.employment_start) : '–'}" disabled /></label>
    </div><p class="hint">${L.profAdminOnly}</p>`}
    ${on ? `<p class="hint">${L.profStart(fmtDate(CONFIG.startDate))}</p>` : ''}</div>`;
}
// Zeiterfassung ein/aus: ein = zählt ab heute (bzw. ab Zählbeginn), aus = nichts zählt
async function toggleTracking(btn, userId = S.user.id, prof = S.profile) {
  const L = T();
  const on = prof && 'tracking_since' in prof ? !!prof.tracking_since : true;
  if (on && !btn.dataset.sure) { btn.dataset.sure = '1'; btn.querySelector('span').textContent = L.trackOffSure; return; }
  const val = on ? null : dayKey(new Date());
  const { data, error } = await sb.from('profiles').update({ tracking_since: val }).eq('user_id', userId).select().maybeSingle();
  if (error || !data) return toast(L.error + (error?.message || '–'), true);
  Object.assign(prof, data);
  if (userId === S.user.id) { await loadProfile().catch(() => {}); saveCache(); }
  toast(L.profSaved);
  render();
}
// Admin: Ferientage / Eintritt eines Kollegen
async function saveAdmField(k, v) {
  const L = T(), u = S.admSel?.profile;
  if (!u) return;
  let val = String(v).trim();
  if (k === 'vacation_days') { val = Number(val.replace(',', '.')); if (!(val >= 0 && val <= 60)) return toast(L.profBad, true); }
  if (k === 'employment_start' && !val) val = null;
  const { data, error } = await sb.from('profiles').update({ [k]: val }).eq('user_id', u.user_id).select().maybeSingle();
  if (error || !data) return toast(L.error + (error?.message || '–'), true);
  Object.assign(u, data);
  if (u.user_id === S.user.id) await loadProfile().catch(() => {});
  toast(L.profSaved);
  render();
}
async function admToggle(btn) {
  const L = T(), u = (S.admUsers || []).find((x) => x.user_id === btn.dataset.id);
  if (!u) return;
  if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = L.admResetSure; return; }
  S.busy = true; render();
  try { await admCall({ action: u.disabled ? 'enable' : 'disable', user_id: u.user_id }); }
  catch (e) { toast(L.error + e.message, true); }
  S.busy = false;
  await loadAdmUsers();
  render();
}
async function saveProfileField(k, v) {
  const L = T();
  let val = v.trim();
  if (k === 'vacation_days') { val = Number(val.replace(',', '.')); if (!(val >= 0 && val <= 60)) return toast(L.profBad, true); }
  if (k === 'name' && !val) return toast(L.profBad, true);
  if (k === 'employment_start' && !val) val = null;
  const { error } = await sb.from('profiles').update({ [k]: val }).eq('user_id', S.user.id);
  if (error) return toast(L.error + error.message, true);
  await loadProfile().catch(() => {});
  toast(L.profSaved);
  render();
}

// ---------------- Admin: Benutzer verwalten ----------------
async function admCall(body) {
  const { data, error } = await sb.functions.invoke('admin', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* egal */ }
    throw new Error(msg);
  }
  return data;
}
async function loadAdmUsers() {
  const { data, error } = await sb.from('profiles').select('*').order('name');
  if (error) { toast(T().error + error.message, true); return; }
  S.admUsers = data;
  if (S.settings === 'admin') render();
}
function viewAdmin() {
  const L = T(), us = S.admUsers || [];
  const back = `<div class="sheethead"><button class="icon" data-act="legalback" aria-label="${L.back}">${ICON.prev}</button><b>${L.admTitle}</b><button class="icon" data-act="setclose">${ICON.close}</button></div>`;
  const neu = S.admNew;
  return `<div class="modal" data-act="setclose"><div class="sheet legal adm" data-stop="1">${back}
    ${neu ? `<div class="adm-new"><b>${L.admNewTitle}</b><p class="hint">${L.admNewHint}</p>
      ${neu.map((x) => `<div class="adm-pw ${x.error ? 'err' : ''}"><span>${esc(x.email)}</span>${x.error ? `<small>${esc(x.error)}</small>` : `<code>${esc(x.password)}</code>`}</div>`).join('')}
      <div class="bk-btns"><button type="button" class="btn ghost" data-act="admcopy" data-txt="${esc(neu.filter((x) => x.password).map((x) => `${x.email}  ${x.password}`).join('\n'))}">${L.admCopy}</button>
      <button type="button" class="btn" data-act="admdone">${L.admDone}</button></div></div>` : `
    <span class="plabel">${L.admAdd}</span>
    <textarea data-adm="emails" rows="3" placeholder="vorname.name@netpowersafe.ch" autocapitalize="off" autocomplete="off" spellcheck="false">${esc(S.admEmails || '')}</textarea>
    <p class="hint">${L.admAddHint}</p>
    <button type="button" class="btn" data-act="admcreate" ${S.busy ? 'disabled' : ''}>${L.admCreate}</button>`}
    <span class="plabel">${L.admUsers(us.length)}</span>
    ${S.admUsers ? `<div class="adm-list">${us.map((u) => `<div class="adm-u">
      <div><b>${esc(u.name || u.email)}${u.is_admin ? ' <em>Admin</em>' : ''}</b><small>${esc(u.email)}</small>
      <small>${u.disabled ? L.admDisabled : u.must_change ? L.admPending : ('tracking_since' in u && !u.tracking_since) ? L.admTrackOff : u.start_date ? L.admSince(fmtDate(u.tracking_since && u.tracking_since > u.start_date ? u.tracking_since : u.start_date)) : ''}</small></div>
      <div class="adm-b">${u.start_date ? `<button type="button" class="btn ghost" data-act="admview" data-id="${u.user_id}">${L.admTimes}</button>` : ''}
      ${u.user_id !== S.user.id && !u.disabled ? `<button type="button" class="link" data-act="admreset" data-id="${u.user_id}">${L.admReset}</button>` : ''}
      ${u.user_id !== S.user.id ? `<button type="button" class="link" data-act="admtoggle" data-id="${u.user_id}">${u.disabled ? L.admEnable : L.admDisable}</button>` : ''}</div>
    </div>`).join('')}</div>` : `<p class="hint"><i class="spin"></i></p>`}
  </div></div>`;
}
async function admCreate() {
  const L = T();
  const emails = [...new Set(String(S.admEmails || '').toLowerCase().split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
  if (!emails.length) return toast(L.admNoMail, true);
  const bad = emails.filter((m) => !/^[^@\s]+@netpowersafe\.ch$/.test(m));
  if (bad.length) return toast(L.admDomain(bad.join(', ')), true);
  S.busy = true; render();
  try {
    const r = await admCall({ action: 'create', emails });
    S.admNew = r.results; S.admEmails = '';
  } catch (e) { toast(L.error + e.message, true); }
  S.busy = false;
  await loadAdmUsers();
  render();
}
async function admReset(btn) {
  const L = T();
  if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = L.admResetSure; return; }
  S.busy = true; render();
  try {
    const r = await admCall({ action: 'reset', user_id: btn.dataset.id });
    S.admNew = [r];
  } catch (e) { toast(L.error + e.message, true); }
  S.busy = false;
  await loadAdmUsers();
  render();
}
async function admView(id) {
  const u = (S.admUsers || []).find((x) => x.user_id === id);
  if (!u) return;
  S.admSel = { profile: u, loading: true }; S.settings = 'admuser'; render();
  try {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('entries').select('id,kind,ts,manual').eq('user_id', id).order('ts').range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    const ab = await sb.from('absences').select('day,kind').eq('user_id', id);
    if (ab.error) throw ab.error;
    if (S.admSel?.profile !== u) return;
    S.admSel = { profile: u, byDay: groupByDay(all), absences: new Map(ab.data.map((a) => [a.day, a.kind])) };
  } catch (e) { toast(T().error + e.message, true); S.admSel = null; S.settings = 'admin'; }
  render();
}
function viewAdmUser() {
  const L = T(), x = S.admSel, u = x?.profile;
  const head = `<div class="sheethead"><button class="icon" data-act="admback" aria-label="${L.back}">${ICON.prev}</button><b>${esc(u?.name || '')}</b><button class="icon" data-act="setclose">${ICON.close}</button></div>`;
  if (!x || x.loading) return `<div class="modal" data-act="setclose"><div class="sheet legal adm" data-stop="1">${head}<p class="hint"><i class="spin"></i></p></div></div>`;
  const now = new Date(), today = dayKey(now), ym = today.slice(0, 7);
  const prevYm = dayKey(new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 2, 15))).slice(0, 7);
  const body = withProfileSync(u, () => {
    const st = dayStats(x.byDay.get(today) || [], true, now);
    const evs = x.byDay.get(today) || [];
    const first = evs.find((e) => e.kind === 'in');
    const status = st.state === 'break' ? L.admStBreak : st.open ? L.admStIn(first ? hhmm(new Date(first.ts)) : '') : st.total ? L.admStOut(fmtMin(st.total)) : L.admStNone;
    const w = weekStats(mondayOf(today), x.byDay, x.absences, now);
    const saldo = saldoAt(addDays(today, -1), x.byDay, x.absences, now);
    const vac = vacationAccount(+today.slice(0, 4), x.absences);
    const rows = [];
    for (let d = today; rows.length < 14 && d >= CONFIG.startDate; d = addDays(d, -1)) {
      const r = dayRecord(d, x.byDay, x.absences, now);
      if (!r.in && !r.credit) continue;
      rows.push(`<tr><td>${fmtDate(d).slice(0, 6)}</td><td>${r.in ? hhmm(r.in) : esc(r.label || '')}</td><td>${r.out ? hhmm(r.out) : r.open ? '…' : ''}</td><td>${fmtMin(r.dayTotal || 0)}</td></tr>`);
    }
    return `<div class="adm-stat">
      <div><span>${L.admToday}</span><b>${status}</b></div>
      <div><span>${L.admWeek}</span><b>${fmtMin(w.ist)} / ${fmtMin(w.soll)}</b></div>
      <div><span>${L.balanceTotal}</span><b class="${saldo < 0 ? 'neg' : 'pos'}">${fmtMin(saldo, true)}</b></div>
      <div><span>${L.admVac}</span><b>${String(vac.left).replace('.', ',')} / ${String(vac.entitlement).replace('.', ',')}</b></div>
    </div>
    <span class="plabel">${L.admSet}</span>
    <button type="button" class="toggle ${'tracking_since' in u && !u.tracking_since ? '' : 'on'}" data-act="admtrack"><span>${L.trackLabel}</span><i></i></button>
    <div class="exp-grid">
      <label class="fld"><span>${L.profVac}</span><input data-admprof="vacation_days" inputmode="decimal" value="${esc(String(Number(u.vacation_days ?? 20)))}" /></label>
      <label class="fld"><span>${L.profEntry}</span>${dateIn('data-admprof="employment_start"', u.employment_start)}</label>
    </div>
    <span class="plabel">${L.admLast}</span>
    ${rows.length ? `<table class="adm-t"><thead><tr><th>${L.admDate}</th><th>${L.admIn}</th><th>${L.admOut}</th><th>${L.admTotal}</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : `<p class="hint">${L.admNoData}</p>`}
    <p class="hint">${L.since(fmtDate(CONFIG.startDate))}</p>`;
  });
  return `<div class="modal" data-act="setclose"><div class="sheet legal adm" data-stop="1">${head}${body}
    <div class="bk-btns"><button type="button" class="btn ghost" data-act="admpdf" data-ym="${prevYm}" ${S.busy ? 'disabled' : ''}>${L.admPdf(monthLabel(prevYm))}</button>
    <button type="button" class="btn ghost" data-act="admpdf" data-ym="${ym}" ${S.busy ? 'disabled' : ''}>${L.admPdf(monthLabel(ym))}</button></div>
  </div></div>`;
}
async function admPdf(ym) {
  const x = S.admSel;
  if (!x?.byDay) return;
  await periodPdf(ym, x, x.profile);
}

// ---------------- Spesen ----------------
async function loadExpenses() {
  const [ex, rep_] = await Promise.all([
    sb.from('expenses').select('*').eq('user_id', S.user.id).order('day', { ascending: false }).order('created_at', { ascending: false }),
    sb.from('expense_reports').select('*').eq('user_id', S.user.id).order('month', { ascending: false }),
  ]);
  if (ex.error) throw ex.error;
  S.expenses = ex.data;
  S.expReports = rep_.data || [];
  const missing = S.expenses.map((x) => x.photo_path).filter((p) => p && !S.thumbs[p]);
  if (missing.length) {
    const { data } = await sb.storage.from('receipts').createSignedUrls(missing, 6 * 3600);
    for (const d of data || []) if (d.signedUrl) S.thumbs[d.path] = d.signedUrl;
  }
  if (S.view === 'expenses' && !S.exp) render();
  fixStaleSheets();
}

// Spesenblätter prüfen: stimmen Summe/Anzahl nicht (z. B. Änderung vor diesem Update), sofort neu erstellen
let fixingSheets = false;
const fixedSheets = new Set();   // pro Sitzung jeden Monat höchstens einmal neu erstellen
const SHEET_LAYOUT = '2026-10-26T06:30:00Z';   // Blätter, die vorher erstellt wurden, bekommen das neue Layout
async function fixStaleSheets() {
  if (fixingSheets || !S.user) return;
  const cur = dayKey(new Date()).slice(0, 7);
  const months = new Set([...S.expenses.map((x) => x.day.slice(0, 7)), ...S.expReports.map((r) => r.month)]);
  const stale = [...months].filter((ym) => {
    const rep = S.expReports.find((r) => r.month === ym);
    const items = S.expenses.filter((x) => x.day.startsWith(ym));
    if (!rep) return ym < cur && items.length > 0;
    return Math.abs(Number(rep.total) - expenseTotals(items).total) > 0.004 || Number(rep.count) !== items.length
      || new Date(rep.created_at) < new Date(SHEET_LAYOUT);   // altes Layout (z. B. mit Unterschriften) -> neu erstellen
  }).filter((ym) => !fixedSheets.has(ym));
  stale.forEach((ym) => fixedSheets.add(ym));
  if (!stale.length) return;
  fixingSheets = true;
  try { await refreshSheets(stale.map((ym) => `${ym}-01`)); } finally { fixingSheets = false; }
}

// Rück-Zusatz der Strecke in der App-Sprache anzeigen
const routeLabel = (r) => cleanRoute(r).replace(/\s*(und zurück|aller-retour)$/i, () => ` ${T().expRetSuffix}`);
const monthLabel = (ym) => `${T().months[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;

function viewExpenses() {
  const L = T();
  const ym = S.expMonth;
  const items = S.expenses.filter((x) => x.day.startsWith(ym));
  const tot = expenseTotals(items);
  const lwd = lastWorkday(ym, (d) => !!holidayName(d));
  const today = dayKey(new Date());
  const rep = S.expReports.find((r) => r.month === ym);
  const curYm = today.slice(0, 7);
  const sub = rep ? L.expSheetDone(fmtDate(rep.created_at.slice(0, 10)))
    : ym === curYm ? L.expSheetOn(fmtDate(lwd)) : ym < curYm ? (items.length ? L.expSheetSoon : '') : '';
  const cats = CATEGORIES.filter((c) => tot.byCat[c] > 0);
  return `
  <div class="bandhead"><div class="weeknav">
    <button class="icon" data-act="expprev">${ICON.prev}</button>
    <div><b>${monthLabel(ym)}</b><small>${L.expCount(items.length)}</small></div>
    <button class="icon" data-act="expnext" ${ym >= curYm ? 'disabled' : ''}>${ICON.next}</button>
  </div></div>
  <section class="card exp-sum">
    <div class="exp-total"><span>CHF</span>${fmtChf(tot.total)}</div>
    ${sub ? `<p class="exp-sub">${sub}</p>` : ''}
    ${cats.length > 1 ? `<div class="exp-cats">${cats.map((c) => `<span class="cat-${c}"><i></i>${L.cat[c]} ${fmtChf(tot.byCat[c])}</span>`).join('')}</div>` : ''}
  </section>
  <label class="big go cam">${ICON.camera}<span>${L.expPhoto}</span><input type="file" accept="image/*" capture="environment" data-exp-file hidden /></label>
  <div class="exp-alt">
    <label class="link exp-pick">${ICON.image}<span>${L.expPickShort}</span><input type="file" accept="image/*" data-exp-file hidden /></label>
    <button class="link exp-pick" data-act="expkm">${ICON.car}<span>${L.expKm}</span></button>
    <button class="link exp-pick" data-act="expmanual">${ICON.pen}<span>${L.expManual}</span></button>
  </div>
  ${items.length ? `<section class="card pad0"><ul class="list exp-list">${items.map((x) => `
    <li data-act="expopen" data-id="${x.id}">
      <span class="thumb ${x.category === 'km' ? 'cat-km' : ''}">${x.category === 'km' ? ICON.car : x.photo_path && S.thumbs[x.photo_path] ? `<img src="${esc(S.thumbs[x.photo_path])}" alt="" loading="lazy" />` : x.photo_path ? ICON.camera : ICON.pen}</span>
      <div><b>${esc((x.category === 'km' ? routeLabel(x.route) : '') || x.note || L.cat[x.category])}</b><small><i class="dot cat-${x.category}"></i>${x.category === 'km' ? `${String(Number(x.km)).replace('.', ',')} km` : L.cat[x.category]} · ${fmtDate(x.day)}</small></div>
      <div class="r"><b>${fmtChf(x.amount)}</b>${x.currency && x.currency !== 'CHF' ? `<small>${x.currency} ${fmtChf(x.amount_orig)}</small>` : ''}</div>
    </li>`).join('')}</ul></section>` : `<p class="hint center-t">${L.expEmpty}</p>`}
  ${items.length ? `<div class="exp-btns"><button class="btn ghost" data-act="expdraft" ${S.busy ? 'disabled' : ''}>${L.expDraft}</button>
    ${items.some((x) => x.photo_path) ? `<button class="btn ghost" data-act="expphotos" ${S.busy ? 'disabled' : ''}>${ICON.image}<span>${L.expPhotos}</span></button>` : ''}</div>` : ''}
  ${S.expReports.length ? `<h3 class="exp-h">${L.expSheets}</h3><section class="card pad0"><ul class="list">${S.expReports.map((r) => `
    <li data-act="sheet" data-kind="exp" data-key="${r.month}">
      <div><b>${monthLabel(r.month)}</b><small>${L.expCount(r.count)}</small></div>
      <div class="r"><b>CHF ${fmtChf(r.total)}</b></div><span class="dl">${ICON.download}</span>
    </li>`).join('')}</ul></section>` : ''}`;
}

function viewKmSheet() {
  const L = T(), x = S.exp;
  const routes = [...new Set(S.expenses.filter((e) => e.category === 'km' && e.route).map((e) => e.route))].slice(0, 20);
  return `<div class="modal"><div class="sheet exp-sheet">
    <div class="sheethead"><b>${x.id ? L.expKmEdit : L.expKmNew}</b><button class="icon" data-act="expclose">${ICON.close}</button></div>
    <label class="fld"><span>${L.expRoute}</span><input data-exp="route" list="km-routes" maxlength="80" value="${esc(x.route || '')}" placeholder="${L.expRouteHint}" autocomplete="off" />
      <datalist id="km-routes">${routes.map((r) => `<option value="${esc(r)}"></option>`).join('')}</datalist></label>
    <div class="exp-grid">
      <label class="fld"><span>${L.expKmField}</span><input data-exp="km" inputmode="decimal" value="${esc(x.km ?? '')}" placeholder="0" /></label>
      <label class="fld"><span>${L.expDate}</span>${dateIn(`data-exp="day" max="${dayKey(new Date())}"`, x.day)}</label>
    </div>
    <button type="button" class="toggle ${x.ret ? 'on' : ''}" data-act="expret"><span>${L.expReturn}</span><i></i></button>
    <div class="km-calc"><span class="km-formula">${kmFormula()}</span><b class="km-amt">CHF ${fmtChf(kmTotal().amount)}</b></div>
    <label class="fld"><span>${L.expNote}</span><input data-exp="note" maxlength="120" value="${esc(x.note || '')}" placeholder="${L.expKmNoteHint}" /></label>
    <button class="btn" data-act="expsave" ${S.busy ? 'disabled' : ''}>${L.save}</button>
    ${x.id ? `<button class="link danger" data-act="expdel">${L.expDelete}</button>` : ''}
  </div></div>`;
}
const numIn = (v) => Number(String(v ?? '').replace(/['’\s]/g, '').replace(',', '.'));
function kmTotal() {
  const x = S.exp, km = Math.round(numIn(x.km) * (x.ret ? 2 : 1) * 10) / 10;
  return { km: km > 0 ? km : 0, amount: km > 0 ? kmAmount(km, CONFIG.kmRate) : 0 };
}
function kmFormula() {
  const x = S.exp, k = numIn(x.km);
  if (!(k > 0)) return `CHF ${fmtChf(CONFIG.kmRate)} / km`;
  const t = kmTotal().km;
  return `${x.ret ? `2 × ${String(k).replace('.', ',')} km = ` : ''}${String(t).replace('.', ',')} km × ${fmtChf(CONFIG.kmRate)}`;
}
function refreshKm() {
  const f = app.querySelector('.km-formula'), a = app.querySelector('.km-amt');
  if (f) f.textContent = kmFormula();
  if (a) a.textContent = `CHF ${fmtChf(kmTotal().amount)}`;
}

function viewExpSheet() {
  const L = T(), x = S.exp;
  if (x.kind === 'km') return viewKmSheet();
  const status = { run: L.expOcrRun, ok: L.expOcrOk, fail: L.expOcrFail }[x.ocr] || '';
  return `<div class="modal"><div class="sheet exp-sheet">
    <div class="sheethead"><b>${x.id ? L.expEdit : L.expNew}</b><button class="icon" data-act="expclose">${ICON.close}</button></div>
    ${x.url ? `<img class="exp-photo" src="${esc(x.url)}" alt="" />` : ''}
    ${x.id && x.photo_path ? `<button class="link exp-dl" data-act="expphoto">${ICON.download}<span>${L.expPhotoDl}</span></button>` : ''}
    ${status ? `<p class="exp-ocr ${x.ocr}">${x.ocr === 'run' ? '<i class="spin"></i>' : ''}<span>${status}</span></p>` : ''}
    <div class="exp-grid">
      <label class="fld"><span class="amt-l">${L.expAmountIn}<span class="cur" role="group">${['CHF', 'EUR'].map((c) => `<button type="button" class="${(x.cur || 'CHF') === c ? 'on' : ''}" data-act="expcur" data-v="${c}">${c}</button>`).join('')}</span></span>
        <input data-exp="amount" inputmode="decimal" enterkeyhint="done" value="${esc(x.amount ?? '')}" placeholder="0.00" /></label>
      <label class="fld"><span>${L.expDate}</span>${dateIn(`data-exp="day" max="${dayKey(new Date())}"`, x.day)}</label>
    </div>
    ${x.cur === 'EUR' ? `<div class="km-calc fx"><label class="fx-rate"><span>${L.expRate}</span><input data-exp="rate" inputmode="decimal" value="${esc(x.rate ?? '')}" placeholder="…" /></label><b class="fx-amt">${fxLine()}</b></div>
    <p class="fx-src">${esc(x.rateSrc || '')}</p>` : ''}
    <span class="fld-l">${L.expCat}</span>
    <div class="chips">${PHOTO_CATS.map((c) => `<button type="button" class="chip cat-${c} ${x.category === c ? 'on' : ''}" data-act="expcat" data-v="${c}"><i></i>${L.cat[c]}</button>`).join('')}</div>
    <label class="fld"><span>${L.expNote}</span><input data-exp="note" maxlength="120" value="${esc(x.note || '')}" placeholder="${L.expNoteHint}" /></label>
    <button class="btn" data-act="expsave" ${S.busy ? 'disabled' : ''}>${L.save}</button>
    ${x.id ? `<button class="link danger" data-act="expdel">${L.expDelete}</button>` : ''}
  </div></div>`;
}

// Foto verkleinern (max. 1600 px, JPEG) – spart Speicher und lädt schnell
async function shrinkPhoto(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
  const w0 = src.width, h0 = src.height, k = Math.min(1, 1600 / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}

function newExpense(file) {
  S.exp = { day: dayKey(new Date()), amount: '', category: 'essen', note: '', url: URL.createObjectURL(file), ocr: 'run', touched: {} };
  enterAnim = 'sheet';
  render();
  (async () => {
    const exp = S.exp;
    try {
      exp.blob = await shrinkPhoto(file);
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('deu');
      const { data } = await worker.recognize(exp.blob);
      await worker.terminate();
      const r = parseReceipt(data.text);
      if (S.exp !== exp) return;
      if (r.amount != null && !exp.touched.amount) exp.amount = r.amount.toFixed(2);
      if (r.day && !exp.touched.day) exp.day = r.day;
      if (r.currency === 'EUR' && !exp.touched.cur) { exp.cur = 'EUR'; S.exp === exp && render(); loadRate(exp); }
      exp.ocr = r.amount != null ? 'ok' : 'fail';
    } catch (e) {
      console.warn('OCR', e);
      if (!exp.blob) try { exp.blob = await shrinkPhoto(file); } catch { exp.blob = file; }
      exp.ocr = 'fail';
    }
    if (S.exp !== exp) return;
    // nur die betroffenen Felder aktualisieren, damit Eingaben/Fokus erhalten bleiben
    const sh = app.querySelector('.exp-sheet');
    if (!sh) return;
    const a = sh.querySelector('[data-exp=amount]'), d = sh.querySelector('[data-exp=day]');
    if (!exp.touched.amount && a) a.value = exp.amount;
    if (!exp.touched.day && d) { d.value = exp.day; const dv = d.nextElementSibling; if (dv?.classList.contains('dv')) dv.textContent = fmtDate(exp.day); }
    const st = sh.querySelector('.exp-ocr');
    if (st) { st.className = `exp-ocr ${exp.ocr}`; st.innerHTML = `<span>${exp.ocr === 'ok' ? T().expOcrOk : T().expOcrFail}</span>`; }
    if (exp.ocr === 'ok') a?.classList.add('flash');
  })();
}

// ---- Fremdwährung (EUR) ----
const fxChf = (x = S.exp) => { const a = numIn(x.amount), r = numIn(x.rate); return a > 0 && r > 0 ? Math.round(a * r * 100) / 100 : 0; };
function fxLine() { const v = fxChf(); return v ? `= CHF ${fmtChf(v)}` : 'CHF –'; }
function refreshFx() { const b = app.querySelector('.fx-amt'); if (b) b.textContent = fxLine(); }
// EZB-Referenzkurs (frankfurter.dev) für das Belegdatum; bei Wochenende/Feiertag der letzte davor
async function loadRate(x = S.exp) {
  if (!x || x.cur !== 'EUR' || x.touched.rate) return;
  const day = x.day || dayKey(new Date());
  try {
    let j = null;
    for (const u of [`https://api.frankfurter.dev/v1/${day}?base=EUR&symbols=CHF`, `https://api.frankfurter.app/${day}?from=EUR&to=CHF`]) {
      try { const r = await fetch(u); if (r.ok) { j = await r.json(); break; } } catch { /* nächste Quelle */ }
    }
    if (!j?.rates?.CHF) throw new Error('kein Kurs');
    if (S.exp !== x || x.touched.rate || x.cur !== 'EUR') return;
    x.rate = String(j.rates.CHF); x.rateSrc = T().expRateSrc(fmtDate(j.date));
  } catch { if (S.exp === x) x.rateSrc = T().expRateFail; }
  if (S.exp !== x) return;
  const i = app.querySelector('[data-exp=rate]'); if (i) { i.value = x.rate || ''; if (x.rate) i.classList.add('flash'); }
  const s = app.querySelector('.fx-src'); if (s) s.textContent = x.rateSrc || '';
  refreshFx();
}

function openExpense(id) {
  const x = S.expenses.find((e) => e.id === id);
  if (!x) return;
  if (x.category === 'km') {
    const r = cleanRoute(x.route), ret = /\s(und zurück|aller-retour)$/i.test(r);
    S.exp = { kind: 'km', id, day: x.day, km: String(ret ? Number(x.km) / 2 : Number(x.km)), ret, route: r.replace(/\s*(und zurück|aller-retour)$/i, ''), note: x.note, touched: {} };
    enterAnim = 'sheet'; return render();
  }
  const eur = x.currency && x.currency !== 'CHF';
  S.exp = { id, day: x.day, amount: Number(eur ? x.amount_orig : x.amount).toFixed(2), cur: eur ? x.currency : 'CHF', rate: eur ? String(Number(x.rate)) : '',
    rateSrc: '', category: x.category, note: x.note, url: x.photo_path ? S.thumbs[x.photo_path] : null, photo_path: x.photo_path, touched: eur ? { rate: true, cur: true } : {} };
  enterAnim = 'sheet';
  render();
}

async function saveExpense() {
  const L = T(), x = S.exp;
  if (x.kind === 'km') return saveKm();
  const amount = numIn(x.amount), eur = x.cur === 'EUR';
  if (!(amount > 0)) { toast(L.expNeedAmount, true); app.querySelector('[data-exp=amount]')?.focus(); return; }
  if (!x.day) { toast(L.expNeedDate, true); return; }
  if (eur && !(numIn(x.rate) > 0)) { toast(L.expNeedRate, true); app.querySelector('[data-exp=rate]')?.focus(); return; }
  S.busy = true; render();
  try {
    const orig = Math.round(amount * 100) / 100;
    const row = { day: x.day, amount: eur ? fxChf(x) : orig, category: x.category, note: (x.note || '').trim(),
      currency: eur ? 'EUR' : 'CHF', amount_orig: eur ? orig : null, rate: eur ? numIn(x.rate) : null };
    const origDay = x.id ? S.expenses.find((e) => e.id === x.id)?.day : null;
    if (x.id) {
      const { error } = await sb.from('expenses').update(row).eq('id', x.id);
      if (error) throw error;
    } else if (!x.url && !x.blob) {
      const { error } = await sb.from('expenses').insert(row);       // ohne Beleg
      if (error) throw error;
    } else {
      if (!x.blob && x.url) x.blob = await (await fetch(x.url)).blob();
      const path = `${S.user.id}/${crypto.randomUUID()}.jpg`;
      const up = await sb.storage.from('receipts').upload(path, x.blob, { contentType: 'image/jpeg' });
      if (up.error) throw up.error;
      const { error } = await sb.from('expenses').insert({ ...row, photo_path: path });
      if (error) { await sb.storage.from('receipts').remove([path]); throw error; }
      S.thumbs[path] = x.url;
    }
    S.expMonth = x.day.slice(0, 7);
    S.exp = null; S.busy = false;
    haptic();
    await loadExpenses();
    render();
    toast(x.id ? L.expSaved : L.expAdded(fmtChf(row.amount)));
    refreshSheets([x.day, origDay]);
  } catch (e) { S.busy = false; render(); toast(L.error + (e.message || e), true); }
}

async function saveKm() {
  const L = T(), x = S.exp;
  const { km, amount } = kmTotal();
  if (!(km > 0)) { toast(L.expNeedKm, true); app.querySelector('[data-exp=km]')?.focus(); return; }
  if (!x.day) { toast(L.expNeedDate, true); return; }
  const base = cleanRoute(x.route).replace(/\s*(und zurück|aller-retour)$/i, '');
  const route = base + (x.ret ? ` ${L.expRetSuffix}` : '');
  S.busy = true; render();
  try {
    const row = { day: x.day, amount, category: 'km', km, route, note: (x.note || '').trim() };
    const origDay = x.id ? S.expenses.find((e) => e.id === x.id)?.day : null;
    const { error } = x.id ? await sb.from('expenses').update(row).eq('id', x.id) : await sb.from('expenses').insert(row);
    if (error) throw error;
    S.expMonth = x.day.slice(0, 7);
    S.exp = null; S.busy = false;
    haptic();
    await loadExpenses();
    render();
    toast(L.expKmAdded(String(km).replace('.', ','), fmtChf(amount)));
    refreshSheets([x.day, origDay]);
  } catch (e) { S.busy = false; render(); toast(L.error + (e.message || e), true); }
}

async function deleteExpense(btn) {
  const L = T();
  if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = L.expDeleteSure; return; }
  const x = S.exp;
  S.busy = true; render();
  try {
    const { error } = await sb.from('expenses').delete().eq('id', x.id);
    if (error) throw error;
    if (x.photo_path) await sb.storage.from('receipts').remove([x.photo_path]);
    S.exp = null; S.busy = false;
    await loadExpenses(); render();
    refreshSheets([x.day]);
  } catch (e) { S.busy = false; render(); toast(L.error + (e.message || e), true); }
}

const monthItems = (ym) => S.expenses.filter((x) => x.day.startsWith(ym))
  .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at));
async function loadPhotos(items) {
  const photos = new Map();
  await Promise.all(items.filter((x) => x.photo_path).map(async (x) => {
    const { data } = await sb.storage.from('receipts').download(x.photo_path);
    if (data) photos.set(x.id, new Uint8Array(await data.arrayBuffer()));
  }));
  return photos;
}

// Nach einer Änderung: Spesenblatt eines abgeschlossenen (oder schon erstellten) Monats sofort neu erzeugen
async function refreshSheets(days) {
  const months = [...new Set(days.filter(Boolean).map((d) => d.slice(0, 7)))];
  const today = dayKey(new Date()), cur = today.slice(0, 7);
  for (const ym of months) {
    const rep = S.expReports.find((r) => r.month === ym);
    const due = rep || ym < cur || today >= lastWorkday(ym, (d) => !!holidayName(d));
    if (!due) continue;
    try {
      const items = monthItems(ym);
      const path = `${S.user.id}/Spesen-${ym}.pdf`;
      if (!items.length) {
        if (rep) {
          await sb.from('expense_reports').delete().eq('user_id', S.user.id).eq('month', ym);
          await sb.storage.from('reports').remove([rep.pdf_path]);
        }
        continue;
      }
      const { buildExpensePdf } = await import('./lib/pdf-expense.js');
      const bytes = await buildExpensePdf(ym, items, new Map(), await getLogo(), pdfLang());
      const up = await sb.storage.from('reports').upload(path, bytes, { upsert: true, contentType: 'application/pdf', cacheControl: '0' });
      if (up.error) throw up.error;
      const { error } = await sb.from('expense_reports').upsert({
        month: ym, total: expenseTotals(items).total, count: items.length, pdf_path: path, created_at: new Date().toISOString(),
      }, { onConflict: 'user_id,month' });
      if (error) throw error;
    } catch (e) { console.warn('Spesenblatt', ym, e); }   // still: Downloads werden ohnehin frisch erstellt
  }
  await loadExpenses().catch(() => {});
}

// Belegfotos eines Monats als eigenes PDF (Nummern wie im Spesenblatt)
async function receiptsPdf() {
  if (S.busy) return;
  S.busy = true; render();
  try {
    const ym = S.expMonth, items = monthItems(ym);
    const { buildExpensePdf } = await import('./lib/pdf-expense.js');
    const bytes = await buildExpensePdf(ym, items, await loadPhotos(items), null, { receiptsOnly: true, ...pdfLang() });
    S.busy = false; render();
    await saveFile(bytes, `${T().fileReceipts}_${ym}.pdf`);
  } catch (e) { S.busy = false; render(); toast(T().error + (e.message || e), true); }
}

// einzelnes Belegfoto herunterladen
async function photoDownload() {
  const x = S.exp;
  if (!x?.photo_path || S.busy) return;
  try {
    const { data, error } = await sb.storage.from('receipts').download(x.photo_path);
    if (error) throw error;
    await saveFile(new Uint8Array(await data.arrayBuffer()), `${T().fileReceipt}_${x.day}.jpg`, 'image/jpeg');
  } catch (e) { toast(T().error + (e.message || e), true); }
}

async function expenseDraftPdf() {
  if (S.busy) return;
  S.busy = true; render();
  try {
    const ym = S.expMonth;
    const items = monthItems(ym);
    const photos = new Map();
    const { buildExpensePdf } = await import('./lib/pdf-expense.js');
    const now = new Date();
    const bytes = await buildExpensePdf(ym, items, photos, await getLogo(),
      { draft: true, stamp: `${T().pdfStand} ${fmtDate(dayKey(now))} ${hhmm(now)}`, ...pdfLang() });
    S.busy = false; render();
    await saveFile(bytes, `${T().fileExp}_${ym}_${T().fileDraft}.pdf`);
  } catch (e) { S.busy = false; render(); toast(T().error + (e.message || e), true); }
}

// ---------------- Rendern ----------------
// ---------------- Seiten-Slider + Animationen ----------------
const VIEWS = ['stamp', 'week', 'expenses', 'archive'];
const EASE = 'cubic-bezier(.22,1,.36,1)';               // weiches Auslaufen (easeOutQuint)
let shownIdx = 0, dragDx = 0, enterAnim = null;   // enterAnim: 'sheet' | 'drawer' – nur beim Öffnen animieren
const segPrev = {};
const viewOf = (v) => (v === 'stamp' ? viewStamp() : v === 'week' ? viewWeek() : v === 'expenses' ? viewExpenses() : viewArchive());

function animateAfterRender() {
  const pager = app.querySelector('.pager');
  const ind = app.querySelector('.tabbar .ind');
  const to = VIEWS.indexOf(S.view);
  if (pager) {
    if (shownIdx !== to || dragDx) pagerBusyUntil = performance.now() + 560;   // während der Fahrt nicht neu zeichnen
    pager.style.transform = `translateX(${-to * 100}%)`;
    if (ind) ind.style.transform = `translateX(${to * 100}%)`;
    if (shownIdx !== to || dragDx) {
      if (shownIdx !== to) window.scrollTo({ top: 0 });
      const w = pager.clientWidth || 1;
      const from = `translateX(calc(${-shownIdx * 100}% + ${dragDx}px))`;
      pager.classList.add('moving');
      const an = pager.animate([{ transform: from }, { transform: `translateX(${-to * 100}%)` }], { duration: 520, easing: EASE });
      an.onfinish = an.oncancel = () => pager.classList.remove('moving');
      const fromX = (shownIdx - dragDx / w) * 100, toX = to * 100;
      if (ind && document.documentElement.dataset.theme?.startsWith('glas')) {
        // Glas: Tropfen löst sich, zieht sich in die Länge, schwappt am Ziel nach (wie bei Apple)
        const mid = fromX + (toX - fromX) * 0.55, dir = Math.sign(toX - fromX) || 1;
        ind.animate([
          { transform: `translateX(${fromX}%) scale(1, 1)`, easing: 'cubic-bezier(.4,0,.6,1)' },
          { transform: `translateX(${fromX + dir * 4}%) scale(.9, 1.08)`, offset: .12, easing: 'cubic-bezier(.3,0,.4,1)' },
          { transform: `translateX(${mid}%) scale(1.42, .8)`, offset: .48, easing: 'cubic-bezier(.2,0,.3,1)' },
          { transform: `translateX(${toX + dir * 3}%) scale(.9, 1.1)`, offset: .78, easing: 'cubic-bezier(.4,0,.4,1)' },
          { transform: `translateX(${toX}%) scale(1, 1)` },
        ], { duration: 640 });
        ind.classList.remove('drop'); void ind.offsetWidth; ind.classList.add('drop');
      } else ind?.animate([{ transform: `translateX(${fromX}%)` }, { transform: `translateX(${toX}%)` }], { duration: 520, easing: EASE });
    }
  }
  shownIdx = to; dragDx = 0;
  // Segment-Umschalter: Glas-Tropfen gleitet zur neuen Auswahl
  app.querySelectorAll('.seg[data-seg]').forEach((seg) => {
    const btns = [...seg.querySelectorAll('button')];
    const i = Math.max(0, btns.findIndex((b) => b.classList.contains('on')));
    const ind = seg.querySelector('.ind');
    if (!ind) return;
    ind.style.transform = `translateX(${i * 100}%)`;
    const prev = segPrev[seg.dataset.seg];
    if (prev != null && prev !== i) ind.animate([{ transform: `translateX(${prev * 100}%)` }, { transform: `translateX(${i * 100}%)` }], { duration: 480, easing: EASE });
    segPrev[seg.dataset.seg] = i;
  });
}

// Wischen zwischen den Tabs (folgt dem Finger)
let touch = null;
app.addEventListener('touchstart', (e) => {
  if (!S.user || S.editor || S.drawer || S.settings || S.prompt || !e.target.closest('main') || e.target.closest('input,select,textarea,.c-hit,.slider')) return;
  const t = e.touches[0];
  touch = { x: t.clientX, y: t.clientY, t: performance.now(), dir: null, dx: 0 };
}, { passive: true });
app.addEventListener('touchmove', (e) => {
  if (!touch) return;
  const t = e.touches[0];
  const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
  if (!touch.dir) { if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; touch.dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'; }
  if (touch.dir !== 'h') return;
  e.preventDefault();
  const idx = VIEWS.indexOf(S.view);
  const edge = (dx > 0 && idx === 0) || (dx < 0 && idx === VIEWS.length - 1);
  touch.dx = edge ? dx * 0.3 : dx;                       // Gummiband am Rand
  const pager = app.querySelector('.pager'), ind = app.querySelector('.tabbar .ind');
  pager.classList.add('moving');
  pager.style.transform = `translateX(calc(${-idx * 100}% + ${touch.dx}px))`;
  if (ind) ind.style.transform = `translateX(${(idx - touch.dx / pager.clientWidth) * 100}%)`;
}, { passive: false });
app.addEventListener('touchend', () => {
  if (!touch) return;
  const tc = touch; touch = null;
  if (tc.dir !== 'h') return;
  const w = app.querySelector('.pager')?.clientWidth || 1;
  const v = tc.dx / (performance.now() - tc.t);          // px/ms
  const idx = VIEWS.indexOf(S.view);
  let next = idx;
  if (tc.dx < -w * 0.22 || v < -0.45) next = Math.min(VIEWS.length - 1, idx + 1);
  if (tc.dx > w * 0.22 || v > 0.45) next = Math.max(0, idx - 1);
  dragDx = tc.dx;
  if (VIEWS[next] === 'expenses' && S.view !== 'expenses') loadExpenses().catch(() => {});
  if (VIEWS[next] === 'archive' && S.view !== 'archive') loadReports().then(() => setTimeout(render, 500)).catch(() => {});
  S.view = VIEWS[next];
  render();
});

// Notiz: Enter = fertig (Tastatur zu, speichert über 'change')
app.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target.dataset?.note || e.target.dataset?.ednote)) { e.preventDefault(); e.target.blur(); } });
app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.type === 'date' && t.nextElementSibling?.classList.contains('dv')) t.nextElementSibling.textContent = t.value ? fmtDate(t.value) : '–';
  if (t.dataset.adm === 'emails') { S.admEmails = t.value; return; }
  if (t.dataset.note) { S.noteDraft = { day: t.dataset.note, v: t.value }; return; }
  if (t.dataset.ednote && S.editor) { S.editor.note = t.value; return; }
  if (!t.dataset.exp || !S.exp) return;
  S.exp[t.dataset.exp] = t.value;
  S.exp.touched = { ...S.exp.touched, [t.dataset.exp]: true };
  if (S.exp.cur === 'EUR' && /^(amount|rate)$/.test(t.dataset.exp)) refreshFx();
  if (S.exp.cur === 'EUR' && t.dataset.exp === 'day') { S.exp.touched.rate = false; loadRate(); }
  if (S.exp.kind === 'km') {
    if (t.dataset.exp === 'route' && !S.exp.touched.km) {
      // bekannte Strecke: Kilometer vom letzten Mal übernehmen
      const r = t.value.trim(), ret = (T().expRetSuffix || '').trim();
      const prev = S.expenses.find((e) => e.category === 'km' && (e.route === r || e.route === `${r} ${ret}`));
      if (prev) {
        const isRet = prev.route.endsWith(ret);
        S.exp.km = String(isRet ? Number(prev.km) / 2 : Number(prev.km)); S.exp.ret = isRet;
        if (isRet) S.exp.route = r;
        const k = app.querySelector('[data-exp=km]'); if (k) { k.value = S.exp.km; k.classList.add('flash'); }
        app.querySelector('[data-act=expret]')?.classList.toggle('on', isRet);
      }
    }
    refreshKm();
  }
});

// Zahlen beim Öffnen kurz hochzählen lassen
let countUpNext = false;
function countUp() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const els = [...app.querySelectorAll('.page.active [data-count]')];
  if (!els.length) return;
  const t0 = performance.now(), D = 900;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3);
    for (const el of els) {
      if (!el.isConnected) continue;
      const v = +el.dataset.count;
      el.textContent = el.dataset.chf ? chfOf(Math.round(v * e)) : fmtMin(Math.round(v * e), !!el.dataset.signed);
    }
    if (k < 1 && els.some((el) => el.isConnected)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

let pagerBusyUntil = 0, deferredRender = null, cfgHold = 0;
function render() {
  if (cfgHold) { clearTimeout(deferredRender); deferredRender = setTimeout(render, 100); return; }   // Profil eines Kollegen gerade aktiv
  // läuft gerade der Seitenwechsel, Neuzeichnen (z. B. nachgeladene Spesen) bis danach verschieben -> kein Ruckeln
  const wait = pagerBusyUntil - performance.now();
  if (S.user && wait > 0 && VIEWS.indexOf(S.view) === shownIdx) { clearTimeout(deferredRender); deferredRender = setTimeout(render, wait + 16); return; }
  if (!S.user) {
    app.innerHTML = viewLogin() + (S.toast ? `<div class="toast ${S.toast.err ? 'err' : ''}">${esc(S.toast.msg)}</div>` : '');
    return;
  }
  if (S.locked && lockId()) { app.innerHTML = viewLock(); return; }
  if (S.profile?.must_change) { app.innerHTML = viewSetPw() + (S.toast ? `<div class="toast ${S.toast.err ? 'err' : ''}">${esc(S.toast.msg)}</div>` : ''); return; }
  const L = T();
  const tab = (v, l) => `<button class="${S.view === v ? 'on' : ''}" data-act="view" data-v="${v}">${l}</button>`;
  // Fokus/Scroll im Editor erhalten
  const active = document.activeElement?.dataset?.ed ? { ed: document.activeElement.dataset.ed, i: document.activeElement.dataset.i } : null;
  const noteFocus = document.activeElement?.dataset?.note || (document.activeElement?.dataset?.ednote ? 'ed' : null);
  app.innerHTML = `
  <header><div class="hleft"><img class="hlogo" src="${import.meta.env.BASE_URL}logo.png" alt="Net Powersafe SA" />${loginDial('mini')}</div><div class="hright">
    <button class="menubtn" data-act="menu" title="${L.menu}" aria-label="${L.menu}" aria-haspopup="menu">${esc((CONFIG.employee || '?').trim().charAt(0).toUpperCase())}</button>
    <div class="hmenu" role="menu">
    <button class="mi" role="menuitem" data-act="drawer">${ICON.cal}<span>${L.calendar}</span></button>
    <button class="mi" role="menuitem" data-act="settings">${ICON.gear}<span>${L.settings}</span></button>
    <button class="mi mi-out" role="menuitem" data-act="logout">${ICON.out}<span>${L.logout}</span></button></div></div></header>
  <main><div class="pager">${VIEWS.map((v) => `<section class="page ${v === S.view ? 'active' : ''}"><div class="page-in">${viewOf(v)}</div></section>`).join('')}</div></main>
  <nav><div class="tabbar"><span class="ind"></span>${tab('stamp', L.tabStamp)}${tab('week', L.tabWeek)}${tab('expenses', L.tabExp)}${tab('archive', L.tabArchive)}</div></nav>
  ${S.editor ? viewEditor() : ''}
  ${S.drawer ? viewDrawer() : ''}
  ${S.settings ? viewSettings() : ''}
  ${S.prompt ? viewPrompt() : ''}
  ${S.exp ? viewExpSheet() : ''}
  ${S.toast ? `<div class="toast ${S.toast.err ? 'err' : ''}">${esc(S.toast.msg)}</div>` : ''}`;
  if (enterAnim) { app.querySelectorAll(enterAnim === 'drawer' ? '.drawer, .drawer-bg' : '.sheet, .modal').forEach((e) => e.classList.add('enter')); enterAnim = null; }
  animateAfterRender();
  if (countUpNext && S.view === 'stamp') { countUpNext = false; countUp(); }
  if (active) app.querySelector(`[data-ed="${active.ed}"][data-i="${active.i}"]`)?.focus();
  if (noteFocus) {
    const el = app.querySelector(noteFocus === 'ed' ? '[data-ednote]' : `[data-note="${noteFocus}"]`);
    if (el) { el.focus({ preventScroll: true }); const n = el.value.length; try { el.setSelectionRange(n, n); } catch { /* egal */ } }
  }
}

app.addEventListener('submit', async (e) => {
  if (e.target.id === 'setpw') { e.preventDefault(); return submitNewPw(new FormData(e.target)); }
  if (e.target.id !== 'login') return;
  e.preventDefault();
  const f = new FormData(e.target);
  S.busy = true; render();
  S.loginErr = null;
  const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('pw') });
  S.busy = false;
  if (error) {
    S.loginErr = T().loginFailedHint; render();
    const fm = app.querySelector('#login');
    if (fm) { fm.email.value = f.get('email'); fm.pw.focus(); }
  }
});

app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.type === 'date' && t.nextElementSibling?.classList.contains('dv')) t.nextElementSibling.textContent = t.value ? fmtDate(t.value) : '–';
  if (t.matches('[data-exp-file]')) { const f = t.files?.[0]; t.value = ''; if (f) newExpense(f); return; }
  if (t.dataset.prof) { saveProfileField(t.dataset.prof, t.value); return; }
  if (t.dataset.admprof) { saveAdmField(t.dataset.admprof, t.value); return; }
  if (t.dataset.note) {
    const day = t.dataset.note, v = t.value;
    saveNote(day, v).then((ok) => { if (S.noteDraft?.day === day && S.noteDraft.v === v) S.noteDraft = null; if (ok && v.trim()) toast(T().noteSaved); refreshWeekPdfs(day); });
    return;
  }
  if (!t.dataset.ed || !S.editor) return;
  S.editor.rows[+t.dataset.i][t.dataset.ed] = t.value;
});

app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  // Menü oben rechts: Tippen auf den Kreis öffnet/schliesst, jeder andere Tipp schliesst es
  const hdr = app.querySelector('header');
  if (el?.dataset.act === 'menu') { hdr?.classList.toggle('mopen'); return; }
  if (hdr?.classList.contains('mopen')) { hdr.classList.remove('mopen'); if (!el?.closest('.hmenu')) return; }
  if (!el) return;
  const a = el.dataset.act;
  // Klick im Sheet soll das Modal nicht schliessen
  if (a === 'setclose' && e.target.closest('[data-stop]') && !e.target.closest('.icon')) return;
  if (a === 'in') stamp(['in']);
  else if (a === 'out') stamp(todayInfo().st.state === 'break' ? ['break_end', 'out'] : ['out']);
  else if (a === 'pause') stamp(['break_start']);
  else if (a === 'pause_end') stamp(['break_end']);
  else if (a === 'view') { S.view = el.dataset.v; if (S.view === 'expenses') loadExpenses().catch(() => {}); if (S.view === 'archive') loadReports().then(() => setTimeout(render, 500)).catch(() => {}); render(); }
  else if (a === 'wprev') { S.weekMonday = addDays(S.weekMonday, -7); render(); }
  else if (a === 'wnext') { S.weekMonday = addDays(S.weekMonday, 7); render(); }
  else if (a === 'edit') openEditor(el.dataset.day);
  else if (a === 'edclose') { S.editor = null; render(); }
  else if (a === 'edadd') {
    const last = S.editor.rows[S.editor.rows.length - 1];
    const next = !last ? 'in' : last.kind === 'in' || last.kind === 'break_end' ? 'out' : last.kind === 'break_start' ? 'break_end' : 'in';
    S.editor.rows.push({ kind: next, time: '' }); render();
  }
  else if (a === 'edrm') { S.editor.rows.splice(+el.dataset.i, 1); render(); }
  else if (a === 'edsave') saveEditor();
  else if (a === 'drawer') { S.drawer = !S.drawer; if (S.drawer) enterAnim = 'drawer'; render(); }
  else if (a === 'cprev') { if (--S.calMonth < 0) { S.calMonth = 11; S.calYear--; } render(); }
  else if (a === 'cnext') { if (++S.calMonth > 11) { S.calMonth = 0; S.calYear++; } render(); }
  else if (a === 'abs') toggleAbsence(el.dataset.day);
  else if (a === 'genpdf') generatePdf(S.weekMonday);
  else if (a === 'draftpdf') draftPdf();
  else if (a === 'dl') download(el.dataset.path, el.dataset.name);
  else if (a === 'sheet') sheetPdf(el.dataset.kind, el.dataset.key);
  else if (a === 'expprev' || a === 'expnext') {
    const [y, m] = S.expMonth.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + (a === 'expnext' ? 1 : -1), 1));
    S.expMonth = d.toISOString().slice(0, 7); render();
  }
  else if (a === 'expopen') openExpense(el.dataset.id);
  else if (a === 'expclose') { if (S.exp?.url?.startsWith('blob:')) URL.revokeObjectURL(S.exp.url); S.exp = null; render(); }
  else if (a === 'expcat') { S.exp.category = el.dataset.v; app.querySelectorAll('[data-act=expcat]').forEach((b) => b.classList.toggle('on', b === el)); }
  else if (a === 'expsave') saveExpense();
  else if (a === 'expdel') deleteExpense(el);
  else if (a === 'expdraft') expenseDraftPdf();
  else if (a === 'expphotos') receiptsPdf();
  else if (a === 'expphoto') photoDownload();
  else if (a === 'expmanual') { S.exp = { day: dayKey(new Date()), amount: '', cur: 'CHF', rate: '', category: 'essen', note: '', url: null, touched: {} }; enterAnim = 'sheet'; render(); app.querySelector('[data-exp=amount]')?.focus(); }
  else if (a === 'expcur') {
    const x = S.exp; if (!x || x.cur === el.dataset.v) return;
    x.cur = el.dataset.v; x.touched.cur = true;
    if (x.cur === 'EUR') { x.touched.rate = false; x.rate = ''; x.rateSrc = T().expRateRun; }
    render(); loadRate(x);
  }
  else if (a === 'expkm') { S.exp = { kind: 'km', day: dayKey(new Date()), km: '', ret: false, route: '', note: '', touched: {} }; enterAnim = 'sheet'; render(); app.querySelector('[data-exp=route]')?.focus(); }
  else if (a === 'expret') { S.exp.ret = !S.exp.ret; el.classList.toggle('on', S.exp.ret); refreshKm(); }
  else if (a === 'arch') { S.archTab = el.dataset.v; render(); }
  else if (a === 'stampnow') { const k = S.prompt; S.prompt = null; if (k === 'in') stamp(['in']); else stamp(todayInfo().st.state === 'break' ? ['break_end', 'out'] : ['out']); }
  else if (a === 'promptclose') { S.prompt = null; render(); }
  else if (a === 'auto') { S.settings = 'auto'; render(); }
  else if (a === 'backup') doBackup();
  else if (a === 'bkfolder') { chooseFolder().then(async () => { S.backup = await backupState(); doBackup(); }).catch(() => {}); }
  else if (a === 'copylink') { navigator.clipboard?.writeText(el.dataset.url).then(() => toast(T().copied)).catch(() => {}); }
  else if (a === 'rep') periodPdf(el.dataset.k);
  else if (a === 'pt') { S.chartSel = +el.dataset.i; render(); }
  else if (a === 'settings') { S.settings = true; enterAnim = 'sheet'; render(); }
  else if (a === 'setclose') { S.settings = false; render(); }
  else if (a === 'legal') { S.settings = 'legal'; render(); }
  else if (a === 'admin') { S.settings = 'admin'; render(); loadAdmUsers(); }
  else if (a === 'admback') { S.settings = 'admin'; S.admSel = null; render(); }
  else if (a === 'admcreate') admCreate();
  else if (a === 'admreset') admReset(el);
  else if (a === 'admview') admView(el.dataset.id);
  else if (a === 'admtoggle') admToggle(el);
  else if (a === 'tracking') toggleTracking(el);
  else if (a === 'admtrack' && S.admSel?.profile) toggleTracking(el, S.admSel.profile.user_id, S.admSel.profile);
  else if (a === 'admpdf') admPdf(el.dataset.ym);
  else if (a === 'admcopy') { navigator.clipboard?.writeText(el.dataset.txt || '').then(() => toast(T().admCopied)).catch(() => {}); }
  else if (a === 'admdone') { S.admNew = null; render(); }
  else if (a === 'legalback') { S.settings = true; S.admSel = null; render(); }
  else if (a === 'pweye') { const i = el.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; el.classList.toggle('on'); }
  else if (a === 'push') togglePush();
  else if (a === 'bio') toggleBio();
  else if (a === 'unlock') unlock();
  else if (a === 'pref') { setPref(el.dataset.k, el.dataset.v); if (el.dataset.k === 'lang') syncLang(true); render(); }
  else if (a === 'logout') { S.locked = false; await sb.auth.signOut(); }
});

// Uhr aktualisieren
// Login-Zifferblatt jede Minute nachführen (ohne die Eingaben zu verlieren)
setInterval(tickDial, 1000);   // Login-Uhr und Uhr in der App
setInterval(() => { if (S.user && !S.locked && S.view === 'stamp' && !S.editor && !S.drawer && !S.settings && !S.prompt && !S.exp && !slide && !document.activeElement?.dataset?.note) render(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.user) countUpNext = true;
  if (!document.hidden && S.user) flushQueue().then(() => loadEntries()).then(render).catch(() => render());
});
window.addEventListener('online', () => { if (S.user) flushQueue().then(render); });
window.addEventListener('offline', () => render());

// ---------------- Service Worker + Push ----------------
const FN_URL = `${URL_}/functions/v1/reminder`;
let swReg = null;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then((r) => { swReg = r; refreshPushState(); }).catch(() => {});
}
async function refreshPushState() {
  try { S.pushOn = !!(await swReg?.pushManager?.getSubscription()); } catch { S.pushOn = false; }
}
const b64ToU8 = (b64) => { const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
async function togglePush() {
  const L = T();
  S.pushHint = null;
  if (!swReg || !('PushManager' in window) || !('Notification' in window)) {
    S.pushHint = /iphone|ipad/i.test(navigator.userAgent) ? L.pushIos : L.pushUnsupported; return render();
  }
  S.busy = true; render();
  try {
    const existing = await swReg.pushManager.getSubscription();
    if (existing) {
      await sb.from('push_subs').delete().eq('endpoint', existing.endpoint);
      await existing.unsubscribe();
      S.pushOn = false;
    } else {
      if (await Notification.requestPermission() !== 'granted') throw new Error(L.pushDenied);
      const { key } = await (await fetch(`${FN_URL}?action=key`)).json();
      const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) });
      const j = sub.toJSON();
      const { error } = await sb.from('push_subs').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
      if (error) throw error;
      S.pushOn = true;
      toast(L.pushOk);
    }
  } catch (e) { S.pushHint = e.message; }
  S.busy = false; render();
}

// ---------------- Face ID (App-Sperre über WebAuthn, nur auf diesem Gerät) ----------------
const LKEY = 'stempeluhr.lock';
// Face-ID-Sperre gehört zum Konto, das sie eingeschaltet hat (mehrere Konten auf einem Gerät)
function lockRec() { try { return JSON.parse(localStorage.getItem(LKEY) || 'null'); } catch { return null; } }
function lockId() { const r = lockRec(); return r?.id && (!r.uid || !S.user || r.uid === S.user.id) ? r.id : null; }
const u8 = (n) => crypto.getRandomValues(new Uint8Array(n));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
try {
  window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.().then((ok) => { S.bioAvail = !!ok; }).catch(() => {});
} catch { /* egal */ }

async function toggleBio() {
  const L = T();
  S.bioHint = null;
  if (lockId()) { try { localStorage.removeItem(LKEY); } catch { /* egal */ } return render(); }
  try {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: u8(32),
      rp: { name: 'Stempeluhr', id: location.hostname },
      user: { id: u8(16), name: S.user.email || 'stempeluhr', displayName: CONFIG.employee },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000, attestation: 'none',
    } });
    localStorage.setItem(LKEY, JSON.stringify({ id: toB64(cred.rawId), uid: S.user.id }));
    toast(L.bioOn);
  } catch (e) { if (e.name !== 'NotAllowedError') S.bioHint = e.message; }
  render();
}

let unlocking = false;
async function unlock() {
  const id = lockId();
  if (!id) { S.locked = false; return render(); }
  if (unlocking) return;
  unlocking = true;
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: u8(32), rpId: location.hostname, timeout: 60000, userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: b64ToU8(id) }],
    } });
    S.locked = false; countUpNext = true; render();
  } catch { /* abgebrochen: Sperrbildschirm bleibt */ }
  unlocking = false;
}

function viewLock() {
  const L = T();
  return `<div class="login-wrap lock">
    <img class="login-logo" src="${import.meta.env.BASE_URL}logo.png" alt="Net Powersafe SA" />
    ${loginDial()}
    <div class="login">
      <h1>${L.greet(+hhmm(new Date()).slice(0, 2))}, ${esc(CONFIG.employee.split(' ')[0])}</h1>
      <button class="btn login-btn bio-btn" data-act="unlock">${ICON.face}<span>${L.bioUnlock}</span></button>
      <button class="link" data-act="logout">${L.bioPassword}</button>
    </div>
  </div>`;
}

// nach mehr als 5 Minuten im Hintergrund wieder sperren
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (S.user && lockId() && hiddenAt && Date.now() - hiddenAt > 5 * 60000) { S.locked = true; render(); unlock(); }
});

function hideSplash() {
  const sp = document.getElementById('splash');
  if (!sp || sp.dataset.out) return;
  sp.dataset.out = '1';
  const wait = Math.max(0, 650 - performance.now()); // kurz sichtbar lassen, nicht flackern
  setTimeout(() => sp.classList.add('gone'), wait);
  setTimeout(() => sp.remove(), wait + 450);
}

sb.auth.onAuthStateChange((_ev, session) => {
  const was = S.user?.id;
  S.user = session?.user || null;
  if (!S.user || (was && S.user.id !== was)) {
    // abgemeldet / anderes Konto: Daten des vorherigen Benutzers sofort weg
    S.locked = false; S.profile = null; S.admUsers = null; S.admSel = null; S.admNew = null;
    S.entries = []; S.byDay = new Map(); S.absences = new Map(); S.notes = new Map(); S.reports = []; S.noteDraft = null;
    S.expenses = []; S.expReports = []; S.thumbs = {}; S.exp = null; S.editor = null; S.settings = false; S.drawer = false;
  }
  if (S.user) {
    const r = lockRec();
    if (r?.id && !r.uid) { try { localStorage.setItem(LKEY, JSON.stringify({ ...r, uid: S.user.id })); } catch { /* egal */ } }
    if (!lockId()) S.locked = false;
  }
  if (S.user && S.user.id !== was) { loadAll(); if (S.locked) unlock(); }
  else render();
  hideSplash();
});
