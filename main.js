'use strict';
const { app, BrowserWindow, ipcMain, dialog, screen, globalShortcut, Tray, Menu, nativeImage, desktopCapturer, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const win32 = require('./win32');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const SHOT_PATH = app.isPackaged ? null : (() => { const a = process.argv.find((x) => x.startsWith('--shot=')); return a ? a.slice(7) : null; })();
const SHOT_PAGE = app.isPackaged ? null : (() => { const a = process.argv.find((x) => x.startsWith('--shot-page=')); return a ? a.slice(12) : null; })();

// ---------------- persistent store (userData/store.json) ----------------
// Rebrand note: keep using the legacy profile folder so existing accounts,
// DPAPI keys and settings carry over from the BloxCloner-clone installs.
try { app.setPath('userData', process.env.EGSYROB_USERDATA || process.env.ROBLONER_USERDATA || path.join(app.getPath('appData'), 'bloxcloner-clone')); } catch (_) {}
const STORE_FILE = path.join(app.getPath('userData'), 'store.json');
const DEFAULT_SETTINGS = {
  clientPath: '', waveDelaySec: 3, trimIntervalMin: 5, monitorIndex: 0,
  theme: 'gelap', lang: 'id', tray: true, closeToTray: false,
  autoTile: { enabled: true, mode: 'tile', cols: 0, border: 'border' }, borderMode: 'border',
  stealthTaskbar: true,
  // Adaptasi MuBlox: hard cap OS per sesi (Job Object), EcoQoS, mute audio, rename jendela, profil grafis.
  hardRamCapMb: 0, hardCpuCapPct: 0, ecoQos: false, muteAllAudio: false,
  autoRenameWindows: false, autoStartWithWindows: false, gfxProfile: 'normal',
  bot: { telegramToken: '', telegramChatId: '', discordWebhook: '' },
};
let store = { accounts: [], favorites: [], squads: [], macros: [], linkHistory: [], persistedSessions: {}, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) };

function loadStore() {
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  } catch (_) {
    try { data = JSON.parse(fs.readFileSync(STORE_FILE + '.bak', 'utf8')); console.error('[store] store.json korup, pulih dari .bak'); } catch (_) { data = null; }
  }
  try {
    if (!data) throw new Error('store kosong');
    store = {
      accounts: Array.isArray(data.accounts) ? data.accounts : [],
      favorites: Array.isArray(data.favorites) ? data.favorites : [],
      squads: Array.isArray(data.squads) ? data.squads : [],
      macros: Array.isArray(data.macros) ? data.macros : [],
      linkHistory: Array.isArray(data.linkHistory) ? data.linkHistory : [],
      persistedSessions: (data.persistedSessions && typeof data.persistedSessions === 'object') ? data.persistedSessions : {},
      settings: Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), data.settings || {}),
    };
    store.settings.bot = Object.assign({}, DEFAULT_SETTINGS.bot, (data.settings && data.settings.bot) || {});
    store.settings.autoTile = Object.assign({ enabled: true, mode: 'tile', cols: 0, border: 'border' }, store.settings.autoTile || {});
    if (!['fit', 'fixed', 'mini', 'tile', 'tiny', 'micro320'].includes(store.settings.autoTile.mode)) store.settings.autoTile.mode = 'tile';
    store.settings.autoTile.cols = Math.max(0, Math.min(8, Math.trunc(Number(store.settings.autoTile.cols) || 0)));
    // SSD-friendly: Auto Kuras RAM minimum 5 menit (model lama 1 menit dari Mode Hemat lama).
    store.settings.trimIntervalMin = Math.max(5, Math.min(60, Math.trunc(Number(store.settings.trimIntervalMin) || 5)));
    store.settings.autoTile.border = store.settings.autoTile.border === 'noborder' ? 'noborder' : 'border';
    if (store.settings.borderMode !== 'noborder' && store.settings.borderMode !== 'border') store.settings.borderMode = store.settings.autoTile.border;
    // One-time migration: untouched default (fit + auto cols) upgrades to the mini tile default.
    if (store.settings.autoTile.mode === 'fit' && store.settings.autoTile.cols === 0 && !store.settings.autoTile._miniDefault) {
      store.settings.autoTile.mode = 'tile';
      store.settings.autoTile._miniDefault = true;
    }
  } catch (_) { /* first run */ }
}
function saveStore() {
  // Atomic write: tmp file, rotate last-good to .bak, rename into place.
  try {
    const tmp = STORE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    try { if (fs.existsSync(STORE_FILE)) fs.renameSync(STORE_FILE, STORE_FILE + '.bak'); } catch (_) {}
    fs.renameSync(tmp, STORE_FILE);
  } catch (e) { console.error('[store] saveStore gagal:', e && e.message); }
}
function fetchTO(url, opts, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms || 12000);
  const o = Object.assign({}, opts || {}, { signal: controller.signal });
  return fetch(url, o).finally(() => clearTimeout(timer));
}
let secretPlainFallbackUsed = false;
let secretPlainWarned = false;
const BOT_MASK = '••••••••';
function encSecret(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) return 'dpapi:' + safeStorage.encryptString(String(plain)).toString('base64');
  } catch (_) {}
  // DPAPI unavailable: base64 fallback is NOT encryption. Warn once, visibly.
  secretPlainFallbackUsed = true;
  if (!secretPlainWarned) {
    secretPlainWarned = true;
    try { log('warn', 'DPAPI tidak tersedia — secret disimpan dengan fallback base64 (kurang aman).'); } catch (_) { console.error('[secret] DPAPI unavailable, plain fallback'); }
  }
  return 'plain:' + Buffer.from(String(plain), 'utf8').toString('base64');
}
function decSecret(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('dpapi:')) return safeStorage.decryptString(Buffer.from(stored.slice(6), 'base64'));
    if (stored.startsWith('plain:')) return Buffer.from(stored.slice(6), 'base64').toString('utf8');
  } catch (_) {}
  return '';
}
loadStore();
// Single instance: a second launch just focuses the existing window
// (prevents two processes fighting over store.json and the mutex holder).
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) app.quit();
app.on('second-instance', () => showWindow());

let win = null, tray = null;
function send(ch, data) { try { if (win && !win.isDestroyed()) win.webContents.send(ch, data); } catch (_) {} }
const logBuffer = [];
function redactSecrets(s) {
  return String(s == null ? '' : s)
    .replace(/\.ROBLOSECURITY=[^\s;]+/gi, '.ROBLOSECURITY=<redacted>')
    .replace(/gameinfo:[^\s+]+/gi, 'gameinfo:<redacted>')
    .replace(/[A-Za-z0-9_\-]{40,}/g, '<redacted40+>');
}
function getReportsDir() {
  try { if (app.isPackaged) return path.join(path.dirname(process.execPath), 'reports'); } catch (_) {}
  return path.join(app.getPath('userData'), 'reports');
}
let lastReportAt = 0;
function writeErrorReport(kind, detail) {
  try {
    const dir = getReportsDir();
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = path.join(dir, 'report-' + stamp + '-' + kind + '.txt');
    const lines = [
      'EgsyRob Error Report',
      'Time: ' + now.toISOString(),
      'Kind: ' + kind,
      'App: ' + app.getVersion() + ' (Electron ' + process.versions.electron + ')',
      'OS: ' + os.type() + ' ' + os.release() + ' ' + os.arch() + ' | CPU threads: ' + os.cpus().length,
      'Free RAM: ' + (os.freemem() / 1073741824).toFixed(2) + ' GB / ' + (os.totalmem() / 1073741824).toFixed(2) + ' GB',
      'Client: ' + (resolveClient() || '(not detected)'),
      'Win32 available: ' + win32.available,
    ];
    if (detail) lines.push('', 'Detail:', redactSecrets(detail).slice(0, 3000));
    lines.push('', 'Sessions:', JSON.stringify(serializeSessions(), null, 1).slice(0, 3000));
    lines.push('', 'Settings (no secrets):', JSON.stringify({ autoTile: store.settings.autoTile, stealthTaskbar: store.settings.stealthTaskbar, trimIntervalMin: store.settings.trimIntervalMin, waveDelaySec: store.settings.waveDelaySec }, null, 1));
    lines.push('', 'Recent app logs (newest last):');
    for (const e of logBuffer.slice(-80)) lines.push('[' + new Date(e.ts).toISOString() + '] ' + e.type + ': ' + redactSecrets(e.msg).slice(0, 300));
    try {
      const logDir = path.join(process.env.LOCALAPPDATA || '', 'Roblox', 'logs');
      const files = fs.readdirSync(logDir).filter((f) => f.endsWith('_last.log')).map((f) => path.join(logDir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      if (files[0]) {
        lines.push('', 'Newest Roblox log: ' + path.basename(files[0]) + ' (tail 80, redacted)');
        for (const ln of fs.readFileSync(files[0], 'utf8').split(/\r?\n/).slice(-80)) lines.push(redactSecrets(ln).slice(0, 300));
      }
    } catch (_) {}
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
    try {
      const reps = fs.readdirSync(dir).filter((f) => f.startsWith('report-')).map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      for (const old of reps.slice(20)) { try { fs.unlinkSync(old); } catch (_) {} }
    } catch (_) {}
    lastReportAt = Date.now();
    return file;
  } catch (e) { console.error('[report] gagal menulis:', e && e.message); return ''; }
}
function maybeWriteReport(kind, detail) {
  if (Date.now() - lastReportAt < 8000) return '';
  return writeErrorReport(kind, detail);
}
function log(type, msg) {
  const entry = { ts: Date.now(), type, msg: String(msg) };
  logBuffer.push(entry);
  if (logBuffer.length > 200) logBuffer.splice(0, logBuffer.length - 200);
  send('log', entry);
  if (type === 'error') maybeWriteReport('app-error', msg);
}

// ---------------- Roblox client resolution ----------------
function clientCandidates() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dirs = [];
  const roots = [path.join(local, 'Roblox', 'Versions'), path.join(local, 'Bloxstrap', 'Versions'), path.join(local, 'Fishstrap', 'Versions')];
  for (const root of roots) {
    try {
      for (const name of fs.readdirSync(root)) {
        const exe = path.join(root, name, 'RobloxPlayerBeta.exe');
        if (fs.existsSync(exe)) {
          let mtime = 0; try { mtime = fs.statSync(exe).mtimeMs; } catch (_) {}
          // A build folder without RobloxPlayerBeta.dll next to the exe is broken/incomplete.
          const hasDll = fs.existsSync(path.join(root, name, 'RobloxPlayerBeta.dll'));
          dirs.push({ exe, mtime, hasDll });
        }
      }
    } catch (_) {}
  }
  dirs.sort((a, b) => (Number(b.hasDll) - Number(a.hasDll)) || (b.mtime - a.mtime));
  return dirs.map((d) => d.exe);
}
function resolveClient() {
  const custom = store.settings.clientPath;
  if (custom && fs.existsSync(custom)) return custom;
  const list = clientCandidates();
  return list[0] || '';
}

// ---------------- Roblox HTTP helpers ----------------
function cleanCookie(c) {
  if (!c) return '';
  let s = String(c).trim();
  const m = s.match(/\.ROBLOSECURITY\s*=\s*([^;\s]+)/i);
  if (m) return m[1];
  s = s.split(';')[0].trim();
  const parts = s.split(':');
  if (parts.length >= 3 && parts[2]) return parts[2].trim().split(/[\s=]/)[0];
  return s;
}
async function fetchAuthTicket(cookie) {
  // Format current Roblox auth API expects (matches working alt managers):
  // Content-Type: application/json + RBXAuthenticationNegotiation: 1 + Referer,
  // otherwise the endpoint answers 400/415/403.
  const url = 'https://auth.roblox.com/v1/authentication-ticket/';
  const baseHeaders = {
    Cookie: '.ROBLOSECURITY=' + cookie,
    'User-Agent': UA,
    'Content-Type': 'application/json',
    'RBXAuthenticationNegotiation': '1',
    Referer: 'https://www.roblox.com/',
  };
  let res = await fetchTO(url, { method: 'POST', headers: baseHeaders, body: '' });
  const csrf = res.headers.get('x-csrf-token');
  if (!csrf) throw new Error('Gagal mendapatkan token CSRF Roblox (HTTP ' + res.status + '). Cookie mungkin kedaluwarsa / sudah tidak valid.');
  res = await fetchTO(url, { method: 'POST', headers: Object.assign({}, baseHeaders, { 'x-csrf-token': csrf }), body: '' });
  const ticket = res.headers.get('rbx-authentication-ticket');
  if (!ticket) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 120).replace(/\s+/g, ' '); } catch (_) {}
    throw new Error('Gagal mendapatkan auth ticket Roblox (HTTP ' + res.status + ')' + (detail ? ': ' + detail : '') + '. Periksa cookie akun.');
  }
  return ticket;
}
async function fetchIdentity(cookie) {
  const headers = { Cookie: '.ROBLOSECURITY=' + cookie, 'User-Agent': UA };
  const uRes = await fetchTO('https://users.roblox.com/v1/users/authenticated', { headers });
  if (!uRes.ok) throw new Error('Cookie tidak valid / kedaluwarsa (HTTP ' + uRes.status + ')');
  const u = await uRes.json();
  let robux = null;
  try {
    const rRes = await fetchTO('https://economy.roblox.com/v1/users/' + u.id + '/currency', { headers });
    if (rRes.ok) { const r = await rRes.json(); robux = typeof r.robux === 'number' ? r.robux : null; }
  } catch (_) {}
  return { userId: u.id, username: u.name, displayName: u.displayName || u.name, robux };
}
async function lookupUniverseRootPlace(universeId) {
  const res = await fetchTO('https://games.roblox.com/v1/games?universeIds=' + encodeURIComponent(universeId), { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const data = await res.json();
  const g = data && Array.isArray(data.data) && data.data[0];
  return g && g.rootPlaceId ? String(g.rootPlaceId) : null;
}
// Resolve a roblox.com/share?code=...&type=Server (or ExperienceInvite) link into
// { placeId, linkCode, jobId, status } via apis.roblox.com/sharelinks/v1/resolve-link.
// That service issues its OWN csrf token (auth.roblox.com tokens are rejected there),
// so: POST -> on 403 read x-csrf-token from the response -> retry with it.
async function resolveShareLink(cookie, code, linkType) {
  const url = 'https://apis.roblox.com/sharelinks/v1/resolve-link';
  const type = linkType || 'Server';
  const headers = {
    Cookie: '.ROBLOSECURITY=' + cookie,
    'User-Agent': UA,
    'Content-Type': 'application/json',
    Origin: 'https://www.roblox.com',
    Referer: 'https://www.roblox.com/share-links',
  };
  const payload = JSON.stringify({ linkId: code, linkType: type });
  let res = await fetchTO(url, { method: 'POST', headers, body: payload });
  if (res.status === 403) {
    const csrf = res.headers.get('x-csrf-token');
    if (csrf) res = await fetchTO(url, { method: 'POST', headers: Object.assign({}, headers, { 'x-csrf-token': csrf }), body: payload });
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 160).replace(/\s+/g, ' '); } catch (_) {}
    throw new Error('Gagal resolve link share (HTTP ' + res.status + ')' + (detail ? ': ' + detail : ''));
  }
  const json = await res.json();
  const data = json.privateServerInviteData || json.serverData || json.experienceInviteData || json.notificationExperienceInviteData || json;
  let placeId = data.placeId ? String(data.placeId) : '';
  if (!placeId && data.universeId) placeId = (await lookupUniverseRootPlace(data.universeId)) || '';
  const jobId = data.instanceId || data.gameInstanceId || data.serverId || '';
  return {
    placeId,
    universeId: data.universeId ? String(data.universeId) : '',
    linkCode: data.linkCode ? String(data.linkCode) : '',
    jobId: jobId ? String(jobId) : '',
    status: data.status ? String(data.status) : '',
  };
}
async function lookupGame(placeId) {
  const res = await fetchTO('https://games.roblox.com/v1/games/multiget-place-details?placeIds=' + encodeURIComponent(placeId), { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const data = await res.json();
  const g = Array.isArray(data) && data[0];
  return g ? { placeId: g.placeId, name: g.name, rootPlaceId: g.rootPlaceId } : null;
}

// ---------------- sessions / process monitor ----------------
/** accountId -> {accountId,pid,hwnd,title,ramMb,placeId,jobId,startedAt,dcCount,status,url,gameName,intentional} */
const sessions = new Map();
const authFailRetries = new Map();
let lastSnapshot = { procs: [], robloxRamMb: 0, drives: [], cacheMb: 0, cacheFiles: 0 };
let lastDrivesAt = 0, lastCacheAt = 0;
let snapshotInFlight = false;
let cpuPrev = null;

function drivesInfo() {
  const out = [];
  for (const letter of ['C', 'D', 'E', 'F', 'G']) {
    try {
      const st = fs.statfsSync(letter + ':\\');
      out.push({ drive: letter, freeGb: Math.round((st.bsize * st.bavail) / 1073741824) });
    } catch (_) {}
  }
  return out;
}
function cacheInfo() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'Roblox', 'logs');
  let bytes = 0, files = 0;
  const walk = (dir, depth) => {
    if (depth > 3 || files > 4000) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else { try { bytes += fs.statSync(p).size; files++; } catch (_) {} }
    }
  };
  walk(base, 0);
  return { cacheMb: Math.round(bytes / 1048576), cacheFiles: files };
}
function snapshotRoblox() {
  // Returns null on failure (timeout/exec/parse) — distinct from a legitimately empty
  // process list ([]), so the monitor never mistakes a failed snapshot for "all closed".
  return new Promise((resolve) => {
    const script = "Get-Process -Name RobloxPlayerBeta -ErrorAction SilentlyContinue | ForEach-Object { try { [PSCustomObject]@{ pid=$_.Id; hwnd=[int64]$_.MainWindowHandle; title=$_.MainWindowTitle; ramMB=[math]::Round($_.WorkingSet64/1MB); startMs=([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds() } } catch {} } | ConvertTo-Json -Compress";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 9000, windowsHide: true }, (err, stdout) => {
      if (err) { resolve(null); return; }
      if (!stdout || !stdout.trim()) { resolve([]); return; }
      try {
        const parsed = JSON.parse(stdout);
        const procs = (Array.isArray(parsed) ? parsed : [parsed]).filter((p) => p && p.pid);
        resolve(procs.map((p) => ({ pid: p.pid, hwnd: Number(p.hwnd) || 0, title: p.title || '', ramMb: p.ramMB || 0, startTime: p.startMs || 0 })));
      } catch (_) { resolve(null); }
    });
  });
}
let snapFailStreak = 0;
let monitorTickLastError = '';
let startupAdoptDone = false;
let lastPersistedJson = '';
function persistSessions() {
  try {
    const obj = {};
    for (const s of sessions.values()) {
      if (!s.pid || (s.status && s.status !== 'running' && s.status !== 'launching' && s.status !== 'dc')) continue;
      obj[s.accountId] = { pid: s.pid, placeId: s.placeId || '', jobId: s.jobId || '', startedAt: s.startedAt || Date.now(), dcCount: s.dcCount || 0, gameName: s.gameName || '', target: s.target || null };
    }
    const json = JSON.stringify(obj);
    if (json !== lastPersistedJson) {
      lastPersistedJson = json;
      store.persistedSessions = obj;
      saveStore();
    }
  } catch (_) {}
}
function adoptPersistedSessions(procs) {
  const saved = store.persistedSessions || {};
  for (const [accountId, ps] of Object.entries(saved)) {
    if (sessions.has(accountId)) continue;
    if (!store.accounts.find((a) => a.id === accountId)) continue;
    let proc = procs.find((p) => p.pid === ps.pid && p.hwnd);
    let adoptedPid = ps.pid;
    if (!proc) {
      const tracked = new Set(Array.from(sessions.values()).map((x) => x.pid));
      proc = procs.filter((p) => !tracked.has(p.pid) && p.hwnd && p.startTime && ps.startedAt && p.startTime >= ps.startedAt - 3000 && p.startTime <= ps.startedAt + 180000)
        .sort((a, b) => a.startTime - b.startTime)[0];
      if (proc) adoptedPid = proc.pid;
    }
    if (!proc) continue;
    sessions.set(accountId, {
      accountId, pid: adoptedPid, hwnd: proc.hwnd || 0, title: proc.title || '', ramMb: proc.ramMb || 0,
      placeId: ps.placeId || '', jobId: ps.jobId || '', startedAt: ps.startedAt || Date.now(), dcCount: ps.dcCount || 0,
      status: 'running', seenRunning: true, missingCount: 0, gameName: ps.gameName || '', target: ps.target || null, intentional: false,
    });
    log('info', 'Sesi ' + accountLabel(accountId) + ' dari run sebelumnya dilanjutkan (PID ' + adoptedPid + ') — tidak akan di-launch ulang.');
  }
}
function handleAuthFail(s, accountId, reason) {
  if (!s._authFailLogged) {
    s._authFailLogged = true;
    log('error', 'Sesi ' + accountLabel(accountId) + ' gagal autentikasi di client (' + reason + ') — laporan error dibuat. Cek cookie akun (mungkin kedaluwarsa) atau tunggu sesaat lalu coba lagi.');
    writeErrorReport('auth-failed', 'account=' + accountLabel(accountId) + ' reason=' + reason + ' place=' + (s.placeId || '-') + ' pid=' + s.pid);
  }
  if (!s._authRetrying) {
    const tries = authFailRetries.get(accountId) || 0;
    if (tries < 2) {
      s._authRetrying = true;
      authFailRetries.set(accountId, tries + 1);
      const target = Object.assign({}, s.target || {});
      const delay = engines.afk.on ? Math.max(2, engines.afk.rejoinDelaySec || 10) * 1000 : 5000;
      log('warn', 'Mencoba ulang sesi ' + accountLabel(accountId) + ' dengan ticket segar (percobaan ' + (tries + 1) + '/2)…');
      const stopGen = emergencyStopGen;
      setTimeout(async () => {
        if (stopGen !== emergencyStopGen) { log('info', 'Relaunch auth-gagal ' + accountLabel(accountId) + ' dibatalkan (emergency stop).'); return; }
        await stopSession(accountId).catch(() => {});
        await sleep(Math.min(delay, 10000));
        if (stopGen !== emergencyStopGen) { log('info', 'Relaunch auth-gagal ' + accountLabel(accountId) + ' dibatalkan (emergency stop).'); return; }
        launchAccount(accountId, target, { isRejoin: true }).catch((e) => log('error', 'Relaunch auth-gagal: ' + e.message));
      }, delay);
    }
  }
}
function serializeSessions() {
  return Array.from(sessions.values()).map((s) => ({
    accountId: s.accountId, pid: s.pid, hwnd: s.hwnd, title: s.title, ramMb: s.ramMb || 0,
    placeId: s.placeId, jobId: s.jobId, startedAt: s.startedAt, dcCount: s.dcCount || 0,
    status: s.status, gameName: s.gameName || '', target: s.target || null,
  }));
}
function cpuPercentNow() {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const c of cpus) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
  if (!cpuPrev || total === cpuPrev.total) return 0;
  const pct = 100 * (1 - (idle - cpuPrev.idle) / (total - cpuPrev.total));
  cpuPrev = { idle, total };
  return Math.max(0, Math.min(100, Math.round(pct)));
}
async function monitorTick() {
  if (snapshotInFlight) return;
  snapshotInFlight = true;
  try {
    const procs = await snapshotRoblox();
    if (procs === null) {
      // Snapshot failed (PowerShell error/timeout): keep last known process list,
      // do NOT transition any session to DC/error on a failed snapshot.
      snapFailStreak++;
      if (snapFailStreak === 1) log('warn', 'Snapshot proses Roblox gagal sesaat — status sesi dipertahankan.');
      const totalMem0 = os.totalmem(), freeMem0 = os.freemem();
      send('monitor:update', {
        procs: lastSnapshot.procs, robloxRamMb: lastSnapshot.robloxRamMb,
        cpuPercent: cpuPercentNow(), ramPercent: totalMem0 ? Math.round((1 - freeMem0 / totalMem0) * 100) : 0,
        ramUsedGb: ((totalMem0 - freeMem0) / 1073741824).toFixed(1), ramTotalGb: (totalMem0 / 1073741824).toFixed(1),
        drives: lastSnapshot.drives, cacheMb: lastSnapshot.cacheMb, cacheFiles: lastSnapshot.cacheFiles,
        sessions: serializeSessions(), win32Available: win32.available, snapshotError: true, ts: Date.now(),
      });
      return;
    }
    snapFailStreak = 0;
    if (!startupAdoptDone) { startupAdoptDone = true; adoptPersistedSessions(procs); }
    const byPid = new Map(procs.map((p) => [p.pid, p]));
    const robloxRamMb = procs.reduce((s, p) => s + (p.ramMb || 0), 0);
    lastSnapshot = Object.assign({}, lastSnapshot, { procs, robloxRamMb });

    // auto trim schedule
    if (engines.perf.autoTrim && procs.length && Date.now() - lastTrimAt >= Math.max(30, engines.perf.trimIntervalMin * 60) * 1000) {
      trimRamAll(procs);
    }

    for (const [accountId, s] of Array.from(sessions.entries())) {
      const p = byPid.get(s.pid);
      // User closed the game window manually: process may linger windowless (tray).
      // After 2 snapshots with no window (having had one before), treat session as closed.
      if (p && !p.hwnd && s._hadWindow && s.status !== 'closed') {
        s.noWindowCount = (s.noWindowCount || 0) + 1;
        if (s.noWindowCount >= 2) {
          s.status = 'closed';
          s.hwnd = 0;
          log('info', 'Sesi ' + accountLabel(accountId) + ' ditutup dari aplikasi Roblox (jendela ditutup pengguna) — dikeluarkan dari akun berjalan.');
          scheduleAutoTile();
          continue;
        }
      }
      if (p && p.hwnd) {
        if (s.status === 'closed') {
          s.status = 'running';
          log('info', 'Sesi ' + accountLabel(accountId) + ' muncul lagi — dilanjutkan.');
        }
        s._hadWindow = true;
        s.noWindowCount = 0;
      }
      if (p) {
        const becameRunning = !s.seenRunning;
        const hadHwnd = !!s.hwnd;
        s.seenRunning = true;
        s.missingCount = 0;
        s.hwnd = p.hwnd || s.hwnd; s.title = p.title || s.title; s.ramMb = p.ramMb; if (s.status !== 'closed') s.status = 'running';
        if (s._trackPid !== s.pid) {
          // PID baru (handoff launcher): reset state turunan per-PID.
          s._trackPid = s.pid; resetJobState(s);
          s._ecoApplied = false; s._muteAppliedPid = 0; s._muteRetryAt = 0; s._ourTitle = ''; s._clientTitle = '';
        }
        {
          const lblT = accountLabel(accountId);
          if (!s._ourTitle && p.title && lblT && p.title.startsWith(lblT + ' — ')) {
            // Judul hasil rename dari run sebelumnya (sesi diadopt): kenali sebagai judul kita.
            s._ourTitle = p.title;
            s._clientTitle = p.title.slice(lblT.length + 3);
            if (s._clientTitle.toLowerCase() !== 'roblox') s.gameName = s._clientTitle;
          } else if (p.title && p.title !== s._ourTitle) {
            s._clientTitle = p.title;
            if (p.title.toLowerCase() !== 'roblox' && !/authentication failed/i.test(p.title)) s.gameName = p.title;
          }
        }
        if (engines.perf.superIrit) {
          win32.setPriority(s.pid, win32.constants.IDLE_PRIORITY_CLASS);
          if (!s.superIritApplied && s.hwnd) {
            s.superIritApplied = true;
            win32.showWindow(s.hwnd, win32.constants.SW_MINIMIZE);
            log('info', 'Mode Hemat: sesi ' + accountLabel(accountId) + ' diminimize + prioritas idle');
          }
        }
        if (becameRunning) scheduleAutoTile();
        if (p.hwnd && !hadHwnd) scheduleAutoTile();
        // OS caps (MuBlox): Job Object hard cap + EcoQoS + mute audio + rename jendela.
        if (capsActive()) ensureSessionJob(s);
        applyEcoToSession(s);
        if (store.settings.muteAllAudio && s._muteAppliedPid !== s.pid && !s._muteInFlight && Date.now() >= (s._muteRetryAt || 0)) {
          s._muteInFlight = true;
          setSessionAudioMute(s, true, () => { s._muteInFlight = false; });
        }
        if (store.settings.autoRenameWindows && p.hwnd) {
          const lbl = accountLabel(accountId);
          const ct = s._clientTitle || p.title || '';
          const inGame = ct && ct.toLowerCase() !== 'roblox' && !/authentication failed/i.test(ct);
          const desired = inGame ? (lbl + ' — ' + ct) : lbl;
          if (p.title !== desired) {
            if (win32.setWindowTitle(p.hwnd, desired)) s._ourTitle = desired;
          }
        }
        if (store.settings.stealthTaskbar && s.hwnd) {
          if (!s.stealth && !s._revealed) hideSessionWindow(s);
          else if (!s.stealth && s._revealed && win32.isIconic(s.hwnd)) { setTaskbarVisible(s.hwnd, false); s.stealth = true; s._revealed = false; }
          else if (s.stealth && !s._revealed) {
            // The client sometimes resets its exstyle when its window is recreated
            // after loading finishes — verify every tick and re-apply if needed.
            const ex = win32.getWindowLong(s.hwnd, GWL_EXSTYLE);
            if (!(ex & WS_EX_TOOL_WINDOW) || (ex & WS_EX_APPWINDOW)) {
              setTaskbarVisible(s.hwnd, false);
              if (!win32.isIconic(s.hwnd)) win32.showWindow(s.hwnd, win32.constants.SW_MINIMIZE);
            }
          }
        }
        if (p.title && p.title !== s._ourTitle && p.title.toLowerCase() !== 'roblox' && !/authentication failed/i.test(p.title) && !s._inGame) { s._inGame = true; s._rejoinStreak = 0; scheduleAutoTile(); }
        if (p.title && /authentication failed/i.test(p.title)) handleAuthFail(s, accountId, 'Authentication Failed 403');
        // NOTE: no RAM/title heuristic here — legit lobby sessions also sit at
        // title "Roblox" with low working set after trims (stress-test false positive).
        else if (p.title !== s._ourTitle) {
          // Judul rename-kita sendiri bukan sinyal "auth pulih": jangan reset
          // hitungan retry auth tiap tick (bisa loop relaunch tanpa batas).
          s._authFailLogged = false;
          s._authRetrying = false;
          if (p.title && p.title.toLowerCase() !== 'roblox') authFailRetries.delete(accountId);
        }
      } else if (!s.seenRunning) {
        // The spawned launcher may hand off to the real player process (different PID).
        // Adopt a recently-started untracked Roblox process instead of declaring DC.
        const trackedPids = new Set(Array.from(sessions.values()).map((x) => x.pid));
        const cand = procs.filter((x) => !trackedPids.has(x.pid) && x.hwnd && x.startTime && x.startTime >= s.startedAt - 3000 && x.startTime <= s.startedAt + 30000)
          .sort((a, b) => a.startTime - b.startTime)[0];
        if (cand) {
          s.pid = cand.pid; s.seenRunning = true; s.status = 'running';
          s.hwnd = cand.hwnd || 0; s.title = cand.title || ''; s.ramMb = cand.ramMb || 0;
          if (cand.title && cand.title.toLowerCase() !== 'roblox') s.gameName = cand.title;
          log('info', 'Sesi ' + accountLabel(accountId) + ' kini melacak proses PID ' + cand.pid + ' (handoff launcher)');
          scheduleAutoTile();
        } else if (Date.now() - s.startedAt > 20000 && s.status !== 'error') {
          s.status = 'error';
          log('error', 'Sesi ' + accountLabel(accountId) + ' gagal muncul (proses keluar lebih awal — cek client/cookie)');
        }
      } else if (s.seenRunning && (s.status === 'running' || s.status === 'launching')) {
        // Require 2 consecutive successful snapshots without this PID before declaring DC.
        s.missingCount = (s.missingCount || 0) + 1;
        if (s.missingCount >= 2) {
          const trackedNow = new Set(Array.from(sessions.values()).map((x) => x.pid));
          const candD = procs.filter((x) => !trackedNow.has(x.pid) && x.hwnd && x.startTime && x.startTime >= s.startedAt - 3000 && x.startTime <= s.startedAt + 120000).sort((a, b) => a.startTime - b.startTime)[0];
          if (candD) {
            s.pid = candD.pid; s.missingCount = 0; s.hwnd = candD.hwnd || 0; s.title = candD.title || ''; s.ramMb = candD.ramMb || 0;
            log('info', 'Sesi ' + accountLabel(accountId) + ' beralih ke proses handoff PID ' + candD.pid);
            scheduleAutoTile();
          } else {
        // process gone without our stop -> DC
        s.dcCount = (s.dcCount || 0) + 1;
        s.status = 'dc';
        s.hwnd = 0;
        scheduleAutoTile();
        log('warn', 'Sesi ' + (accountLabel(accountId)) + ' terputus (DC #' + s.dcCount + ')' + (s.placeId ? ' di place ' + s.placeId : ''));
        s._rejoinStreak = (s._rejoinStreak || 0) + 1;
        if (engines.afk.on && engines.afk.autoRejoin && s.target && s._rejoinStreak > 5) {
          log('warn', 'Auto-Rejoin ' + accountLabel(accountId) + ' dihentikan setelah 5x gagal berturut-turut (link private kedaluwarsa/sesi habis?) — launch manual untuk mencoba lagi.');
        } else if (engines.afk.on && engines.afk.autoRejoin && s.target) {
          const delay = Math.max(2, engines.afk.rejoinDelaySec || 10) * 1000;
          const accId = accountId, target = s.target;
          const stopGenDc = emergencyStopGen;
          setTimeout(() => {
            const cur = sessions.get(accId);
            if (cur && cur.status === 'dc' && engines.afk.on && stopGenDc === emergencyStopGen) {
              log('info', 'Auto-Rejoin: meluncurkan ulang ' + accountLabel(accId) + '…');
              launchAccount(accId, target, { isRejoin: true }).catch((e) => log('error', 'Auto-Rejoin gagal: ' + e.message));
            }
          }, delay);
        }
        }
        }
      }
    }

    // Lepas Job Object milik PID yang sudah tidak terlacak (handoff/DC/stop).
    {
      const tracked = new Set(Array.from(sessions.values()).map((x) => x.pid));
      for (const pid of Array.from(sessionJobs.keys())) if (!tracked.has(pid)) releaseSessionJob(pid);
    }

    persistSessions();
    const totalMem = os.totalmem(), freeMem = os.freemem();
    const nowMs = Date.now();
    if (nowMs - lastDrivesAt > 30000) { lastDrivesAt = nowMs; lastSnapshot.drives = drivesInfo(); }
    if (nowMs - lastCacheAt > 60000) {
      lastCacheAt = nowMs;
      const ci = cacheInfo();
      lastSnapshot.cacheMb = ci.cacheMb; lastSnapshot.cacheFiles = ci.cacheFiles;
    }

    send('monitor:update', {
      procs,
      robloxRamMb,
      cpuPercent: cpuPercentNow(),
      ramPercent: totalMem ? Math.round((1 - freeMem / totalMem) * 100) : 0,
      ramUsedGb: ((totalMem - freeMem) / 1073741824).toFixed(1),
      ramTotalGb: (totalMem / 1073741824).toFixed(1),
      drives: lastSnapshot.drives,
      cacheMb: lastSnapshot.cacheMb, cacheFiles: lastSnapshot.cacheFiles,
      sessions: serializeSessions(),
      win32Available: win32.available,
      ts: Date.now(),
    });
  } catch (e) {
    // Jangan telan diam-diam: error di tick = UI tidak menerima status sesi.
    // Log sekali per pesan agar tidak spam, tapi tetap terlihat di panel log.
    const msg = 'Monitor tick error: ' + (e && e.message ? e.message : String(e));
    if (msg !== monitorTickLastError) {
      monitorTickLastError = msg;
      try { log('error', msg); } catch (_) {}
    }
  } finally { snapshotInFlight = false; }
}
function accountLabel(id) {
  const a = store.accounts.find((x) => x.id === id);
  return a ? (a.label || a.username || 'Akun') : 'Akun';
}
function trackedHwnds(accountIds) {
  const out = [];
  for (const s of sessions.values()) {
    if (s.status !== 'running' && s.status !== 'launching') continue;
    if (accountIds && accountIds.length && !accountIds.includes(s.accountId)) continue;
    const p = lastSnapshot.procs.find((x) => x.pid === s.pid);
    const hwnd = (p && p.hwnd) || s.hwnd;
    if (hwnd) out.push({ accountId: s.accountId, pid: s.pid, hwnd });
  }
  return out;
}

// ---------------- multi-instance mutex ----------------
// Roblox guards single-instance with named mutexes (ROBLOX_singletonEvent /
// ROBLOX_singletonMutex). Pre-creating them (without ownership) from this app
// lets every subsequent client launch normally instead of forwarding/exiting.
let mutexHolder = null, mutexHandles = [], mutexEnsured = false;
function ensureMultiMutex() {
  if (mutexEnsured) return;
  mutexEnsured = true;
  // Terminate only STALE windowless tray/background Roblox processes (>30s old, no window):
  // recent windowless processes may be games still loading and must not be killed.
  try {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Process -Name RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -eq 0 -and $_.StartTime -lt (Get-Date).AddSeconds(-30) } | Stop-Process -Force -ErrorAction SilentlyContinue"],
      { windowsHide: true });
  } catch (_) {}
  // Primary: hold the named mutexes directly in this process via koffi (no orphan helper).
  if (win32.available) {
    for (const name of ['ROBLOX_singletonEvent', 'ROBLOX_singletonMutex']) {
      const h = win32.createNamedMutex(name);
      if (h) mutexHandles.push(h);
    }
  }
  if (mutexHandles.length) {
    log('info', 'Multi-instance mutex aktif (ROBLOX_singletonEvent). Bila Roblox sudah terlanjur terbuka sebelum aplikasi ini jalan, tutup semua jendela Roblox dulu lalu launch ulang dari aplikasi ini.');
    return;
  }
  // Fallback: small PowerShell holder that exits by itself when this app dies.
  const holderScript = "$a = New-Object System.Threading.Mutex($false,'ROBLOX_singletonEvent'); $b = New-Object System.Threading.Mutex($false,'ROBLOX_singletonMutex'); $pp = [int]$env:BC_PARENT_PID; while ($pp -le 0 -or (Get-Process -Id $pp -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 5 }";
  try {
    mutexHolder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', holderScript], {
      windowsHide: true, stdio: 'ignore',
      env: Object.assign({}, process.env, { BC_PARENT_PID: String(process.pid) }),
    });
    mutexHolder.on('error', () => { mutexEnsured = false; });
    log('info', 'Multi-instance mutex aktif via holder (fallback).');
  } catch (e) {
    log('warn', 'Gagal membuat mutex multi-instance: ' + e.message);
    mutexEnsured = false;
  }
}

// ---------------- launch ----------------
function buildPlaceLauncherUrl(t, trackerId) {
  const base = 'https://assetgame.roblox.com/game/PlaceLauncher.ashx?';
  const placeId = t.placeId ? String(t.placeId) : '';
  const jobId = t.jobId ? String(t.jobId) : '';
  const linkCode = t.linkCode ? String(t.linkCode) : '';
  const accessCode = t.accessCode ? String(t.accessCode) : '';
  if ((linkCode || accessCode) && placeId) {
    return base + 'request=RequestPrivateGame&placeId=' + encodeURIComponent(placeId) + '&accessCode=' + encodeURIComponent(accessCode) + '&linkCode=' + encodeURIComponent(linkCode || accessCode);
  }
  if (jobId) return base + 'request=RequestGameJob&browserTrackerId=' + trackerId + '&gameId=' + encodeURIComponent(jobId) + (placeId ? '&placeId=' + encodeURIComponent(placeId) : '');
  if (placeId) return base + 'request=RequestGame&browserTrackerId=' + trackerId + '&placeId=' + encodeURIComponent(placeId) + '&isPlayTogetherGame=false';
  return '';
}
function linkKind(t) {
  if (t.shareCode) return 'share';
  if (t.linkCode || t.accessCode) return 'private';
  if (t.jobId) return 'job';
  if (t.placeId) return 'place';
  return 'lobby';
}
function recordLinkHistory(t) {
  try {
    const url = (t.url || '').trim();
    const placeId = t.placeId ? String(t.placeId) : '';
    const jobId = t.jobId ? String(t.jobId) : '';
    const linkCode = t.linkCode || t.accessCode || '';
    if (!url && !placeId && !jobId && !linkCode) return;
    const key = url || [placeId, jobId, linkCode].filter(Boolean).join('|');
    const now = Date.now();
    const existing = store.linkHistory.find((e) => e.key === key || (url && e.url === url));
    const entry = {
      id: existing ? existing.id : 'lnk' + now.toString(36) + Math.random().toString(36).slice(2, 6),
      key, url,
      label: existing ? (existing.label || '') : '',
      name: t.gameName || (existing && existing.name) || '',
      placeId, jobId,
      linkCode: t.linkCode || '', accessCode: t.accessCode || '',
      shareCode: t.shareCode || '', linkType: t.linkType || '',
      kind: linkKind(t),
      useCount: existing ? (existing.useCount || 0) + 1 : 1,
      lastUsedAt: now, createdAt: existing ? existing.createdAt : now,
    };
    store.linkHistory = [entry, ...store.linkHistory.filter((e) => e.id !== entry.id)].slice(0, 50);
    saveStore();
    send('links:update', store.linkHistory);
  } catch (_) {}
}
function buildLaunchUrl(ticket, trackerId, placeLauncherUrl) {
  const ms = Date.now();
  const tail = `+launchtime:${ms}+browsertrackerid:${trackerId}+robloxLocale:en_us+gameLocale:en_us+channel:+LaunchExp:InApp`;
  if (!placeLauncherUrl) return `roblox-player:1+launchmode:app+gameinfo:${ticket}${tail}`;
  return `roblox-player:1+launchmode:play+gameinfo:${ticket}${tail.replace('+launchtime', `+placelauncherurl:${placeLauncherUrl}+launchtime`)}`;
}
const launchInFlight = new Set();
async function launchAccount(accountId, target, opts = {}) {
  const acc = store.accounts.find((a) => a.id === accountId);
  if (!acc) throw new Error('Akun tidak ditemukan');
  if (launchInFlight.has(accountId)) throw new Error('Sesi ' + (acc.label || acc.username || 'akun') + ' sedang diluncurkan — tunggu sebentar.');
  launchInFlight.add(accountId);
  try {
  // Guard sisi-main: jangan spawn proses kedua untuk akun yang masih berjalan
  // (UI sempat tidak menampilkan status berjalan → klik "Main" berulang
  // membuat proses yatim yang tidak terlacak). Status basi dengan proses
  // yang sudah mati tetap boleh diluncurkan ulang.
  const existingSession = sessions.get(accountId);
  if (!opts.isRejoin && existingSession && (existingSession.status === 'running' || existingSession.status === 'launching')) {
    let alive = false;
    try { process.kill(existingSession.pid, 0); alive = true; } catch (_) {}
    const inSnapshot = lastSnapshot.procs.some((p) => p.pid === existingSession.pid);
    const recent = Date.now() - (existingSession.startedAt || 0) < 20000;
    if (alive || inSnapshot || recent) throw new Error('Sesi ' + (acc.label || acc.username || 'akun') + ' sudah berjalan — dilewati (hindari redeem ganda)');
  }
  const cookie = cleanCookie(decSecret(acc.cookieEnc));
  if (!cookie) throw new Error('Akun belum punya cookie .ROBLOSECURITY. Edit akun lalu tempel cookie.');
  const exe = resolveClient();
  if (!exe) throw new Error('Client Roblox (RobloxPlayerBeta.exe) belum terdeteksi. Buka Setelan → Pilih Client.');
  const t = Object.assign({}, target || {});
  let placeId = t.placeId ? String(t.placeId) : '';
  let jobId = t.jobId ? String(t.jobId) : '';
  let linkCode = t.linkCode || t.accessCode || '';

  // Share links carry only an opaque code: resolve to placeId (+ private linkCode / jobId)
  // with this account's cookie before building the launch URL.
  if ((t.linkCode || t.accessCode) && !placeId) {
    const code = t.linkCode || t.accessCode;
    const resolved = await resolveShareLink(cookie, code, t.linkType || 'Server');
    if (!resolved.placeId) throw new Error('Link share tidak bisa di-resolve ke placeId. Tempel link game lengkap (ada /games/<id>/...) sebagai gantinya.');
    t.placeId = resolved.placeId;
    if (resolved.linkCode) t.linkCode = resolved.linkCode;
    if (resolved.jobId && !t.jobId) t.jobId = resolved.jobId;
    if (resolved.status && resolved.status.toLowerCase() !== 'valid') log('warn', 'Status link share: ' + resolved.status + ' (tetap mencoba masuk, seperti browser)');
    log('success', 'Link share ter-resolve → place ' + resolved.placeId + (resolved.jobId ? ' · server ' + resolved.jobId.slice(0, 8) + '…' : resolved.linkCode ? ' · private server' : ''));
  }

  // Normalize target locals AFTER share resolution so session/log metadata matches the real launch.
  placeId = t.placeId ? String(t.placeId) : placeId;
  jobId = t.jobId ? String(t.jobId) : jobId;
  linkCode = t.linkCode || t.accessCode || linkCode;
  if (!store.accounts.find((a) => a.id === accountId)) throw new Error('Akun sudah dihapus saat peluncuran dibatalkan.');
  if (placeId && !/^\d+$/.test(placeId)) throw new Error('placeId tidak valid.');
  if (jobId && !/^[A-Za-z0-9\-]+$/.test(jobId)) throw new Error('jobId tidak valid.');
  if (linkCode && !/^[A-Za-z0-9\-_]+$/.test(String(linkCode))) throw new Error('linkCode/accessCode tidak valid.');
  if (!t.gameName && placeId) { try { const g = await lookupGame(placeId); if (g) t.gameName = g.name; } catch (_) {} }

  ensureMultiMutex();
  const ticket = await fetchAuthTicket(cookie);
  if (!store.accounts.find((a) => a.id === accountId)) throw new Error('Akun sudah dihapus saat peluncuran dibatalkan.');
  const trackerId = String(Math.floor(10000000000 + Math.random() * 89999999999));
  const placeLauncherUrl = buildPlaceLauncherUrl(t, trackerId);
  const launchUrl = buildLaunchUrl(ticket, trackerId, placeLauncherUrl);

  // ALL launches use old-join (--app -t <ticket> -j <PlaceLauncher URL>).
  // Empirically (client 0.751): protocol-URI launches crash in SingleInstanceGuard
  // ("Failed to send message ID 49601, error 1400") whenever another Roblox
  // instance is already running, while old-join spawns a direct player process
  // that bypasses the guard entirely — with or without our mutex held.
  const child = placeLauncherUrl
    ? spawn(exe, ['--app', '-t', ticket, '-j', placeLauncherUrl], { detached: true, stdio: 'ignore', windowsHide: false })
    : spawn(exe, ['--app', '-t', ticket], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  const pid = child.pid;
  sessions.set(accountId, {
    accountId, pid, hwnd: 0, title: '', ramMb: 0,
    placeId, jobId, startedAt: Date.now(), dcCount: opts.isRejoin ? ((sessions.get(accountId) || {}).dcCount || 0) : 0,
    _rejoinStreak: opts.isRejoin ? ((sessions.get(accountId) || {})._rejoinStreak || 0) : 0,
    status: 'launching', seenRunning: false, gameName: t.gameName || '', target: Object.assign({}, t), intentional: false,
  });
  log('success', 'Meluncurkan ' + (acc.label || acc.username || 'akun') + (placeId ? ' → place ' + placeId : ' (lobi)') + (jobId ? ' job ' + jobId.slice(0, 8) + '…' : '') + (linkCode ? ' (private server)' : ''));
  if (!opts.isRejoin) recordLinkHistory(t);
  setTimeout(monitorTick, 2500);

  // (Old-join is now the primary launch format; no protocol fallback needed.)
  return { pid, placeId };
  } finally {
    launchInFlight.delete(accountId);
  }
}
async function stopSession(accountId) {
  const s = sessions.get(accountId);
  if (!s) return false;
  s.intentional = true; s.status = 'stopping';
  const pid = s.pid;
  sessions.delete(accountId);
  try { releaseSessionJob(pid); } catch (_) {}
  await new Promise((res) => {
    try { execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => res()); }
    catch (_) { res(); }
  });
  for (let i = 0; i < 15; i++) {
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch (_) {}
    if (!alive) break;
    await sleep(200);
  }
  log('info', 'Menutup sesi ' + accountLabel(accountId));
  return true;
}
async function stopAllSessions() {
  let n = 0;
  for (const id of Array.from(sessions.keys())) { if (await stopSession(id)) n++; }
  return n;
}

// ---------------- perf: RAM trim / priority ----------------
let lastTrimAt = Date.now(), lastTrimFreedMb = 0;
function robloxPids() {
  const fromSessions = Array.from(sessions.values()).map((s) => s.pid);
  const fromProcs = lastSnapshot.procs.map((p) => p.pid);
  return Array.from(new Set([...fromSessions, ...fromProcs].filter(Boolean)));
}
function trimRamAll(procs) {
  const list = procs && procs.length ? procs : lastSnapshot.procs;
  const before = list.reduce((s, p) => s + (p.ramMb || 0), 0);
  let ok = 0;
  for (const p of robloxPids()) { if (win32.emptyWorkingSet(p)) ok++; }
  lastTrimAt = Date.now();
  setTimeout(async () => {
    const now = await snapshotRoblox().catch(() => null);
    const after = now ? now.reduce((s, p) => s + (p.ramMb || 0), 0) : before;
    lastTrimFreedMb = Math.max(0, before - after);
    log('success', 'Kuras RAM: ' + ok + ' proses dipangkas' + (lastTrimFreedMb ? ' (−' + lastTrimFreedMb + ' MB)' : ''));
    send('monitor:update', { perfTrim: { at: lastTrimAt, freedMb: lastTrimFreedMb, procs: ok } });
  }, 1200);
  return ok;
}
function setSuperIrit(on) {
  let screenApplied = false;
  if (on) {
    if (!engines.perf.superIrit) engines.perf.prevTrimMin = engines.perf.trimIntervalMin;
    engines.perf.superIrit = true;
    engines.perf.autoTrim = true;
    engines.perf.trimIntervalMin = 5;
    store.settings.trimIntervalMin = 5; saveStore();
    for (const pid of robloxPids()) win32.setPriority(pid, win32.constants.IDLE_PRIORITY_CLASS);
    try { layoutWindows('screenOff', {}); screenApplied = true; } catch (_) { /* no windows yet — new sessions get minimized by the monitor */ }
    trimRamAll();
    log('success', 'MODE HEMAT RAM AKTIF — semua proses prioritas idle + layar dimatikan (minimize) + Auto Kuras RAM tiap 5 menit. Sesi baru otomatis ikut.');
  } else {
    engines.perf.superIrit = false;
    if (engines.perf.prevTrimMin) { engines.perf.trimIntervalMin = engines.perf.prevTrimMin; engines.perf.prevTrimMin = null; }
    store.settings.trimIntervalMin = engines.perf.trimIntervalMin; saveStore();
    const cls = engines.perf.on ? win32.constants.BELOW_NORMAL_PRIORITY_CLASS : win32.constants.NORMAL_PRIORITY_CLASS;
    for (const pid of robloxPids()) win32.setPriority(pid, cls);
    for (const s of sessions.values()) s.superIritApplied = false;
    try { layoutWindows('screenOn', {}); screenApplied = true; } catch (_) {}
    log('info', 'MODE HEMAT RAM OFF — prioritas & layar dikembalikan normal.');
  }
  pushEngineState();
  return Object.assign(engineState(), { screenApplied });
}
// Unified power-saving mode: replaces the old separate Super Irit / Mode Irit toggles.
// ON  = Mode Performance (below-normal baseline) + SuperIrit stack (idle priority,
//       screens minimized, auto-trim every 1 minute, new sessions included automatically).
// OFF = restore normal priorities + screens, performance mode off.
function setHemat(on) {
  if (on) {
    if (!engines.perf.on) { engines.perf.on = true; setPerformance(true); }
    const r = setSuperIrit(true);
    return Object.assign(engineState(), { screenApplied: r.screenApplied });
  }
  setSuperIrit(false);
  if (engines.perf.on) { engines.perf.on = false; setPerformance(false); }
  pushEngineState();
  return Object.assign(engineState(), { screenApplied: true });
}
// ---------------- OS-level caps (adaptasi MuBlox): Job Object hard RAM/CPU cap, EcoQoS, mute audio per-PID ----------------
function capsFromSettings() {
  const s = store.settings || {};
  let ramMb = Math.trunc(Number(s.hardRamCapMb) || 0);
  if (ramMb > 0 && ramMb < 60) ramMb = 60;
  ramMb = Math.max(0, Math.min(4096, ramMb));
  let cpuPct = Math.trunc(Number(s.hardCpuCapPct) || 0);
  if (cpuPct > 0 && cpuPct < 5) cpuPct = 5;
  cpuPct = Math.max(0, Math.min(99, cpuPct));
  return { ramMb, cpuPct };
}
function capsActive() { const c = capsFromSettings(); return c.ramMb > 0 || c.cpuPct > 0; }
const sessionJobs = new Map(); // pid -> job handle (koffi pointer object)
function resetJobState(s) {
  s._jobAssignedPid = 0; s._jobRamApplied = 0; s._jobCpuApplied = 0;
  s._jobAssignRetryAt = 0; s._capRetryAt = 0; s._capWarned = false;
}
function releaseSessionJob(pid) {
  const j = sessionJobs.get(pid);
  if (j) { try { win32.closeHandle(j); } catch (_) {} sessionJobs.delete(pid); }
  for (const s of sessions.values()) if (s.pid === pid) resetJobState(s);
}
function sessionLiveForApply(s) {
  // Hanya sesi yang benar-benar hidup yang boleh jadi target cap/eco/mute
  // dari jalur apply-all (hindari salah sasaran karena PID dipakai ulang OS).
  if (!s || !s.pid) return false;
  if (s.status !== 'running' && s.status !== 'launching') return false;
  if (lastSnapshot.procs.some((p) => p.pid === s.pid)) return true;
  return s.status === 'launching' && Date.now() - (s.startedAt || 0) < 30000;
}
function ensureSessionJob(s) {
  if (!s || !s.pid || !win32.available) return false;
  const c = capsFromSettings();
  if (!c.ramMb && !c.cpuPct) { releaseSessionJob(s.pid); return false; }
  let job = sessionJobs.get(s.pid);
  if (!job) {
    job = win32.createJobObject();
    if (!job) { if (!s._capWarned) { s._capWarned = true; log('warn', 'Hard cap: gagal membuat Job Object untuk ' + accountLabel(s.accountId) + ' — dilewati.'); } return false; }
    sessionJobs.set(s.pid, job);
  }
  let assigned = s._jobAssignedPid === s.pid;
  if (!assigned) {
    if (Date.now() < (s._jobAssignRetryAt || 0)) return false; // backoff: jangan retry tiap tick
    assigned = win32.assignToJobObject(job, s.pid);
    if (assigned) s._jobAssignedPid = s.pid;
    else {
      s._jobAssignRetryAt = Date.now() + 60000;
      if (!s._capWarned) { s._capWarned = true; log('warn', 'Hard cap: proses ' + accountLabel(s.accountId) + ' tidak bisa dimasukkan Job Object (mungkin sudah di job lain) — cap dilewati untuk sesi ini.'); }
      return false;
    }
  }
  // Terapkan per-cap secara terpisah dan catat HANYA yang berhasil,
  // supaya cap yang satu bisa OFF sementara yang lain tetap ON,
  // dan kegagalan bisa dicoba lagi (backoff 60 dtk, bukan selamanya).
  let ok = true;
  if (s._jobRamApplied !== c.ramMb && Date.now() >= (s._capRetryAt || 0)) {
    if (win32.setJobRamCapMb(job, c.ramMb)) s._jobRamApplied = c.ramMb;
    else {
      ok = false;
      s._capRetryAt = Date.now() + 60000;
      if (!s._capWarned) { s._capWarned = true; log('warn', 'Hard cap RAM ' + c.ramMb + ' MB gagal diterapkan ke sesi ' + accountLabel(s.accountId) + ' (privilege/kuota tidak tersedia di sesi Windows ini).'); }
    }
  }
  if (s._jobCpuApplied !== c.cpuPct && Date.now() >= (s._capRetryAt || 0)) {
    if (win32.setJobCpuHardCapPct(job, c.cpuPct)) s._jobCpuApplied = c.cpuPct;
    else {
      ok = false;
      s._capRetryAt = Date.now() + 60000;
      if (!s._capWarned) { s._capWarned = true; log('warn', 'Hard cap CPU ' + c.cpuPct + '% gagal diterapkan ke sesi ' + accountLabel(s.accountId) + '.'); }
    }
  }
  if (!ok) return false;
  return s._jobRamApplied === c.ramMb && s._jobCpuApplied === c.cpuPct;
}
function applyCapsToAllSessions() {
  let n = 0;
  for (const s of sessions.values()) {
    if (!sessionLiveForApply(s)) continue;
    if (ensureSessionJob(s)) n++;
    applyEcoToSession(s);
  }
  return n;
}
function applyEcoToSession(s) {
  if (!s || !s.pid || !win32.available) return;
  const want = !!(store.settings.ecoQos || engines.perf.superIrit);
  if (want && !s._ecoApplied) {
    if (Date.now() < (s._ecoRetryAt || 0)) return;
    if (win32.setEcoQoS(s.pid, true)) s._ecoApplied = true;
    else s._ecoRetryAt = Date.now() + 60000;
  } else if (!want && s._ecoApplied) {
    if (win32.setEcoQoS(s.pid, false)) s._ecoApplied = false;
    else s._ecoRetryAt = Date.now() + 60000;
  }
}
// --- mute audio per-PID via CoreAudio (IAudioSessionManager2) lewat script PowerShell+C# ---
const MUTE_SCRIPT_NAME = 'egsyrob-mute-audio.ps1';
function muteScriptContent() {
  return [
    'param([int]$TargetPid = 0, [int]$Mute = 1)',
    '$ErrorActionPreference = "Stop"',
    '$code = @\'',
    'using System;',
    'using System.Runtime.InteropServices;',
    '[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IMMDeviceEnumerator {',
    '  [PreserveSig] int EnumAudioEndpoints(int dataFlow, int state, out IntPtr devices);',
    '  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);',
    '  [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);',
    '  [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);',
    '  [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);',
    '}',
    '[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IMMDevice {',
    '  [PreserveSig] int Activate([In] ref Guid iid, int clsctx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);',
    '  [PreserveSig] int OpenPropertyStore(int access, out IntPtr props);',
    '  [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);',
    '  [PreserveSig] int GetState(out int state);',
    '}',
    '[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IAudioSessionManager2 {',
    '  [PreserveSig] int GetAudioSessionControl(ref Guid eventContext, out IAudioSessionControl session);',
    '  [PreserveSig] int GetSimpleAudioVolume(ref Guid eventContext, out ISimpleAudioVolume volume);',
    '  [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);',
    '  [PreserveSig] int RegisterSessionNotification(IntPtr cb);',
    '  [PreserveSig] int UnregisterSessionNotification(IntPtr cb);',
    '}',
    '[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IAudioSessionEnumerator {',
    '  [PreserveSig] int GetCount(out int count);',
    '  [PreserveSig] int GetSession(int index, out IAudioSessionControl session);',
    '}',
        '[ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IAudioSessionControl {',
    '  [PreserveSig] int GetState(out int state);',
    '  [PreserveSig] int GetDisplayName(out IntPtr name);',
    '  [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid eventContext);',
    '  [PreserveSig] int GetIconPath(out IntPtr path);',
    '  [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid eventContext);',
    '  [PreserveSig] int GetGroupingParam(out Guid groupingId);',
    '  [PreserveSig] int SetGroupingParam(ref Guid overrideId, ref Guid eventContext);',
    '  [PreserveSig] int RegisterAudioSessionNotification(IntPtr cb);',
    '  [PreserveSig] int UnregisterAudioSessionNotification(IntPtr cb);',
    '}',
    '[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface IAudioSessionControl2 { // standalone: assembly Add-Type tidak mem-flatten inheritance vtable',
    '  [PreserveSig] int GetState(out int state);',
    '  [PreserveSig] int GetDisplayName(out IntPtr name);',
    '  [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid eventContext);',
    '  [PreserveSig] int GetIconPath(out IntPtr path);',
    '  [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid eventContext);',
    '  [PreserveSig] int GetGroupingParam(out Guid groupingId);',
    '  [PreserveSig] int SetGroupingParam(ref Guid overrideId, ref Guid eventContext);',
    '  [PreserveSig] int RegisterAudioSessionNotification(IntPtr cb);',
    '  [PreserveSig] int UnregisterAudioSessionNotification(IntPtr cb);',
    '  [PreserveSig] int GetSessionIdentifier(out IntPtr identifier);',
    '  [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr identifier);',
    '  [PreserveSig] int GetProcessId(out uint processId);',
    '  [PreserveSig] int IsSystemSoundsSession();',
    '  [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);',
    '}',
'[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    'interface ISimpleAudioVolume {',
    '  [PreserveSig] int SetMasterVolume(float level, ref Guid eventContext);',
    '  [PreserveSig] int GetMasterVolume(out float level);',
    '  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid eventContext);',
    '  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);',
    '  [PreserveSig] int GetVolumeRange(out float minDb, out float maxDb, out float stepDb);',
    '}',
    'public static class EgsyAudio {',
    '  public static string Apply(int pid, bool mute) {',
    '    try {',
    '      var t = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), true);',
    '      var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(t);',
    '      IMMDevice device;',
    '      int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out device);',
    '      if (hr != 0) return "ERR endpoint=" + hr;',
    '      Guid mgrGuid = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");',
    '      object mgrObj;',
    '      hr = device.Activate(ref mgrGuid, 23, IntPtr.Zero, out mgrObj);',
    '      if (hr != 0) return "ERR activate=" + hr;',
    '      var mgr = (IAudioSessionManager2)mgrObj;',
    '      IAudioSessionEnumerator sessions;',
    '      hr = mgr.GetSessionEnumerator(out sessions);',
    '      if (hr != 0) return "ERR enum=" + hr;',
    '      int count; sessions.GetCount(out count);',
    '      for (int i = 0; i < count; i++) {',
    '        IAudioSessionControl ctl;',
    '        sessions.GetSession(i, out ctl);',
    '        var ctl2 = ctl as IAudioSessionControl2;',
    '        if (ctl2 == null) continue;',
    '        uint spid; ctl2.GetProcessId(out spid);',
    '        if ((int)spid == pid) {',
    '          var vol = ctl as ISimpleAudioVolume;',
    '          if (vol == null) continue;',
    '          Guid g = Guid.Empty;',
    '          int hrm = vol.SetMute(mute, ref g);',
    '          if (hrm != 0) return "ERR setmute=" + hrm;',
    '          return "OK";',
    '        }',
    '      }',
    '      return "NOSESSION";',
    '    } catch (Exception ex) { return "ERR " + ex.Message; }',
    '  }',
    '}',
    '\'@',
    'Add-Type -TypeDefinition $code -ErrorAction Stop',
    '[EgsyAudio]::Apply($TargetPid, [bool]$Mute)',
    '',
  ].join('\n');
}
let muteScriptPathCache = null;
function writeMuteScript() {
  if (muteScriptPathCache) return muteScriptPathCache;
  try {
    const p = path.join(app.getPath('userData'), MUTE_SCRIPT_NAME);
    const content = muteScriptContent();
    let cur = '';
    try { cur = fs.readFileSync(p, 'utf8'); } catch (_) {}
    if (cur !== content) fs.writeFileSync(p, content, 'utf8');
    muteScriptPathCache = p;
    return p;
  } catch (_) { return null; }
}
function setSessionAudioMute(s, mute, done) {
  const script = writeMuteScript();
  if (!script || !s || !s.pid) { if (done) done(''); return; }
  const targetPid = s.pid; // tangkap sekarang: PID bisa handoff saat PowerShell berjalan
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, String(targetPid), mute ? '1' : '0'], { timeout: 20000, windowsHide: true }, (err, stdout) => {
    const out = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
    if (out === 'OK') {
      if (s.pid === targetPid) {
        if (mute) { s._muteAppliedPid = targetPid; s._mutedByUs = true; }
        else { s._muteAppliedPid = 0; s._mutedByUs = false; }
      }
    } else {
      // Semua kegagalan (NOSESSION/ERR/timeout/exec) pakai backoff — jangan spawn PowerShell tiap tick.
      if (mute) s._muteRetryAt = Date.now() + 60000;
      if (out !== 'NOSESSION' && !s._muteWarned) {
        s._muteWarned = true;
        log('warn', 'Mute audio sesi ' + accountLabel(s.accountId) + ' gagal: ' + ((err && err.message) || out || 'tanpa output') + ' (fitur dilewati, coba lagi 60 dtk)');
      }
    }
    if (done) done(out);
  });
}
function applyMuteToAllSessions() {
  const want = !!store.settings.muteAllAudio;
  for (const s of sessions.values()) {
    if (!sessionLiveForApply(s)) continue;
    if (want && s._muteAppliedPid !== s.pid && !s._muteInFlight) { s._muteInFlight = true; setSessionAudioMute(s, true, () => { s._muteInFlight = false; }); }
    else if (!want && s._mutedByUs && s._muteAppliedPid === s.pid && !s._muteInFlight) { s._muteInFlight = true; setSessionAudioMute(s, false, () => { s._muteInFlight = false; }); }
  }
}
function restoreWindowTitle(s) {
  if (!s || !s.hwnd || !s._ourTitle) return;
  try { win32.setWindowTitle(s.hwnd, s._clientTitle && !/authentication failed/i.test(s._clientTitle) ? s._clientTitle : 'Roblox'); } catch (_) {}
  s._ourTitle = '';
}
// ---------------- profil grafis / FastFlag (adaptasi MuBlox: ClientAppSettings.json) ----------------
const GFX_PROFILES = ['normal', 'low30', 'super15', 'ultra5'];
const GFX_OUR_KEYS = ['DFIntTaskSchedulerTargetFps', 'DFFlagDisableDPIScale', 'DFFlagTextureQualityOverrideEnabled', 'DFIntTextureQualityOverride', 'DFIntDebugFRMQualityLevelOverride', 'FIntDebugForceMSAASamples', 'FIntFRMMaxGrassDistance', 'FIntFRMMinGrassDistance', 'FFlagDebugGraphicsPreferD3D11'];
function gfxFlagsFor(profile) {
  const fps = { low30: 30, super15: 15, ultra5: 5 }[profile];
  if (!fps) return null;
  return {
    DFIntTaskSchedulerTargetFps: fps,
    DFFlagDisableDPIScale: true,
    DFFlagTextureQualityOverrideEnabled: true,
    DFIntTextureQualityOverride: 0,
    DFIntDebugFRMQualityLevelOverride: 1,
    FIntDebugForceMSAASamples: 0,
    FIntFRMMaxGrassDistance: 0,
    FIntFRMMinGrassDistance: 0,
    FFlagDebugGraphicsPreferD3D11: true,
  };
}
function clientVersionDir() {
  try { const exe = resolveClient(); return exe ? path.dirname(exe) : null; } catch (_) { return null; }
}
function applyGfxProfile(profile) {
  const p = GFX_PROFILES.includes(profile) ? profile : 'normal';
  const dir = clientVersionDir();
  if (!dir) { log('warn', 'Profil grafis: client Roblox (RobloxPlayerBeta.exe) belum terdeteksi — tidak ada yang ditulis.'); return { ok: false, error: 'client tidak terdeteksi' }; }
  const file = path.join(dir, 'ClientAppSettings.json');
  const bak = path.join(dir, 'ClientAppSettings.egsyrob-orig.json');
  let cur = {};
  try { if (fs.existsSync(file)) cur = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { cur = {}; }
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) cur = {};
  try { if (!fs.existsSync(bak) && fs.existsSync(file)) fs.copyFileSync(file, bak); } catch (_) {}
  try {
    if (p === 'normal') {
      // Three-way merge per-key: nilai key KITA dikembalikan dari backup
      // (atau dihapus bila tidak ada di backup); key lain (edit user/Bloxstrap
      // selama profil aktif) dipertahankan.
      let bakObj = null;
      try { if (fs.existsSync(bak)) bakObj = JSON.parse(fs.readFileSync(bak, 'utf8')) || {}; } catch (_) { bakObj = null; }
      if (bakObj && typeof bakObj === 'object' && !Array.isArray(bakObj)) {
        for (const k of GFX_OUR_KEYS) {
          if (Object.prototype.hasOwnProperty.call(bakObj, k)) cur[k] = bakObj[k];
          else delete cur[k];
        }
        fs.writeFileSync(file, JSON.stringify(cur, null, 2), 'utf8');
        try { fs.unlinkSync(bak); } catch (_) {}
      } else {
        for (const k of GFX_OUR_KEYS) delete cur[k];
        fs.writeFileSync(file, JSON.stringify(cur, null, 2), 'utf8');
      }
      log('success', 'Profil grafis Normal — key grafis EgsyRob dikembalikan seperti semula (berlaku setelah restart client).');
      return { ok: true, profile: p, path: file };
    }
    Object.assign(cur, gfxFlagsFor(p));
    fs.writeFileSync(file, JSON.stringify(cur, null, 2), 'utf8');
    log('success', 'Profil grafis diterapkan: ' + p + ' (ClientAppSettings.json) — berlaku setelah restart client Roblox.');
    return { ok: true, profile: p, path: file };
  } catch (e) {
    log('error', 'Profil grafis gagal ditulis: ' + e.message);
    return { ok: false, error: e.message };
  }
}
function ensureGfxProfileApplied() {
  // Re-apply profil tersimpan bila key-nya hilang (update client/ganti folder versi/edit eksternal).
  const p = store.settings.gfxProfile || 'normal';
  if (p === 'normal' || !GFX_PROFILES.includes(p)) return;
  const dir = clientVersionDir();
  if (!dir) return;
  const file = path.join(dir, 'ClientAppSettings.json');
  let cur = null;
  try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { cur = null; }
  const want = gfxFlagsFor(p);
  const ok = cur && typeof cur === 'object' && want && Object.keys(want).every((k) => cur[k] === want[k]);
  if (!ok) {
    log('info', 'Profil grafis tersimpan (' + p + ') belum ada di ClientAppSettings.json — menerapkan ulang…');
    applyGfxProfile(p);
  }
}
// ---------------- auto-start dengan Windows (Run key HKCU) ----------------
function applyAutoStartWithWindows() {
  const on = !!store.settings.autoStartWithWindows;
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const exeCmd = app.isPackaged
    ? '"' + process.execPath + '"'
    : '"' + process.execPath + '" "' + app.getAppPath() + '"';
  const args = on
    ? ['add', key, '/v', 'EgsyRob', '/t', 'REG_SZ', '/d', exeCmd, '/f']
    : ['delete', key, '/v', 'EgsyRob', '/f'];
  return new Promise((res) => {
    try { execFile('reg.exe', args, { windowsHide: true }, (err) => res(!err)); }
    catch (_) { res(false); }
  });
}
function setPerformance(on) {
  const cls = on ? win32.constants.BELOW_NORMAL_PRIORITY_CLASS : win32.constants.NORMAL_PRIORITY_CLASS;
  let n = 0;
  for (const pid of robloxPids()) if (win32.setPriority(pid, cls)) n++;
  if (on) trimRamAll();
  log(on ? 'success' : 'info', on ? 'Mode Performance AKTIF — prioritas rendah + kuras RAM (' + n + ' proses)' : 'Mode Performance OFF — prioritas kembali normal (' + n + ' proses)');
  return n;
}
async function cleanCache() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'Roblox', 'logs');
  const before = cacheInfo();
  let deleted = 0;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { try { fs.unlinkSync(p); deleted++; } catch (_) {} }
    }
  };
  walk(base);
  const after = cacheInfo();
  log('success', 'Cache dibersihkan: ' + deleted + ' file log dihapus (−' + Math.max(0, before.cacheMb - after.cacheMb) + ' MB)');
  return { deleted, freedMb: Math.max(0, before.cacheMb - after.cacheMb) };
}

// ---------------- window layouts ----------------
let savedRects = new Map(); // hwnd -> rect
function workAreaFor(payload) {
  const displays = screen.getAllDisplays();
  let idx = 0;
  if (payload && typeof payload.monitorIndex === 'number') idx = payload.monitorIndex;
  else if (typeof store.settings.monitorIndex === 'number') idx = store.settings.monitorIndex;
  const d = displays[Math.max(0, Math.min(idx, displays.length - 1))] || screen.getPrimaryDisplay();
  return d.workArea;
}
function applyRects(items, wa, cols, rectFor, borderMode) {
  const n = items.length;
  let applied = 0;
  items.forEach((it, i) => {
    const r = rectFor(i, n, wa, cols);
    if (borderMode === 'border') win32.setBordered(it.hwnd, true);
    else if (borderMode === 'noborder') win32.setBordered(it.hwnd, false);
    // Maximized windows ignore move/size until restored — un-maximize first.
    if (win32.isZoomed(it.hwnd)) win32.showWindow(it.hwnd, win32.constants.SW_RESTORE);
    if (win32.setWindowPos(it.hwnd, r.x, r.y, r.w, r.h)) applied++;
    win32.showWindow(it.hwnd, win32.constants.SW_SHOW);
  });
  return applied;
}
// ---- stealth taskbar: hide Roblox windows from taskbar/Alt-Tab while EgsyRob is the hub ----
const GWL_EXSTYLE = -20, WS_EX_APPWINDOW = 0x00040000, WS_EX_TOOL_WINDOW = 0x00000080;
function setTaskbarVisible(hwnd, visible) {
  if (!hwnd || !win32.available) return;
  try {
    let st = win32.getWindowLong(hwnd, GWL_EXSTYLE) >>> 0;
    st = visible ? (((st | WS_EX_APPWINDOW) & ~WS_EX_TOOL_WINDOW) >>> 0) : (((st & ~WS_EX_APPWINDOW) | WS_EX_TOOL_WINDOW) >>> 0);
    win32.setWindowLong(hwnd, GWL_EXSTYLE, st);
    win32.setWindowPos(hwnd, 0, 0, 0, 0, 0x0027); // SWP_FRAMECHANGED|NOZORDER|NOMOVE|NOSIZE
  } catch (_) {}
}
function hideSessionWindow(s) {
  if (!s || !s.hwnd) return;
  setTaskbarVisible(s.hwnd, false);
  win32.showWindow(s.hwnd, win32.constants.SW_MINIMIZE);
  s.stealth = true; s._revealed = false;
}
function revealSessionWindow(s, focus) {
  if (!s || !s.hwnd) return;
  setTaskbarVisible(s.hwnd, true);
  win32.showWindow(s.hwnd, win32.constants.SW_RESTORE);
  s.stealth = false; s._revealed = true;
  if (focus) win32.setForegroundWindow(s.hwnd);
}
function applyStealth(on) {
  for (const s of sessions.values()) {
    if (!s.hwnd) continue;
    if (on) hideSessionWindow(s);
    else { setTaskbarVisible(s.hwnd, true); s.stealth = false; s._revealed = false; }
  }
  log(on ? 'info' : 'info', on ? 'Mode sembunyi taskbar AKTIF — Roblox tidak tampil di taskbar; klik akun/Fokuskan di EgsyRob buat memunculkannya.' : 'Mode sembunyi taskbar OFF — tombol taskbar Roblox dikembalikan.');
}
let screenOffActive = false;
let autoTileTimers = [];
function scheduleAutoTile() {
  const cfg = store.settings.autoTile || {};
  if (!cfg.enabled || screenOffActive || store.settings.stealthTaskbar) return;
  for (const t of autoTileTimers) clearTimeout(t);
  autoTileTimers = [];
  const run = () => {
    try {
      if (!trackedHwnds(null).length) return; // nothing to tile yet — stay silent, next trigger will handle it
      const action = cfg.mode === 'fixed' ? 'smallBorder' : cfg.mode === 'mini' ? 'miniBox' : cfg.mode === 'tile' ? 'tileGrid' : cfg.mode === 'tiny' ? 'tinyGrid' : cfg.mode === 'micro320' ? 'micro320' : 'grid';
      layoutWindows(action, { cols: cfg.cols || 0, border: cfg.border || store.settings.borderMode || undefined, monitorIndex: store.settings.monitorIndex });
    } catch (e) { log('warn', 'Auto-susun gagal: ' + e.message); }
  };
  // Three passes: Roblox often resizes/maximizes itself again once loading finishes,
  // and its window handle may only appear seconds after the process starts.
  autoTileTimers.push(setTimeout(run, 1800));
  autoTileTimers.push(setTimeout(run, 4500));
  autoTileTimers.push(setTimeout(run, 8000));
}
function layoutWindows(action, payload = {}) {
  const items = trackedHwnds(payload.accountIds && payload.accountIds.length ? payload.accountIds : null);
  if (!items.length) throw new Error('Belum ada jendela Roblox yang berjalan. Jalankan akun dulu (tombol Main).');
  if (!win32.available) throw new Error('Win32 tidak tersedia di build ini (koffi gagal dimuat) — tiling/input tidak bisa jalan.');
  let applied = 0;
  if (action !== 'screenOff') {
    for (const it of items) {
      const s = sessions.get(it.accountId);
      if (s) revealSessionWindow(s, false);
    }
  }
  const wa = workAreaFor(payload);
  const borderMode = payload.border || null;
  const n = items.length;
  const grid = (cols, wMax, hMax) => {
    const rows = Math.ceil(n / cols);
    const cw = Math.floor(wa.width / cols), ch = Math.floor(wa.height / rows);
    const w = wMax ? Math.min(cw - 8, wMax) : cw - 8;
    const h = hMax ? Math.min(ch - 8, hMax) : ch - 8;
    return (i) => {
      const c = i % cols, r = Math.floor(i / cols);
      return { x: wa.x + c * cw + 4, y: wa.y + r * ch + 4, w: Math.max(160, w), h: Math.max(120, h) };
    };
  };
  switch (action) {
    case 'smart': {
      const cols = Math.ceil(Math.sqrt(n));
      const rectFor = n <= 5 ? grid(cols, 520, 340) : grid(cols, null, null);
      applied += applyRects(items, wa, cols, rectFor, n <= 5 ? 'border' : borderMode);
      log('info', 'Susun pintar: ' + n + ' jendela' + (n <= 5 ? ' kecil berborder (bisa digeser)' : ' fit penuh se-monitor'));
      break;
    }
    case 'grid': { const colsG = payload.cols > 0 ? payload.cols : Math.ceil(Math.sqrt(n)); applied += applyRects(items, wa, colsG, grid(colsG, null, null), borderMode); break; }
    case 'tileGrid': { const colsT = payload.cols > 0 ? payload.cols : Math.ceil(Math.sqrt(n)); applied += applyRects(items, wa, colsT, grid(colsT, 240, 150), borderMode); break; }
    case 'full': applied += applyRects(items, wa, Math.ceil(Math.sqrt(n)), grid(Math.ceil(Math.sqrt(n)), null, null), borderMode); break;
    case 'smallBorder': { const colsSB = payload.cols > 0 ? payload.cols : 3; applied += applyRects(items, wa, colsSB, grid(colsSB, 480, 310), 'border'); break; }
    case 'miniBox': applied += applyRects(items, wa, payload.cols > 0 ? payload.cols : 5, grid(payload.cols > 0 ? payload.cols : 5, 240, 150), borderMode); break;
    case 'micro': applied += applyRects(items, wa, 6, grid(6, 240, 150), borderMode); break;
    case 'tinyGrid': { const colsTi = payload.cols > 0 ? payload.cols : Math.ceil(Math.sqrt(n)) + 1; applied += applyRects(items, wa, colsTi, grid(colsTi, 160, 120), borderMode); break; }
    case 'micro320': { const colsM = payload.cols > 0 ? payload.cols : Math.max(2, Math.ceil(Math.sqrt(n))); applied += applyRects(items, wa, colsM, grid(colsM, 320, 200), borderMode); break; }
    case 'standard':
      items.forEach((it, i) => {
        if (borderMode === 'border') win32.setBordered(it.hwnd, true);
        else if (borderMode === 'noborder') win32.setBordered(it.hwnd, false);
        if (win32.isZoomed(it.hwnd)) win32.showWindow(it.hwnd, win32.constants.SW_RESTORE);
        if (win32.setWindowPos(it.hwnd, wa.x + 20 + (i % 5) * 36, wa.y + 20 + (i % 5) * 30, 800, 500)) applied++;
        win32.showWindow(it.hwnd, win32.constants.SW_SHOW);
      });
      break;
    case 'halfLeftRight': {
      items.forEach((it, i) => {
        const half = i % 2 === 0;
        const idx = Math.floor(i / 2);
        const hh = Math.floor(wa.height / Math.max(1, Math.ceil(n / 2)));
        if (win32.setWindowPos(it.hwnd, half ? wa.x : wa.x + Math.floor(wa.width / 2), wa.y + idx * hh + 4, Math.floor(wa.width / 2) - 8, hh - 8)) applied++;
      });
      break;
    }
    case 'topBottom': {
      items.forEach((it, i) => {
        const top = i % 2 === 0;
        const idx = Math.floor(i / 2);
        const ww = Math.floor(wa.width / Math.max(1, Math.ceil(n / 2)));
        if (win32.setWindowPos(it.hwnd, wa.x + idx * ww + 4, top ? wa.y : wa.y + Math.floor(wa.height / 2), ww - 8, Math.floor(wa.height / 2) - 8)) applied++;
      });
      break;
    }
    case 'screenOff': {
      screenOffActive = true;
      savedRects = new Map();
      for (const it of items) {
        const r = win32.getWindowRect(it.hwnd);
        if (r) savedRects.set(it.hwnd, r);
        win32.setPriority(it.pid, win32.constants.IDLE_PRIORITY_CLASS);
        if (win32.showWindow(it.hwnd, win32.constants.SW_MINIMIZE)) applied++;
      }
      log('success', 'Matikan Layar: ' + items.length + ' jendela diminimize + prioritas idle (~0% GPU)');
      break;
    }
    case 'screenOn': {
      for (const it of items) {
        win32.setPriority(it.pid, engines.perf.on ? win32.constants.BELOW_NORMAL_PRIORITY_CLASS : win32.constants.NORMAL_PRIORITY_CLASS);
        const r = savedRects.get(it.hwnd);
        if (win32.showWindow(it.hwnd, win32.constants.SW_RESTORE)) applied++;
        if (r) win32.setWindowPos(it.hwnd, r.left, r.top, r.width, r.height);
        win32.setForegroundWindow(it.hwnd);
      }
      screenOffActive = false;
      log('success', 'Layar dihidupkan kembali (' + items.length + ' jendela)');
      scheduleAutoTile();
      break;
    }
    case 'raiseAll':
      items.forEach((it, i) => setTimeout(() => win32.setForegroundWindow(it.hwnd), i * 90));
      break;
    case 'focus': {
      const it = items[0];
      if (it) { win32.showWindow(it.hwnd, win32.constants.SW_RESTORE); win32.setForegroundWindow(it.hwnd); }
      break;
    }
    default: throw new Error('Aksi layout tidak dikenal: ' + action);
  }
  return { count: items.length, applied };
}

// ---------------- input engines: clone F8 / auto-tap F6 / AFK / macro ----------------
const engines = {
  clone: { on: false, mode: 'auto', targets: [] },
  autotap: { on: false, mode: 'gilir', action: 'click', vk: 0x20, delayMs: 800 },
  afk: { on: false, intervalMin: 15, autoRejoin: false, rejoinDelaySec: 10, targets: [] },
  perf: { on: false, autoTrim: true, trimIntervalMin: 5, superIrit: false, prevTrimMin: null },
  recording: { on: false, events: [], startedAt: 0 },
  macroPlaying: false,
};
let cloneTimer = null, clonePrev = null, autotapRunning = false, macroAbort = false;
let emergencyStopGen = 0; // naik tiap EMERGENCY STOP: relaunch tertunda dari generasi lama dibatalkan
let lastAfkTapAt = Date.now();

function engineState() {
  return {
    clone: { on: engines.clone.on, mode: engines.clone.mode, targets: engines.clone.targets },
    autotap: Object.assign({}, engines.autotap),
    afk: { on: engines.afk.on, intervalMin: engines.afk.intervalMin, autoRejoin: engines.afk.autoRejoin, rejoinDelaySec: engines.afk.rejoinDelaySec, targets: engines.afk.targets },
    perf: Object.assign({}, engines.perf),
    recording: engines.recording.on,
    macroPlaying: engines.macroPlaying,
    win32Available: win32.available,
  };
}
function pushEngineState() { send('engine:state', engineState()); }

const CLONE_KEYS = [0x57, 0x41, 0x53, 0x44, 0x20, 0xA0, 0xA1, 0x45, 0x51, 0x46, 0x52, 0x43, 0x47, 0x11, 0x10];
function cloneTargetsHwnds(excludeHwnd) {
  return trackedHwnds(engines.clone.targets && engines.clone.targets.length ? engines.clone.targets : null)
    .filter((t) => t.hwnd && t.hwnd !== excludeHwnd);
}
function startClonePoller() {
  if (cloneTimer) return;
  clonePrev = { keys: new Map(), lb: false, rb: false };
  cloneTimer = setInterval(() => {
    try { clonePollTick(); } catch (_) {}
  }, 20);
}
function stopClonePollerIfIdle() {
  if (!engines.clone.on && !engines.recording.on && cloneTimer) { clearInterval(cloneTimer); cloneTimer = null; clonePrev = null; }
}
function clonePollTick() {
  const fg = win32.getForegroundWindow();
  const tracked = trackedHwnds(null);
  const source = tracked.find((t) => t.hwnd === fg);
  if (!source || !clonePrev) return;
  if (!engines.clone.on && !engines.recording.on) return;
  const cursor = win32.getCursorPos();
  const rel = win32.screenToClient(fg, cursor);
  const now = Date.now();
  // Snapshot every transition ONCE per tick, then fan out to clone + recorder.
  // (Previously the clone block consumed transitions before the recorder saw them.)
  const events = [];
  for (const vk of CLONE_KEYS) {
    const down = win32.isKeyDown(vk);
    const was = clonePrev.keys.get(vk) || false;
    if (down !== was) { clonePrev.keys.set(vk, down); events.push({ type: 'key', vk, down }); }
  }
  const lb = win32.isKeyDown(0x01), rb = win32.isKeyDown(0x02);
  if (lb !== clonePrev.lb) events.push({ type: 'mouse', button: 'left', down: lb, x: rel.x, y: rel.y });
  if (rb !== clonePrev.rb) events.push({ type: 'mouse', button: 'right', down: rb, x: rel.x, y: rel.y });
  clonePrev.lb = lb; clonePrev.rb = rb;
  if (!events.length) return;
  if (engines.clone.on) {
    for (const t of cloneTargetsHwnds(fg)) {
      for (const ev of events) {
        if (ev.type === 'key') win32.postKey(t.hwnd, ev.vk, ev.down);
        else if (ev.button === 'left') win32.postMouse(t.hwnd, ev.down ? 0x0201 : 0x0202, ev.x, ev.y, ev.down ? 0x0001 : 0);
        else win32.postMouse(t.hwnd, ev.down ? 0x0204 : 0x0205, ev.x, ev.y, ev.down ? 0x0002 : 0);
      }
    }
  }
  if (engines.recording.on) {
    const t0 = engines.recording.startedAt;
    for (const ev of events) engines.recording.events.push(Object.assign({ t: now - t0 }, ev));
  }
}
function releaseCloneInputs() {
  if (!clonePrev) return;
  try {
    const targets = trackedHwnds(null);
    for (const [vk, down] of clonePrev.keys.entries()) {
      if (!down) continue;
      for (const t of targets) win32.postKey(t.hwnd, vk, false);
    }
    for (const t of targets) {
      if (clonePrev.lb) win32.postMouse(t.hwnd, 0x0202, 0, 0, 0);
      if (clonePrev.rb) win32.postMouse(t.hwnd, 0x0205, 0, 0, 0);
    }
    clonePrev.keys.clear(); clonePrev.lb = false; clonePrev.rb = false;
  } catch (_) {}
}
async function performTapAction(cfg) {
  if (cfg.action === 'key') { win32.keyTap(cfg.vk || 0x20); }
  else if (cfg.action === 'hold') { win32.mouseDown(true); await sleep(350); win32.mouseUp(true); }
  else { win32.mouseClick(true); }
}
async function autotapLoop() {
  if (autotapRunning) return;
  autotapRunning = true;
  while (engines.autotap.on) {
    try {
      const cfg = engines.autotap;
      if (cfg.mode === 'gilir') {
        const targets = trackedHwnds(cfg.targets && cfg.targets.length ? cfg.targets : null);
        for (const t of targets) {
          if (!engines.autotap.on) break;
          win32.showWindow(t.hwnd, win32.constants.SW_RESTORE);
          win32.setForegroundWindow(t.hwnd);
          await sleep(70);
          if (win32.getForegroundWindow() !== t.hwnd) {
            win32.setForegroundWindow(t.hwnd);
            await sleep(70);
            if (win32.getForegroundWindow() !== t.hwnd) continue; // focus refused — skip this cycle instead of clicking the wrong window
          }
          await performTapAction(cfg);
        }
      } else {
        await performTapAction(cfg);
      }
    } catch (_) {}
    await sleep(Math.max(50, engines.autotap.delayMs || 800));
  }
  autotapRunning = false;
}
function setClone(cfg = {}) {
  engines.clone.on = !!cfg.on;
  if (cfg.mode && ['auto', 'focus'].includes(cfg.mode)) engines.clone.mode = cfg.mode;
  if (Array.isArray(cfg.targets)) engines.clone.targets = cfg.targets;
  if (engines.clone.on) { startClonePoller(); log('success', 'Klon Input F8 AKTIF (' + engines.clone.mode + ', target ' + (engines.clone.targets.length || 'semua berjalan') + ')'); }
  else { releaseCloneInputs(); log('info', 'Klon Input F8 OFF'); stopClonePollerIfIdle(); }
  pushEngineState();
  return engineState();
}
function setAutoTap(cfg = {}) {
  const clean = Object.assign({}, cfg);
  if (!['gilir', 'aktif'].includes(clean.mode)) delete clean.mode;
  if (!['click', 'hold', 'key'].includes(clean.action)) delete clean.action;
  if (clean.delayMs != null) clean.delayMs = Math.max(50, Math.min(10000, Number(clean.delayMs) || 800));
  if (clean.vk != null) clean.vk = Math.max(1, Math.min(255, Math.trunc(Number(clean.vk) || 32)));
  Object.assign(engines.autotap, clean);
  if (engines.autotap.on) { log('success', 'Ketuk Otomatis F6 AKTIF (' + engines.autotap.mode + ' · ' + engines.autotap.action + ' · tiap ' + engines.autotap.delayMs + 'ms)'); autotapLoop(); }
  else log('info', 'Ketuk Otomatis F6 OFF');
  pushEngineState();
  return engineState();
}
function setAfk(cfg = {}) {
  const clean = Object.assign({}, cfg);
  if (clean.intervalMin != null) clean.intervalMin = Math.max(1, Math.min(60, Number(clean.intervalMin) || 15));
  if (clean.rejoinDelaySec != null) clean.rejoinDelaySec = Math.max(2, Math.min(300, Number(clean.rejoinDelaySec) || 10));
  if (clean.autoRejoin != null) clean.autoRejoin = !!clean.autoRejoin;
  Object.assign(engines.afk, clean);
  if (engines.afk.on) { lastAfkTapAt = Date.now(); log('success', 'Mode AFK AKTIF — anti-kick tiap ' + engines.afk.intervalMin + ' mnt' + (engines.afk.autoRejoin ? ' + auto-rejoin' : '')); }
  else log('info', 'Mode AFK OFF');
  pushEngineState();
  return engineState();
}
setInterval(() => {
  if (!engines.afk.on) return;
  const due = engines.afk.intervalMin * 60000;
  if (Date.now() - lastAfkTapAt < due) return;
  lastAfkTapAt = Date.now();
  const targets = trackedHwnds(engines.afk.targets && engines.afk.targets.length ? engines.afk.targets : null);
  if (!targets.length) return;
  targets.forEach((t, i) => setTimeout(() => { win32.postKey(t.hwnd, 0x20, true); setTimeout(() => win32.postKey(t.hwnd, 0x20, false), 120); }, i * 120));
  log('info', 'AFK Guard: tap Space anti-kick ke ' + targets.length + ' sesi');
}, 15000);

async function playMacroEvents(events, targetIds) {
  macroAbort = false;
  engines.macroPlaying = true;
  pushEngineState();
  let targets = [];
  const downKeys = new Set();
  const downMouse = new Set();
  try {
    targets = trackedHwnds(targetIds && targetIds.length ? targetIds : null);
    if (!targets.length) throw new Error('Tidak ada jendela Roblox target. Jalankan akun dulu.');
    const start = Date.now();
    let idx = 0;
    while (idx < events.length && !macroAbort) {
      const ev = events[idx++];
      const wait = ev.t - (Date.now() - start);
      if (wait > 0) await sleep(Math.min(wait, 5000));
      if (macroAbort) break; // cek ulang setelah sleep: jangan kirim event nyasar pasca-abort
      if (ev.type === 'key') { if (ev.down) downKeys.add(ev.vk); else downKeys.delete(ev.vk); }
      else if (ev.type === 'mouse') { if (ev.down) downMouse.add(ev.button); else downMouse.delete(ev.button); }
      for (const t of targets) {
        if (ev.type === 'key') win32.postKey(t.hwnd, ev.vk, ev.down);
        else if (ev.type === 'mouse') {
          const left = ev.button !== 'right';
          if (ev.down) win32.postMouse(t.hwnd, left ? 0x0201 : 0x0204, ev.x, ev.y, left ? 1 : 2);
          else win32.postMouse(t.hwnd, left ? 0x0202 : 0x0205, ev.x, ev.y, 0);
        }
      }
    }
  } finally {
    // Never leave keys/buttons stuck down on abort or completion.
    for (const t of targets) {
      for (const vk of downKeys) win32.postKey(t.hwnd, vk, false);
      if (downMouse.has('left')) win32.postMouse(t.hwnd, 0x0202, 0, 0, 0);
      if (downMouse.has('right')) win32.postMouse(t.hwnd, 0x0205, 0, 0, 0);
    }
    engines.macroPlaying = false;
    pushEngineState();
  }
}

function toggleRecord() {
  if (!engines.recording.on) {
    engines.recording = { on: true, events: [], startedAt: Date.now() };
    if (clonePrev) { clonePrev.keys.clear(); clonePrev.lb = false; clonePrev.rb = false; }
    startClonePoller();
    log('warn', 'Rekam Makro DIMULAI — gerakkan mouse & tekan tombol di jendela Roblox…');
  } else {
    engines.recording.on = false;
    const out = { events: engines.recording.events, durationMs: Date.now() - engines.recording.startedAt };
    engines.recording.events = [];
    stopClonePollerIfIdle();
    log('success', 'Rekam Makro selesai: ' + out.events.length + ' event (' + Math.round(out.durationMs / 1000) + 's)');
    send('macro:recorded', out);
    pushEngineState();
    return out;
  }
  pushEngineState();
  return null;
}

// ---------------- tray ----------------
function buildTray() {
  if (tray) { try { tray.destroy(); } catch (_) {} tray = null; }
  if (!store.settings.tray) return;
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let img;
  try { img = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 }); }
  catch (_) { img = nativeImage.createEmpty(); }
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('EgsyRob — Roblox Multi-Session Hub');
  const refreshMenu = () => {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Tampilkan EgsyRob', click: () => showWindow() },
      { type: 'separator' },
      { label: engines.clone.on ? 'Klon Input F8: ON — klik untuk OFF' : 'Klon Input F8: OFF — klik untuk ON', click: () => setClone({ on: !engines.clone.on, targets: engines.clone.targets }) },
      { label: engines.autotap.on ? 'Ketuk Otomatis F6: ON — klik untuk OFF' : 'Ketuk Otomatis F6: OFF — klik untuk ON', click: () => setAutoTap({ on: !engines.autotap.on }) },
      { label: 'Matikan Layar Semua', click: () => { try { layoutWindows('screenOff', {}); } catch (e) { log('error', e.message); } } },
      { label: 'Hidupkan Layar Semua', click: () => { try { layoutWindows('screenOn', {}); } catch (e) { log('error', e.message); } } },
      { type: 'separator' },
      { label: 'Kuras RAM', click: () => trimRamAll() },
      { label: 'Tutup Semua Akun', click: () => { stopAllSessions().catch(() => {}); } },
      { type: 'separator' },
      { label: 'Keluar', click: () => app.quit() },
    ]));
  };
  tray.on('click', () => showWindow());
  tray.on('right-click', refreshMenu);
}
function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

// ---------------- window ----------------
function createWindow() {
  win = new BrowserWindow({
    width: SHOT_PATH ? 1440 : 1440, height: SHOT_PATH ? 900 : 900,
    minWidth: 1120, minHeight: 660,
    frame: false, backgroundColor: '#050b14', show: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    title: 'EgsyRob — Roblox Multi-Session Hub',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), SHOT_PAGE ? { hash: 'page-' + SHOT_PAGE } : undefined);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
  win.on('close', (e) => {
    if (store.settings.closeToTray && tray && !app.isQuitting) { e.preventDefault(); win.hide(); log('info', 'EgsyRob berjalan di tray. Klik ikon tray untuk membuka.'); }
  });
  win.on('closed', () => { win = null; });

  if (SHOT_PATH) {
    win.webContents.on('did-finish-load', async () => {
      await sleep(4500);
      try {
        const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 900 });
        fs.writeFileSync(SHOT_PATH, img.toPNG());
      } catch (e) { console.error('shot fail', e); }
      app.quit();
    });
  }
}

function emergencyStopAll() {
  // Ctrl+Shift+F12: matikan semua otomasi input + lepas tombol yang mungkin tertahan.
  emergencyStopGen++;
  try { macroAbort = true; } catch (_) {}
  try { setClone({ on: false }); } catch (_) {}
  try { setAutoTap({ on: false }); } catch (_) {}
  try { setAfk({ on: false }); } catch (_) {}
  try {
    engines.recording = { on: false, events: [], startedAt: 0 };
    stopClonePollerIfIdle();
  } catch (_) {}
  try { releaseCloneInputs(); } catch (_) {}
  try { for (const vk of [0x57, 0x41, 0x53, 0x44, 0x20, 0x10, 0x11, 0x12, 0x45, 0x51, 0x46, 0x52, 0x43]) win32.keyUp(vk); win32.mouseUp(true); win32.mouseUp(false); } catch (_) {}
  log('error', 'EMERGENCY STOP (Ctrl+Shift+F12) — Klon/Ketuk/AFK/Makro dimatikan, tombol dilepas.');
}

function registerHotkeys() {
  const reg = (key, fn) => { try { globalShortcut.register(key, fn); } catch (_) {} };
  reg('CommandOrControl+Shift+F12', () => emergencyStopAll());
  reg('F1', () => send('hotkey', { key: 'F1' }));
  reg('F6', () => { setAutoTap({ on: !engines.autotap.on }); });
  reg('F8', () => { setClone({ on: !engines.clone.on }); });
  reg('F9', () => { toggleRecord(); });
  reg('F10', () => send('hotkey', { key: 'F10' }));
  reg('F7', () => {
    const fg = win32.getForegroundWindow();
    const t = trackedHwnds(null).find((x) => x.hwnd === fg);
    if (!t) { log('warn', 'F7: arahkan kursor ke jendela Roblox dulu.'); return; }
    const r = win32.getWindowRect(t.hwnd);
    const micro = r && r.width <= 300;
    if (micro) win32.setWindowPos(t.hwnd, r.left, r.top, 800, 500);
    else win32.setWindowPos(t.hwnd, r ? r.left : 60, r ? r.top : 60, 240, 150);
    log('info', 'F7: jendela ' + accountLabel(t.accountId) + ' → ' + (micro ? 'Ukuran Standar 800×500' : 'Mode Mikro 240×150'));
  });
}

// Sender-guarded IPC registration for sensitive handlers.
function handle(ch, fn) {
  ipcMain.handle(ch, (e, ...args) => {
    if (!win || e.sender !== win.webContents) throw new Error('Asal IPC tidak valid.');
    return fn(e, ...args);
  });
}

// ---------------- IPC ----------------
function sanitizeAccount(a) {
  const { cookieEnc, ...rest } = a;
  return Object.assign({}, rest, { hasCookie: !!cookieEnc });
}
ipcMain.handle('store:get', () => ({
  accounts: store.accounts.map(sanitizeAccount),
  favorites: store.favorites, squads: store.squads, macros: store.macros, linkHistory: store.linkHistory || [],
  settings: Object.assign({}, store.settings, {
    bot: {
      telegramToken: store.settings.bot.telegramToken ? BOT_MASK : '',
      telegramChatId: store.settings.bot.telegramChatId || '',
      discordWebhook: store.settings.bot.discordWebhook ? BOT_MASK : '',
      hasTelegramToken: !!store.settings.bot.telegramToken,
      hasDiscordWebhook: !!store.settings.bot.discordWebhook,
    },
  }),
  clientPath: resolveClient(),
  clientCandidates: clientCandidates().slice(0, 5),
  win32Available: win32.available, win32Error: win32.loadError, secretPlainFallback: secretPlainFallbackUsed,
}));
ipcMain.handle('store:saveAccount', (_e, acc) => {
  const now = Date.now();
  let existing = acc.id ? store.accounts.find((a) => a.id === acc.id) : null;
  const data = {
    id: existing ? existing.id : 'acc' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    label: (acc.label || '').trim() || 'Akun Baru',
    username: (acc.username || '').trim(),
    displayName: (acc.displayName || '').trim(),
    role: ['Main', 'Alt', 'Farm'].includes(acc.role) ? acc.role : 'Alt',
    robux: typeof acc.robux === 'number' ? acc.robux : (existing ? existing.robux : null),
    userId: acc.userId || (existing ? existing.userId : null),
    cookieEnc: existing ? existing.cookieEnc : '',
    dcCount: existing ? (existing.dcCount || 0) : 0,
    createdAt: existing ? existing.createdAt : now,
  };
  if (acc.cookie && String(acc.cookie).trim()) data.cookieEnc = encSecret(cleanCookie(acc.cookie));
  if (existing) store.accounts[store.accounts.indexOf(existing)] = data;
  else store.accounts.push(data);
  saveStore();
  return sanitizeAccount(data);
});
handle('accounts:reorder', (_e, ids) => {
  const order = Array.isArray(ids) ? ids : [];
  const pos = new Map(order.map((id, i) => [id, i]));
  store.accounts.sort((a, b) => {
    const pa = pos.has(a.id) ? pos.get(a.id) : 9999;
    const pb = pos.has(b.id) ? pos.get(b.id) : 9999;
    return pa - pb;
  });
  saveStore();
  return store.accounts.map(sanitizeAccount);
});
ipcMain.handle('store:deleteAccount', async (_e, id) => {
  await stopSession(id).catch(() => {});
  store.accounts = store.accounts.filter((a) => a.id !== id);
  store.squads = store.squads.map((s) => Object.assign({}, s, { accountIds: (s.accountIds || []).filter((x) => x !== id) }));
  sessions.delete(id);
  if (store.persistedSessions) delete store.persistedSessions[id];
  saveStore();
  return store.accounts.map(sanitizeAccount);
});
ipcMain.handle('accounts:refresh', async (_e, id) => {
  const acc = store.accounts.find((a) => a.id === id);
  if (!acc) throw new Error('Akun tidak ditemukan');
  const cookie = cleanCookie(decSecret(acc.cookieEnc));
  if (!cookie) throw new Error('Akun belum punya cookie .ROBLOSECURITY. Edit akun lalu tempel cookie.');
  const idn = await fetchIdentity(cookie);
  acc.userId = idn.userId; acc.username = idn.username; acc.displayName = idn.displayName; acc.robux = idn.robux;
  if (!acc.label || acc.label === 'Akun Baru') acc.label = idn.displayName;
  saveStore();
  log('success', 'Profil ' + idn.displayName + ' (@' + idn.username + ') diperbarui' + (idn.robux != null ? ' · R$ ' + idn.robux.toLocaleString('id-ID') : ''));
  return sanitizeAccount(acc);
});
ipcMain.handle('store:saveFavorites', (_e, favs) => { store.favorites = (Array.isArray(favs) ? favs : []).slice(0, 500); saveStore(); return store.favorites; });
ipcMain.handle('store:saveSquads', (_e, squads) => { store.squads = (Array.isArray(squads) ? squads : []).slice(0, 200); saveStore(); return store.squads; });
ipcMain.handle('store:saveMacros', (_e, macros) => {
  store.macros = (Array.isArray(macros) ? macros : []).slice(0, 100).map((m) => Object.assign({}, m, { events: Array.isArray(m && m.events) ? m.events.slice(0, 20000) : [] }));
  saveStore(); return store.macros;
});
ipcMain.handle('store:deleteMacro', (_e, id) => { store.macros = store.macros.filter((m) => m.id !== id); saveStore(); return store.macros; });
handle('store:wipe', async () => {
  await stopAllSessions().catch(() => {});
  sessions.clear();
  store.accounts = []; store.favorites = []; store.squads = []; store.macros = []; store.linkHistory = []; store.persistedSessions = {};
  store.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  saveStore(); buildTray();
  // Bersihkan efek OS dari profil sebelumnya: Run key + FastFlag grafis.
  try { await applyAutoStartWithWindows(); } catch (_) {}
  try { applyGfxProfile('normal'); } catch (_) {}
  return true;
});
const SETTINGS_ALLOWLIST = ['clientPath', 'waveDelaySec', 'trimIntervalMin', 'monitorIndex', 'theme', 'lang', 'tray', 'closeToTray', 'autoTile', 'borderMode', 'stealthTaskbar', 'hardRamCapMb', 'hardCpuCapPct', 'ecoQos', 'muteAllAudio', 'autoRenameWindows', 'autoStartWithWindows', 'gfxProfile'];
handle('settings:set', async (_e, partial) => {
  const src = partial || {};
  const p = {};
  for (const k of SETTINGS_ALLOWLIST) if (Object.prototype.hasOwnProperty.call(src, k)) p[k] = src[k];
  if (src.bot) p.bot = src.bot;
  if (p.bot) {
    const b = store.settings.bot;
    // Secrets are write-only from the renderer: masked/empty values keep the stored secret;
    // explicit clear only via clearSecrets (Reset Bot button).
    if (p.bot.clearSecrets) { b.telegramToken = ''; b.discordWebhook = ''; }
    else {
      if (p.bot.telegramToken != null && p.bot.telegramToken !== BOT_MASK && p.bot.telegramToken !== '') b.telegramToken = encSecret(p.bot.telegramToken);
      if (p.bot.discordWebhook != null && p.bot.discordWebhook !== BOT_MASK && p.bot.discordWebhook !== '') b.discordWebhook = encSecret(p.bot.discordWebhook);
    }
    if (p.bot.telegramChatId != null) b.telegramChatId = String(p.bot.telegramChatId || '');
    delete p.bot;
  }
  if (p.clientPath != null && String(p.clientPath) && path.basename(String(p.clientPath)).toLowerCase() !== 'robloxplayerbeta.exe') {
    log('warn', 'clientPath diabaikan: nama file harus RobloxPlayerBeta.exe');
    delete p.clientPath;
  }
  if (p.waveDelaySec != null) p.waveDelaySec = Math.max(0, Math.min(30, Number(p.waveDelaySec) || 0));
  if (p.trimIntervalMin != null) p.trimIntervalMin = Math.max(5, Math.min(60, Number(p.trimIntervalMin) || 5));
  if (p.monitorIndex != null) p.monitorIndex = Math.max(0, Math.trunc(Number(p.monitorIndex) || 0));
  if (p.theme != null && !['gelap', 'terang'].includes(p.theme)) delete p.theme;
  if (p.lang != null && !['id', 'en'].includes(p.lang)) delete p.lang;
  if (p.tray != null) p.tray = !!p.tray;
  if (p.closeToTray != null) p.closeToTray = !!p.closeToTray;
  if (p.autoTile != null) {
    const at = (p.autoTile && typeof p.autoTile === 'object') ? p.autoTile : {};
    p.autoTile = {
      enabled: at.enabled != null ? !!at.enabled : true,
      mode: ['fit', 'fixed', 'mini', 'tile', 'tiny', 'micro320'].includes(at.mode) ? at.mode : 'tile',
      cols: Math.max(0, Math.min(8, Math.trunc(Number(at.cols) || 0))),
      border: at.border === 'noborder' ? 'noborder' : 'border',
    };
  }
  if (p.borderMode != null) p.borderMode = p.borderMode === 'noborder' ? 'noborder' : 'border';
  if (p.stealthTaskbar != null) p.stealthTaskbar = !!p.stealthTaskbar;
  if (p.hardRamCapMb != null) { let v = Math.trunc(Number(p.hardRamCapMb) || 0); if (v > 0 && v < 60) v = 60; p.hardRamCapMb = Math.max(0, Math.min(4096, v)); }
  if (p.hardCpuCapPct != null) { let v = Math.trunc(Number(p.hardCpuCapPct) || 0); if (v > 0 && v < 5) v = 5; p.hardCpuCapPct = Math.max(0, Math.min(99, v)); }
  if (p.ecoQos != null) p.ecoQos = !!p.ecoQos;
  if (p.muteAllAudio != null) p.muteAllAudio = !!p.muteAllAudio;
  if (p.autoRenameWindows != null) p.autoRenameWindows = !!p.autoRenameWindows;
  if (p.autoStartWithWindows != null) p.autoStartWithWindows = !!p.autoStartWithWindows;
  if (p.gfxProfile != null && !GFX_PROFILES.includes(p.gfxProfile)) delete p.gfxProfile;
  const needTray = Object.prototype.hasOwnProperty.call(p, 'tray');
  const prevGfxProfile = store.settings.gfxProfile || 'normal';
  Object.assign(store.settings, p);
  saveStore();
  if (p.trimIntervalMin != null && !engines.perf.superIrit) engines.perf.trimIntervalMin = p.trimIntervalMin;
  if (needTray) buildTray();
  if (p.hardRamCapMb != null || p.hardCpuCapPct != null || p.ecoQos != null || p.muteAllAudio != null || p.autoRenameWindows != null) {
    const n = applyCapsToAllSessions();
    applyMuteToAllSessions();
    if (p.autoRenameWindows === false) for (const s of sessions.values()) restoreWindowTitle(s);
    const c = capsFromSettings();
    log('info', 'Hard cap OS: RAM ' + (c.ramMb ? c.ramMb + ' MB/sesi' : 'OFF') + ' · CPU ' + (c.cpuPct ? c.cpuPct + '%/sesi' : 'OFF') + ' · EcoQoS ' + (store.settings.ecoQos ? 'ON' : 'OFF') + ' · Mute ' + (store.settings.muteAllAudio ? 'ON' : 'OFF') + ' · Rename ' + (store.settings.autoRenameWindows ? 'ON' : 'OFF') + ' — diterapkan ke ' + n + ' sesi berjalan.');
  }
  let autoStartOk = null;
  if (p.autoStartWithWindows != null) {
    autoStartOk = await applyAutoStartWithWindows().catch(() => false);
    log(autoStartOk ? 'success' : 'warn', autoStartOk ? ('Auto-start Windows ' + (store.settings.autoStartWithWindows ? 'AKTIF' : 'NONAKTIF') + ' (Run key EgsyRob).') : 'Auto-start Windows gagal diubah (reg.exe).');
  }
  if (p.gfxProfile != null) {
    const r = applyGfxProfile(store.settings.gfxProfile);
    if (!r.ok) { store.settings.gfxProfile = prevGfxProfile; saveStore(); }
  }
  return autoStartOk == null ? store.settings : Object.assign({}, store.settings, { autoStartOk });
});
ipcMain.handle('links:list', () => store.linkHistory || []);
handle('links:add', (_e, entry) => {
  const e = entry || {};
  const url = String(e.url || '').trim();
  const placeId = e.placeId ? String(e.placeId) : '';
  const jobId = e.jobId ? String(e.jobId) : '';
  const linkCode = e.linkCode || e.accessCode || '';
  if (!url && !placeId && !jobId && !linkCode) return store.linkHistory;
  const labelIn = String(e.label || '').trim().slice(0, 80);
  const baseKey = url || [placeId, jobId, linkCode].filter(Boolean).join('|');
  const key = labelIn ? baseKey + '#' + labelIn.toLowerCase() : baseKey;
  const now = Date.now();
  const existing = store.linkHistory.find((x) => x.key === key) || (!labelIn && url ? store.linkHistory.find((x) => x.url === url) : null);
  const merged = {
    id: existing ? existing.id : 'lnk' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    key, url,
    label: labelIn || (existing && existing.label) || '',
    name: e.name || (existing && existing.name) || '',
    placeId, jobId,
    linkCode: e.linkCode || '', accessCode: e.accessCode || '',
    shareCode: e.shareCode || '', linkType: e.linkType || '',
    kind: linkKind(e),
    useCount: existing ? (existing.useCount || 0) : 0,
    lastUsedAt: existing ? existing.lastUsedAt : now, createdAt: existing ? existing.createdAt : now,
  };
  store.linkHistory = [merged, ...store.linkHistory.filter((x) => x.id !== merged.id)].slice(0, 50);
  saveStore();
  send('links:update', store.linkHistory);
  return store.linkHistory;
});
handle('links:update', (_e, id, patch) => {
  const idx = store.linkHistory.findIndex((x) => x.id === id);
  if (idx < 0) throw new Error('Link tidak ditemukan (mungkin sudah dihapus).');
  const cur = store.linkHistory[idx];
  const p = patch || {};
  const url = String(p.url != null ? p.url : (cur.url || '')).trim().slice(0, 500);
  const label = String(p.label != null ? p.label : (cur.label || '')).trim().slice(0, 80);
  const placeId = p.placeId != null ? String(p.placeId) : (cur.placeId || '');
  if (placeId && !/^\d+$/.test(placeId)) throw new Error('placeId tidak valid.');
  const jobId = p.jobId != null ? String(p.jobId) : (cur.jobId || '');
  if (jobId && !/^[A-Za-z0-9\-]+$/.test(jobId)) throw new Error('jobId tidak valid.');
  const linkCode = p.linkCode != null ? String(p.linkCode) : (cur.linkCode || '');
  const entry = Object.assign({}, cur, {
    url, label, placeId, jobId,
    linkCode,
    accessCode: p.accessCode != null ? String(p.accessCode) : (cur.accessCode || ''),
    shareCode: p.shareCode != null ? String(p.shareCode) : (cur.shareCode || ''),
    linkType: p.linkType != null ? String(p.linkType) : (cur.linkType || ''),
    name: p.name !== undefined ? String(p.name || '') : (cur.name || ''),
  });
  entry.kind = linkKind(entry);
  entry.key = (url || [placeId, jobId, linkCode].filter(Boolean).join('|')) + (label ? '#' + label.toLowerCase() : '');
  if (store.linkHistory.some((x, i) => i !== idx && x.key === entry.key)) throw new Error('Link dengan nama itu sudah ada di daftar.');
  store.linkHistory[idx] = entry;
  saveStore();
  send('links:update', store.linkHistory);
  return store.linkHistory;
});
handle('links:remove', (_e, id) => { store.linkHistory = store.linkHistory.filter((x) => x.id !== id); saveStore(); send('links:update', store.linkHistory); return store.linkHistory; });
handle('links:clear', () => { store.linkHistory = []; saveStore(); send('links:update', store.linkHistory); return store.linkHistory; });
ipcMain.handle('game:lookup', async (_e, placeId) => lookupGame(placeId));
ipcMain.handle('game:resolveShare', async (_e, code, linkType, accountId) => {
  const acc = (accountId && store.accounts.find((a) => a.id === accountId)) || store.accounts.find((a) => a.cookieEnc);
  if (!acc) throw new Error('Tambahkan akun (cookie) dulu untuk resolve link share.');
  const cookie = cleanCookie(decSecret(acc.cookieEnc));
  const r = await resolveShareLink(cookie, String(code || ''), linkType || 'Server');
  let gameName = '';
  if (r.placeId) { const g = await lookupGame(r.placeId).catch(() => null); if (g) gameName = g.name; }
  return Object.assign({}, r, { gameName });
});
handle('launch:one', async (_e, id, target) => launchAccount(id, target || {}));
handle('launch:many', async (_e, list) => {
  const out = [];
  const delay = Math.max(0, Number(store.settings.waveDelaySec) || 0) * 1000;
  for (let i = 0; i < (list || []).length; i++) {
    const item = list[i];
    const existing = sessions.get(item.id);
    if (existing && (existing.status === 'running' || existing.status === 'launching')) {
      out.push({ id: item.id, ok: false, error: 'Sudah berjalan — dilewati (hindari redeem ganda)' });
      log('warn', 'Launch dilewati: ' + accountLabel(item.id) + ' sudah berjalan.');
      continue;
    }
    try { out.push(Object.assign({ id: item.id, ok: true }, await launchAccount(item.id, item.target || {}))); }
    catch (e) {
      out.push({ id: item.id, ok: false, error: e.message });
      const lvl = /sedang diluncurkan|dilewati/i.test(e.message || '') ? 'warn' : 'error';
      log(lvl, (accountLabel(item.id)) + ': ' + e.message);
    }
    if (i < list.length - 1 && delay) await sleep(delay);
  }
  return out;
});
handle('launch:stop', async (_e, id) => stopSession(id));
handle('launch:stopAll', async () => stopAllSessions());
ipcMain.handle('windows:layout', (_e, action, payload) => layoutWindows(action, payload || {}));
handle('stealth:apply', (_e, on) => { store.settings.stealthTaskbar = !!on; saveStore(); applyStealth(!!on); return store.settings.stealthTaskbar; });
handle('windows:hideAll', () => { let n = 0; for (const s of sessions.values()) if (s.hwnd) { hideSessionWindow(s); n++; } if (n) log('info', 'Semua window Roblox disembunyikan ke latar (tanpa tombol taskbar). Klik akun di EgsyRob buat memunculkannya.'); return n; });
ipcMain.handle('perf:trim', () => trimRamAll());
ipcMain.handle('perf:performance', (_e, on) => { engines.perf.on = !!on; const n = setPerformance(!!on); pushEngineState(); return { procs: n, on: engines.perf.on }; });
ipcMain.handle('perf:cleanCache', async () => cleanCache());
handle('perf:setSuperIrit', (_e, on) => setSuperIrit(!!on));
handle('perf:setHemat', (_e, on) => setHemat(!!on));
handle('sessions:resetDc', () => { for (const s of sessions.values()) s.dcCount = 0; persistSessions(); monitorTick(); return true; });
handle('report:manual', () => { const f = writeErrorReport('manual', 'Dibuat manual dari Setelan'); if (f) log('success', 'Laporan error dibuat: ' + f); return f; });
handle('report:openFolder', async () => { const dir = getReportsDir(); try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {} await shell.openPath(dir); return dir; });
handle('report:clientError', (_e, msg) => maybeWriteReport('renderer', String(msg || 'renderer error')));
handle('perf:setTrimCfg', (_e, cfg) => {
  if (cfg && cfg.autoTrim != null) engines.perf.autoTrim = !!cfg.autoTrim;
  if (cfg && cfg.trimIntervalMin != null && !engines.perf.superIrit) engines.perf.trimIntervalMin = Math.max(5, Math.min(60, Number(cfg.trimIntervalMin) || 5));
  pushEngineState();
  return engineState();
});
handle('perf:setCaps', (_e, cfg) => {
  const c = cfg || {};
  if (c.hardRamCapMb != null) { let v = Math.trunc(Number(c.hardRamCapMb) || 0); if (v > 0 && v < 60) v = 60; store.settings.hardRamCapMb = Math.max(0, Math.min(4096, v)); }
  if (c.hardCpuCapPct != null) { let v = Math.trunc(Number(c.hardCpuCapPct) || 0); if (v > 0 && v < 5) v = 5; store.settings.hardCpuCapPct = Math.max(0, Math.min(99, v)); }
  if (c.ecoQos != null) store.settings.ecoQos = !!c.ecoQos;
  if (c.muteAllAudio != null) store.settings.muteAllAudio = !!c.muteAllAudio;
  if (c.autoRenameWindows != null) store.settings.autoRenameWindows = !!c.autoRenameWindows;
  saveStore();
  const n = applyCapsToAllSessions();
  applyMuteToAllSessions();
  if (c.autoRenameWindows === false) for (const s of sessions.values()) restoreWindowTitle(s);
  const cc = capsFromSettings();
  log('info', 'Hard cap OS diperbarui: RAM ' + (cc.ramMb ? cc.ramMb + ' MB/sesi' : 'OFF') + ' · CPU ' + (cc.cpuPct ? cc.cpuPct + '%/sesi' : 'OFF') + ' · EcoQoS ' + (store.settings.ecoQos ? 'ON' : 'OFF') + ' · Mute ' + (store.settings.muteAllAudio ? 'ON' : 'OFF') + ' · Rename ' + (store.settings.autoRenameWindows ? 'ON' : 'OFF') + ' — diterapkan ke ' + n + ' sesi berjalan.');
  return { applied: n, settings: { hardRamCapMb: cc.ramMb, hardCpuCapPct: cc.cpuPct, ecoQos: !!store.settings.ecoQos, muteAllAudio: !!store.settings.muteAllAudio, autoRenameWindows: !!store.settings.autoRenameWindows } };
});
handle('gfx:apply', (_e, profile) => {
  const p = GFX_PROFILES.includes(profile) ? profile : 'normal';
  const r = applyGfxProfile(p);
  if (r.ok) { store.settings.gfxProfile = p; saveStore(); }
  return Object.assign({}, r, { profile: r.ok ? p : (store.settings.gfxProfile || 'normal') });
});
const gameIconCache = new Map();
const gameIconInflight = new Map();
handle('games:icon', async (_e, placeId) => {
  const pid = String(placeId || '');
  if (!/^\d+$/.test(pid)) return '';
  if (gameIconCache.has(pid)) return gameIconCache.get(pid);
  if (gameIconInflight.has(pid)) return gameIconInflight.get(pid);
  const url = 'https://thumbnails.roblox.com/v1/places/gameicons?placeIds=' + pid + '&returnPolicy=PlaceHolder&size=512x512&format=Png&isCircular=false';
  const tryFetch = async (cookie) => {
    const headers = { 'User-Agent': UA };
    if (cookie) headers.Cookie = '.ROBLOSECURITY=' + cookie;
    // Step 1: API balas JSON {data:[{imageUrl}]} — bukan gambar langsung.
    const res = await fetchTO(url, { headers }, 12000);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json().catch(() => null);
    const imageUrl = j && Array.isArray(j.data) && j.data[0] ? String(j.data[0].imageUrl || '') : '';
    if (!/^https:\/\//i.test(imageUrl)) throw new Error('imageUrl tidak ada');
    // Step 2: unduh gambarnya dari CDN.
    const imgRes = await fetchTO(imageUrl, { headers: { 'User-Agent': UA } }, 12000);
    if (!imgRes.ok) throw new Error('HTTP gambar ' + imgRes.status);
    const imgCt = String(imgRes.headers.get('content-type') || '');
    if (!/^image\//i.test(imgCt)) throw new Error('bukan gambar: ' + imgCt);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (!buf.length) throw new Error('gambar kosong');
    if (buf.length > 2 * 1024 * 1024) throw new Error('gambar terlalu besar');
    return 'data:image/png;base64,' + buf.toString('base64');
  };
  const run = (async () => {
    let dataUrl = '';
    try { dataUrl = await tryFetch(''); }
    catch (_) {
      const acc = store.accounts.find((a) => a && a.cookieEnc);
      if (acc) { try { dataUrl = await tryFetch(cleanCookie(decSecret(acc.cookieEnc))); } catch (_) {} }
    }
    if (dataUrl) {
      if (gameIconCache.size > 60) gameIconCache.clear();
      gameIconCache.set(pid, dataUrl);
    }
    return dataUrl;
  })();
  gameIconInflight.set(pid, run);
  try { return await run; } finally { gameIconInflight.delete(pid); }
});
handle('backup:export', async () => {
  const def = 'egsyrob-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  const r = await dialog.showSaveDialog(win, { title: 'Export Backup EgsyRob', defaultPath: def, filters: [{ name: 'EgsyRob Backup', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  const settings = JSON.parse(JSON.stringify(store.settings || {}));
  if (settings.bot) settings.bot = { telegramChatId: settings.bot.telegramChatId || '' }; // secret bot tidak ikut backup
  // Cookie berawalan plain: (fallback base64 saat DPAPI tak tersedia) TIDAK ikut
  // diexport — file backup tidak boleh berisi cookie yang bisa dibaca siapa pun.
  let plainStripped = 0;
  const exportAccounts = (store.accounts || []).map((a) => {
    if (a && typeof a.cookieEnc === 'string' && a.cookieEnc.startsWith('plain:')) { plainStripped++; return Object.assign({}, a, { cookieEnc: '' }); }
    return a;
  });
  const data = {
    app: 'EgsyRob', kind: 'egsyrob-backup', version: 2, exportedAt: new Date().toISOString(),
    accounts: exportAccounts, favorites: store.favorites, squads: store.squads,
    macros: store.macros, linkHistory: store.linkHistory, settings,
  };
  fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  log('success', 'Backup diexport: ' + r.filePath + ' (cookie = cipher DPAPI per-PC, bisa dibuka hanya di PC/user yang sama; secret bot TIDAK ikut' + (plainStripped ? '; ' + plainStripped + ' cookie plain-base64 TIDAK ikut (tempel ulang cookie setelah import di PC lain)' : '') + ').');
  return { ok: true, path: r.filePath, counts: { accounts: store.accounts.length, favorites: store.favorites.length, squads: store.squads.length, macros: store.macros.length, links: store.linkHistory.length } };
});
handle('backup:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import Backup EgsyRob', filters: [{ name: 'EgsyRob Backup', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
  let data;
  try { data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); }
  catch (e) { throw new Error('File backup tidak valid (bukan JSON): ' + e.message); }
  if (!data || data.kind !== 'egsyrob-backup' || !Array.isArray(data.accounts)) throw new Error('Format backup tidak dikenali — pilih file hasil Export Backup EgsyRob (kind egsyrob-backup).');
  const mergeById = (target, inc) => {
    if (!Array.isArray(inc)) return 0;
    let n = 0;
    for (const item of inc) {
      if (!item || typeof item !== 'object') continue;
      if (item.id) {
        const i = target.findIndex((x) => x.id === item.id);
        if (i >= 0) target[i] = item; else target.push(item);
      } else target.push(item);
      n++;
    }
    return n;
  };
  // Sanitasi akun seperti store:saveAccount — cookie lama TIDAK boleh hilang
  // hanya karena backup tidak membawa cookieEnc (mis. plain: yang disaring).
  const sanitizeImportedAccount = (a) => {
    const existing = a.id ? store.accounts.find((x) => x.id === a.id) : null;
    const now = Date.now();
    return {
      id: existing ? existing.id : (typeof a.id === 'string' && a.id ? a.id : 'acc' + now.toString(36) + Math.random().toString(36).slice(2, 6)),
      label: String(a.label || '').trim().slice(0, 80) || 'Akun Baru',
      username: String(a.username || '').trim().slice(0, 60),
      displayName: String(a.displayName || '').trim().slice(0, 60),
      role: ['Main', 'Alt', 'Farm'].includes(a.role) ? a.role : 'Alt',
      robux: typeof a.robux === 'number' && isFinite(a.robux) ? a.robux : (existing ? existing.robux : null),
      userId: a.userId != null ? a.userId : (existing ? existing.userId : null),
      cookieEnc: typeof a.cookieEnc === 'string' && a.cookieEnc ? a.cookieEnc.slice(0, 20000) : (existing ? existing.cookieEnc : ''),
      proxy: typeof a.proxy === 'string' ? a.proxy.slice(0, 300) : '',
      dcCount: existing ? (existing.dcCount || 0) : 0,
      createdAt: typeof a.createdAt === 'number' ? a.createdAt : (existing ? existing.createdAt : now),
    };
  };
  const nAcc = mergeById(store.accounts, data.accounts.slice(0, 200).map(sanitizeImportedAccount));
  const nFav = mergeById(store.favorites, data.favorites);
  const nSq = mergeById(store.squads, data.squads);
  const nMac = mergeById(store.macros, data.macros);
  const nLink = mergeById(store.linkHistory, data.linkHistory);
  store.favorites = (store.favorites || []).slice(0, 500);
  store.squads = (store.squads || []).slice(0, 200);
  store.macros = (store.macros || []).slice(0, 100).map((m) => Object.assign({}, m, { events: Array.isArray(m && m.events) ? m.events.slice(0, 20000) : [] }));
  store.linkHistory = (store.linkHistory || []).slice(0, 50);
  if (data.settings && typeof data.settings === 'object') {
    const inc = data.settings;
    if (inc.waveDelaySec != null && isFinite(Number(inc.waveDelaySec))) store.settings.waveDelaySec = Math.max(0, Math.min(30, Number(inc.waveDelaySec)));
    if (inc.trimIntervalMin != null && isFinite(Number(inc.trimIntervalMin))) store.settings.trimIntervalMin = Math.max(5, Math.min(60, Number(inc.trimIntervalMin) || 5));
    if (inc.monitorIndex != null && isFinite(Number(inc.monitorIndex))) store.settings.monitorIndex = Math.max(0, Math.trunc(Number(inc.monitorIndex)));
    if (inc.hardRamCapMb != null && isFinite(Number(inc.hardRamCapMb))) store.settings.hardRamCapMb = Number(inc.hardRamCapMb);
    if (inc.hardCpuCapPct != null && isFinite(Number(inc.hardCpuCapPct))) store.settings.hardCpuCapPct = Number(inc.hardCpuCapPct);
    for (const k of ['theme', 'lang', 'gfxProfile']) if (inc[k] != null) store.settings[k] = String(inc[k]);
    if (inc.borderMode != null) store.settings.borderMode = inc.borderMode === 'noborder' ? 'noborder' : 'border';
    for (const k of ['tray', 'closeToTray', 'stealthTaskbar', 'ecoQos', 'muteAllAudio', 'autoRenameWindows', 'autoStartWithWindows']) if (inc[k] != null) store.settings[k] = !!inc[k];
    if (inc.clientPath && path.basename(String(inc.clientPath)).toLowerCase() === 'robloxplayerbeta.exe') store.settings.clientPath = String(inc.clientPath);
    if (inc.autoTile && typeof inc.autoTile === 'object') {
      store.settings.autoTile = {
        enabled: inc.autoTile.enabled != null ? !!inc.autoTile.enabled : true,
        mode: ['fit', 'fixed', 'mini', 'tile', 'tiny', 'micro320'].includes(inc.autoTile.mode) ? inc.autoTile.mode : 'tile',
        cols: Math.max(0, Math.min(8, Math.trunc(Number(inc.autoTile.cols) || 0))),
        border: inc.autoTile.border === 'noborder' ? 'noborder' : 'border',
      };
    }
    // Re-sanitize numerik cap seperti settings:set.
    let v = Math.trunc(Number(store.settings.hardRamCapMb) || 0); if (v > 0 && v < 60) v = 60; store.settings.hardRamCapMb = Math.max(0, Math.min(4096, v));
    v = Math.trunc(Number(store.settings.hardCpuCapPct) || 0); if (v > 0 && v < 5) v = 5; store.settings.hardCpuCapPct = Math.max(0, Math.min(99, v));
    if (!GFX_PROFILES.includes(store.settings.gfxProfile)) store.settings.gfxProfile = 'normal';
    if (!['gelap', 'terang'].includes(store.settings.theme)) store.settings.theme = 'gelap';
    if (!['id', 'en'].includes(store.settings.lang)) store.settings.lang = 'id';
  }
  saveStore();
  // Samakan efek samping OS dengan settings:set/perf:setCaps agar sesi live
  // dan sistem (Run key, ClientAppSettings, tray) mengikuti nilai import.
  try { buildTray(); } catch (_) {}
  try { applyAutoStartWithWindows().catch(() => {}); } catch (_) {}
  if (data.settings && data.settings.gfxProfile != null) {
    const r = applyGfxProfile(store.settings.gfxProfile);
    if (!r.ok) { store.settings.gfxProfile = 'normal'; saveStore(); }
  }
  try { applyCapsToAllSessions(); } catch (_) {}
  try { applyMuteToAllSessions(); } catch (_) {}
  if (!store.settings.autoRenameWindows) for (const s of sessions.values()) restoreWindowTitle(s);
  log('success', 'Backup diimport: ' + nAcc + ' akun, ' + nFav + ' favorit, ' + nSq + ' skuad, ' + nMac + ' makro, ' + nLink + ' link (digabung per ID).');
  return { ok: true, counts: { accounts: nAcc, favorites: nFav, squads: nSq, macros: nMac, links: nLink } };
});
ipcMain.handle('engine:setClone', (_e, cfg) => setClone(cfg || {}));
ipcMain.handle('engine:setAutoTap', (_e, cfg) => setAutoTap(cfg || {}));
ipcMain.handle('engine:setAfk', (_e, cfg) => setAfk(cfg || {}));
ipcMain.handle('engine:getState', () => engineState());
ipcMain.handle('engine:stopAll', () => {
  macroAbort = true;
  setClone({ on: false }); setAutoTap({ on: false });
  log('info', 'Semua otomasi dihentikan (ESC)');
  return engineState();
});
ipcMain.handle('macro:toggleRecord', () => toggleRecord());
ipcMain.handle('macro:playToggle', async (_e, id, targetIds) => {
  if (engines.macroPlaying) { macroAbort = true; log('info', 'Putar makro dihentikan'); return { playing: false }; }
  const m = store.macros.find((x) => x.id === id);
  if (!m) throw new Error('Makro tidak ditemukan');
  playMacroEvents(m.events || [], targetIds).catch((e) => log('error', e.message));
  return { playing: true };
});
handle('bot:sendTest', async (_e, cfg) => {
  const b = (cfg && cfg.bot) || {};
  const tokenRaw = (b.telegramToken && b.telegramToken !== BOT_MASK) ? b.telegramToken : decSecret(store.settings.bot.telegramToken);
  const token = /^\d+:[A-Za-z0-9_-]{30,}$/.test(tokenRaw || '') ? tokenRaw : '';
  if (tokenRaw && !token) log('warn', 'Token Telegram formatnya tidak valid — dilewati.');
  const chatId = b.telegramChatId || store.settings.bot.telegramChatId;
  const hookRaw = (b.discordWebhook && b.discordWebhook !== BOT_MASK) ? b.discordWebhook : decSecret(store.settings.bot.discordWebhook);
  const hook = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//i.test(hookRaw || '') ? hookRaw : '';
  if (hookRaw && !hook) log('warn', 'Webhook Discord tidak valid (harus discord.com/api/webhooks/...) — dilewati.');
  const message = (cfg && cfg.message) || 'EgsyRob clone: Halo dari Bot Ops!';
  const results = {};
  if (token && chatId) {
    const r = await fetchTO('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
    });
    results.telegram = r.ok;
    if (!r.ok) log('error', 'Telegram gagal (HTTP ' + r.status + ') — cek token/chat ID');
  }
  if (hook) {
    const r = await fetchTO(hook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: message }),
    });
    results.discord = r.ok;
    if (!r.ok) log('error', 'Discord webhook gagal (HTTP ' + r.status + ')');
  }
  if (!Object.keys(results).length) throw new Error('Isi Token Telegram + Chat ID atau Discord Webhook dulu.');
  if (results.telegram || results.discord) log('success', 'Bot Ops: pesan tes terkirim');
  return results;
});
ipcMain.handle('client:resolve', () => ({ resolved: resolveClient(), candidates: clientCandidates().slice(0, 5), custom: store.settings.clientPath || '' }));
handle('client:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Pilih RobloxPlayerBeta.exe', properties: ['openFile'],
    filters: [{ name: 'Roblox Client', extensions: ['exe'] }],
  });
  if (res.canceled || !res.filePaths[0]) return { canceled: true };
  store.settings.clientPath = res.filePaths[0];
  saveStore();
  log('success', 'Client dipilih: ' + res.filePaths[0]);
  return { canceled: false, path: res.filePaths[0] };
});
ipcMain.handle('app:screens', () => screen.getAllDisplays().map((d, i) => ({
  index: i, label: d.label || ('Monitor ' + (i + 1)), primary: d.id === screen.getPrimaryDisplay().id,
  workArea: d.workArea, size: d.size,
})));
ipcMain.handle('app:drives', () => drivesInfo());
handle('app:openExternal', (_e, url) => { if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); return true; });
ipcMain.handle('thumbs:get', async (_e, size) => {
  const tw = size && size.width ? Math.min(1920, Number(size.width)) : 360;
  const th = size && size.height ? Math.min(1200, Number(size.height)) : 225;
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: tw, height: th }, fetchWindowIcons: false });
    const hwnds = new Map(trackedHwnds(null).map((t) => [String(t.hwnd), t]));
    const out = [];
    for (const s of sources) {
      const parts = String(s.id).split(':'); // window:<hwnd>:<pid> (Windows)
      const hwnd = parts[1] || '';
      const t = hwnds.get(hwnd);
      if (t && s.thumbnail && !s.thumbnail.isEmpty()) out.push({ accountId: t.accountId, pid: t.pid, hwnd: t.hwnd, dataUrl: s.thumbnail.toDataURL() });
    }
    return out;
  } catch (_) { return []; }
});
ipcMain.handle('win:control', (_e, a) => {
  if (!win) return;
  if (a === 'min') win.minimize();
  else if (a === 'max') { win.isMaximized() ? win.unmaximize() : win.maximize(); }
  else if (a === 'close') win.close();
  else if (a === 'show') showWindow();
});

// ---------------- app lifecycle ----------------
app.whenReady().then(() => {
  if (!gotSingleLock) return;
  createWindow();
  buildTray();
  registerHotkeys();
  ensureMultiMutex();
  try { fs.mkdirSync(getReportsDir(), { recursive: true }); } catch (_) {}
  if (!win32.available) log('warn', 'Win32 (koffi) tidak tersedia: ' + win32.loadError + ' — tiling/input-clone nonaktif, UI tetap jalan.');
  else log('info', 'EgsyRob clone siap. Client: ' + (resolveClient() || '(belum terdeteksi)'));
  monitorTick();
  setInterval(monitorTick, 2000);
  applyAutoStartWithWindows().catch(() => {}); // sinkron dua arah (bisa juga menghapus Run key basi)
  try { ensureGfxProfileApplied(); } catch (_) {}
  if (SHOT_PATH) {
    // perf/engine defaults for screenshot parity handled in renderer; nothing extra
  }
});
process.on('uncaughtException', (e) => { console.error(e); try { writeErrorReport('uncaught', (e && e.stack) || String(e)); } catch (_) {} });
process.on('unhandledRejection', (e) => { console.error(e); try { writeErrorReport('unhandledRejection', (e && e.stack) || String(e)); } catch (_) {} });
app.on('before-quit', () => { app.isQuitting = true; });
app.on('will-quit', () => {
  try { releaseCloneInputs(); } catch (_) {}
  globalShortcut.unregisterAll();
  if (mutexHolder) { try { mutexHolder.kill(); } catch (_) {} }
  for (const h of mutexHandles) win32.closeHandle(h);
});
app.on('window-all-closed', () => { app.isQuitting = true; app.quit(); });
app.on('activate', () => { if (!win) createWindow(); else showWindow(); });
