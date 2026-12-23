/* EgsyRob clone — renderer */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const api = window.api;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDur = (ms) => {
    if (!ms || ms < 0) ms = 0;
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
  };
  const fmtNum = (n) => Number(n || 0).toLocaleString('id-ID');

  const state = {
    accounts: [], favorites: [], squads: [], macros: [], settings: {},
    sessions: new Map(), procs: [], checked: new Set(), thumbs: {},
    page: 'mulai', sessionFilter: 'all', galleryCols: 3, canvasSlots: 20,
    targetInfo: null, armed: false, sewaStart: null, screenOff: false,
    engines: { clone: { on: false, mode: 'auto', targets: [] }, autotap: { on: false, mode: 'gilir', action: 'click', vk: 32, delayMs: 800 }, afk: { on: false, intervalMin: 15, autoRejoin: false, rejoinDelaySec: 10, targets: [] }, perf: { on: false, autoTrim: true, trimIntervalMin: 5 }, recording: false, macroPlaying: false },
    afkTargets: new Set(), logs: [], afkLogs: [], lastTrim: null,
    monitors: [], monitorIndex: 0, borderMode: 'border', autoFit: true, noBorder: false, taskbarHidden: true, capturesOff: true,
    editingAccountId: null, pendingMacro: null, macroSelectedId: null, recStartedAt: 0, recTimer: null, resolvedShare: null, linkHistory: [],
    hw: { threads: 12, ramGB: 16, ramUserChosen: false, gpuTier: 'mid', gpuName: '', gameWeight: 'normal', tierLabel: '' },
    cap: null, cpuLimit: 35, tempGuard: true, modeIrit: false,
  };
  try {
    const saved = JSON.parse(localStorage.getItem('bc-checked') || '[]');
    if (Array.isArray(saved)) state.checked = new Set(saved);
  } catch (_) {}
  function saveChecked() { try { localStorage.setItem('bc-checked', JSON.stringify(Array.from(state.checked))); } catch (_) {} }

  // ---------- toast / log ----------
  function toast(msg, type = 'info') {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 3400);
  }
  function renderNotif() {
    const list = $('#notifList');
    if (!state.logs.length) { list.innerHTML = '<p class="muted small">Belum ada log.</p>'; return; }
    list.innerHTML = state.logs.slice(0, 40).map((l) => {
      const t = new Date(l.ts);
      return `<div class="notif-item ${esc(l.type)}"><time>${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}</time>${esc(l.msg)}</div>`;
    }).join('');
  }
  function addLog(d) {
    state.logs.unshift(d);
    if (state.logs.length > 100) state.logs.length = 100;
    const badge = $('#bellBadge');
    if ($('#notifPanel').hidden) { badge.hidden = false; badge.textContent = state.logs.length > 99 ? '99+' : state.logs.length; }
    renderNotif();
    if (/Auto-Rejoin|terputus|AFK Guard/.test(d.msg)) { state.afkLogs.unshift(d); renderAfkLog(); }
    if (d.type === 'success' || d.type === 'error' || d.type === 'warn') toast(d.msg, d.type);
  }
  $('#btnBell').addEventListener('click', () => {
    const p = $('#notifPanel');
    p.hidden = !p.hidden;
    if (!p.hidden) { $('#bellBadge').hidden = true; renderNotif(); }
  });
  document.addEventListener('click', (e) => {
    const p = $('#notifPanel');
    if (!p.hidden && !e.target.closest('.bell-wrap')) p.hidden = true;
  });

  // ---------- generic helpers ----------
  function openModal(id) { $('#' + id).hidden = false; }
  function closeModal(id) { $('#' + id).hidden = true; }
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
  function renderEngines() {
    const e = state.engines;
    const cloneOn = !!e.clone.on, tapOn = !!e.autotap.on, afkOn = !!e.afk.on;
    const setTop = (btn, on, label) => {
      btn.classList.toggle('on', on);
      const b = btn.querySelector('b');
      if (b) b.textContent = on ? 'ON' : 'OFF';
      if (label) btn.childNodes.forEach(() => {});
    };
    setTop($('#topClone'), cloneOn);
    setTop($('#topTap'), tapOn);
    setTop($('#topAfk'), afkOn);
    $('#topAfk').childNodes[1].textContent = afkOn ? 'AFK ' : 'AFK ';
    $('#cloneBadge').textContent = cloneOn ? `AKTIF · ${runningCount()} AKUN` : 'NONAKTIF';
    $('#cloneBadge').className = 'badge ' + (cloneOn ? 'badge-green' : 'badge-dark');
    $('#btnToggleClone').textContent = cloneOn ? 'Matikan (F8)' : 'Nyalakan (F8)';
    $('#btnToggleClone').className = 'btn btn-sm ' + (cloneOn ? 'btn-red' : 'btn-green');
    $$('#cloneModeCards .radio-card').forEach((c) => c.classList.toggle('on', c.dataset.cloneMode === e.clone.mode));
    $('#tapBadge').textContent = tapOn ? 'ON' : 'OFF';
    $('#tapBadge').className = 'badge ' + (tapOn ? 'badge-green' : 'badge-dark');
    $('#btnToggleTap').textContent = tapOn ? 'Matikan (F6)' : 'Nyalakan (F6)';
    $('#btnToggleTap').className = 'btn btn-sm ' + (tapOn ? 'btn-red' : 'btn-green');
    $$('#tapModeCards .radio-card').forEach((c) => c.classList.toggle('on', c.dataset.tapMode === e.autotap.mode));
    $('#afkBadge').textContent = afkOn ? 'AKTIF' : 'OFF';
    $('#afkBadge').className = 'badge ' + (afkOn ? 'badge-green' : 'badge-dark');
    setSwitch('#swAfk', afkOn);
    setSwitch('#swRejoin', !!e.afk.autoRejoin);
    $('#badgeAfk').textContent = afkOn ? 'AKTIF' : 'MATI';
    $('#badgeMakro').textContent = e.recording ? 'REKAM' : (e.macroPlaying ? 'PUTAR' : 'MATI');
    $('#macroBadge').textContent = e.recording ? '● MEREKAM' : (e.macroPlaying ? '▶ MEMUTAR' : 'SIAP');
    $('#macroBadge').className = 'badge ' + (e.recording ? 'badge-dark' : (e.macroPlaying ? 'badge-green' : 'badge-dark'));
    $('#btnRecordMacro').textContent = e.recording ? '■ Stop Rekam (F9)' : '● Rekam Makro (F9)';
    // perf
    $('#perfBadge').textContent = e.perf.on ? 'AKTIF' : 'NONAKTIF';
    $('#perfBadge').className = 'badge ' + (e.perf.on ? 'badge-green' : 'badge-dark');
    $('#btnTogglePerf').textContent = e.perf.on ? 'Nonaktifkan Mode Performance' : 'Aktifkan Mode Performance';
    $('#btnTogglePerf').className = 'btn ' + (e.perf.on ? 'btn-dark' : 'btn-green');
    const at = $('#tglPerfAutoTrim');
    at.classList.toggle('on', !!e.perf.autoTrim);
    at.querySelector('b').textContent = e.perf.autoTrim ? 'ON' : 'OFF';
    $('#badgePerf').textContent = e.perf.on ? 'PERF ON' : 'PERF';
    const hematOn = !!e.perf.superIrit;
    setSwitch('#swHemat', hematOn);
    setSwitch('#swHematAkun', hematOn);
    const hl1 = $('#hematStateLbl'); if (hl1) hl1.textContent = hematOn ? 'AKTIF' : 'OFF';
    const hl2 = $('#hematStateLblAkun'); if (hl2) hl2.textContent = hematOn ? 'AKTIF' : 'OFF';
    updateStatAuto();
  }
  function setSwitch(sel, on) { const el = $(sel); if (el) el.classList.toggle('on', !!on); }
  function getSwitch(sel) { const el = $(sel); return el ? el.classList.contains('on') : false; }
  function bindSwitch(sel, fn) {
    const el = $(sel); if (!el) return;
    el.addEventListener('click', async () => { el.classList.toggle('on'); await fn(el.classList.contains('on')); });
  }
  function runningCount() { return Array.from(state.sessions.values()).filter((s) => s.status === 'running' || s.status === 'launching').length; }
  function accById(id) { return state.accounts.find((a) => a.id === id); }
  function initials(a) {
    const src = (a.label && a.label !== 'Akun Baru' ? a.label : (a.username || a.displayName || '?')).trim();
    const words = src.split(/[\s_]+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  }
  const AV_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#0891b2', '#059669', '#d97706', '#dc2626', '#4f46e5'];
  function avatarColor(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
  function targetIds() {
    const checkedRunning = Array.from(state.checked).filter((id) => state.sessions.has(id));
    if (checkedRunning.length) return checkedRunning;
    return Array.from(state.sessions.keys());
  }
  function parseLink(str) {
    const raw = (str || '').trim();
    if (!raw) return { placeId: '', jobId: '', accessCode: '', linkCode: '' };
    if (/^\d{4,}$/.test(raw)) return { placeId: raw, jobId: '', accessCode: '', linkCode: '' };
    if (/^vip:/i.test(raw)) return { placeId: '', jobId: '', accessCode: '', linkCode: raw.slice(4).trim() };
    let url = null;
    try { url = new URL(raw); } catch (_) { try { url = new URL('https://' + raw); } catch (_) { return { placeId: '', jobId: '', accessCode: '', linkCode: '' }; } }
    const m = url.pathname.match(/\/(?:games|places)\/(\d+)/i);
    const qp = (k) => url.searchParams.get(k) || '';
    // Share links: roblox.com/share?code=XXX&type=Server|ExperienceInvite
    // and games/start?placeId=..&gameInstanceId=.., roblox://experiences/start?placeId=..
    const shareCode = (qp('code') && /server|experience|invite/i.test(qp('type') || 'server')) ? qp('code') : '';
    return {
      placeId: m ? m[1] : (qp('placeId') || ''),
      jobId: qp('gameInstanceId') || qp('jobId') || '',
      accessCode: qp('accessCode') || '',
      linkCode: qp('privateServerLinkCode') || qp('linkCode') || shareCode || '',
      shareCode,
      linkType: qp('type') || '',
    };
  }
  function targetNeedsPlaceWarning(t) {
    return (t.linkCode || t.accessCode) && !t.placeId;
  }
  const LINK_PLACE_WARN = 'Link private/share ini tidak punya placeId. Tempel link game lengkapnya (yang ada /games/<id>/...?privateServerLinkCode=...) supaya bisa masuk server yang sama — link share pendek tidak bisa dipakai langsung.';
  function collectTarget() {
    // Direct Link: no destination typed -> Roblox Home is the default destination.
    if (!$('#linkInput').value.trim()) return { placeId: '', jobId: '', accessCode: '', linkCode: '', shareCode: '', linkType: '', url: '', gameName: 'Lobby', mode: 'direct' };
    const p = parseLink($('#linkInput').value);
    const out = Object.assign({}, p, { gameName: state.targetInfo && state.targetInfo.placeId === p.placeId ? state.targetInfo.name : '', mode: 'direct', url: $('#linkInput').value.trim() });
    if (p.shareCode && state.resolvedShare && state.resolvedShare.code === p.shareCode) {
      if (!out.placeId) out.placeId = state.resolvedShare.placeId;
      if (state.resolvedShare.linkCode) out.linkCode = state.resolvedShare.linkCode;
      if (state.resolvedShare.jobId && !out.jobId) out.jobId = state.resolvedShare.jobId;
      if (state.resolvedShare.gameName && !out.gameName) out.gameName = state.resolvedShare.gameName;
    }
    return out;
  }

  // ---------- navigation ----------
  function goPage(page) {
    state.page = page;
    $$('.side-btn[data-page]').forEach((b) => b.classList.toggle('on', b.dataset.page === page));
    $$('.page').forEach((p) => p.classList.toggle('on', p.id === 'page-' + page));
    $('#mainScroll').scrollTop = 0;
    if (page === 'akun' || page === 'multilayar') refreshThumbs();
  }
  $$('.side-btn[data-page]').forEach((b) => b.addEventListener('click', () => goPage(b.dataset.page)));
  $('#btnGuideSide').addEventListener('click', () => openGuide('hotkey'));
  $$('[data-win]').forEach((b) => b.addEventListener('click', () => api.winControl(b.dataset.win)));

  // ---------- theme / language ----------
  const I18N_EN = {
    nav_home: 'Play Hub', nav_accounts: 'Accounts', nav_multi: 'Multi-Screen', nav_perf: 'Performance',
    nav_fav: 'Favorites', nav_settings: 'Settings', nav_spec: 'PC Specs', nav_guide: 'Guide',
    guide_tag: 'QUICK GUIDE · 3 STEPS · EGSYROB 3D', guide_title: 'Start Multi-Account in 3 Easy Steps',
  };
  const i18nOriginal = {};
  $$('[data-i18n]').forEach((el) => { i18nOriginal[el.dataset.i18n] = el.textContent; });
  function applyLang(lang) {
    $$('[data-i18n]').forEach((el) => {
      const k = el.dataset.i18n;
      el.textContent = lang === 'en' ? (I18N_EN[k] || i18nOriginal[k]) : (i18nOriginal[k] || el.textContent);
    });
    $('#langSelect').value = lang; $('#setLang').value = lang;
  }
  function applyTheme(t) {
    if (t === 'roblox3d') t = 'gelap'; // tema lama yang dibuang -> gelap
    document.documentElement.dataset.theme = t;
    $$('#themeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.themeVal === t));
    $('#setTheme').value = t;
  }
  $$('#themeSeg button').forEach((b) => b.addEventListener('click', async () => { applyTheme(b.dataset.themeVal); await api.setSettings({ theme: b.dataset.themeVal }); }));
  $('#setTheme').addEventListener('change', async (e) => { applyTheme(e.target.value); await api.setSettings({ theme: e.target.value }); });
  $('#langSelect').addEventListener('change', async (e) => { applyLang(e.target.value); await api.setSettings({ lang: e.target.value }); });
  $('#setLang').addEventListener('change', async (e) => { applyLang(e.target.value); await api.setSettings({ lang: e.target.value }); });

  // ---------- accounts ----------
  const ROLE_LABEL = { Main: 'Main', Alt: 'Alt', Farm: 'Farm' };
  function renderAccounts() {
    const grid = $('#accountGrid');
    const filter = ($('#accFilter').value || '').toLowerCase();
    const list = state.accounts.filter((a) => !filter || (a.label + ' ' + a.username + ' ' + a.displayName).toLowerCase().includes(filter));
    $('#accCountBadge').textContent = state.accounts.length + ' Akun';
    $('#badgeMulai').textContent = state.accounts.length;
    $('#badgeAkun').textContent = runningCount() + '/' + state.accounts.length;
    if (!state.accounts.length) {
      grid.innerHTML = `<div class="empty-box"><p><b>Belum ada akun.</b></p><p class="muted small">Klik <b>+ Tambah Profil</b>, tempel cookie <code>.ROBLOSECURITY</code> per akun.<br/>Cookie dienkripsi lokal (Windows DPAPI) di PC ini — tidak dikirim ke server mana pun.</p><button class="btn btn-green btn-sm" id="btnFirstAcc">+ Tambah Akun Pertama</button></div>`;
      const fb = $('#btnFirstAcc'); if (fb) fb.addEventListener('click', () => openAccountModal());
      renderSessions(); renderAfkTargets(); return;
    }
    grid.innerHTML = list.map((a) => {
      const s = state.sessions.get(a.id);
      const running = s && (s.status === 'running' || s.status === 'launching');
      const checked = state.checked.has(a.id);
      return `<div class="acc-card ${checked ? 'checked' : ''} ${running ? 'running' : ''}" data-acc="${esc(a.id)}">
        <div class="acc-top">
          <input type="checkbox" class="acc-check" data-check="${esc(a.id)}" ${checked ? 'checked' : ''} title="Centang untuk skuad / Mulai Main" />
          <span class="avatar" style="background:${avatarColor(a.id)}">${esc(initials(a))}</span>
          <div style="min-width:0">
            <div class="acc-name">${esc(a.label || a.displayName || 'Akun')}</div>
            <div class="acc-user">${a.username ? '@' + esc(a.username) : '<span class="muted">belum refresh profil</span>'}</div>
          </div>
          <span class="run-dot ${running ? 'live' : ''}" title="${running ? 'Berjalan' : 'Standby'}"></span>
          <span class="drag-handle" draggable="true" title="Geser untuk mengatur posisi akun">⠿</span>
        </div>
        <div class="acc-chips">
          <span class="role-chip">${esc(ROLE_LABEL[a.role] || a.role)}</span>
          <span class="robux-chip">R$ ${a.robux == null ? '—' : fmtNum(a.robux)}</span>
          ${a.hasCookie ? '' : '<span class="role-chip" style="color:var(--amber);border-color:rgba(251,191,36,.5)">tanpa cookie</span>'}
          ${running && s.gameName ? `<span class="role-chip" data-live-game="1" style="color:var(--cyan);border-color:rgba(34,211,238,.5)">${esc(s.gameName)}</span>` : ''}
        </div>
        <div class="acc-actions">
          <button class="btn btn-green btn-sm acc-main" data-act="main" data-id="${esc(a.id)}">▶ ${running ? 'Fokuskan' : 'Main'}</button>
          <button class="mini-btn" data-act="restart" data-id="${esc(a.id)}" title="Restart sesi">⟳</button>
          <button class="mini-btn" data-act="edit" data-id="${esc(a.id)}" title="Edit akun">✎</button>
          <button class="mini-btn danger" data-act="del" data-id="${esc(a.id)}" title="Hapus akun">🗑</button>
        </div>
      </div>`;
    }).join('') || '<p class="muted small" style="grid-column:1/-1">Tidak ada akun cocok dengan filter.</p>';
    $$('[data-check]', grid).forEach((cb) => cb.addEventListener('change', () => {
      cb.checked ? state.checked.add(cb.dataset.check) : state.checked.delete(cb.dataset.check);
      saveChecked();
      const card = cb.closest('.acc-card'); if (card) card.classList.toggle('checked', cb.checked);
      renderEngineTargetInfo();
    }));
    $$('[data-act]', grid).forEach((b) => b.addEventListener('click', () => accountAction(b.dataset.act, b.dataset.id)));
    // Drag reorder via grip handle (whole-card drag would fight buttons/inputs)
    let dragId = null;
    $$('.drag-handle', grid).forEach((h) => {
      h.addEventListener('dragstart', (ev) => {
        const card = h.closest('.acc-card');
        dragId = card && card.dataset.acc;
        if (card) card.classList.add('dragging');
        try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', dragId || ''); } catch (_) {}
      });
      h.addEventListener('dragend', () => {
        $$('.acc-card.dragging, .acc-card.drag-over', grid).forEach((c) => c.classList.remove('dragging', 'drag-over'));
        dragId = null;
      });
    });
    $$('.acc-card', grid).forEach((card) => {
      card.addEventListener('dragover', (ev) => {
        if (!dragId || card.dataset.acc === dragId) return;
        ev.preventDefault();
        $$('.acc-card.drag-over', grid).forEach((c) => { if (c !== card) c.classList.remove('drag-over'); });
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        const targetId = card.dataset.acc;
        card.classList.remove('drag-over');
        if (!dragId || dragId === targetId) return;
        const src = grid.querySelector('[data-acc="' + dragId + '"]');
        if (!src) return;
        const rect = card.getBoundingClientRect();
        if ((ev.clientX - rect.left) > rect.width / 2) card.after(src); else card.before(src);
        const order = $$('.acc-card', grid).map((c) => c.dataset.acc);
        try {
          state.accounts = await api.accountsReorder(order);
          renderAccounts();
          toast('Urutan akun disimpan', 'success');
        } catch (e) { toast(e.message, 'error'); renderAccounts(); }
      });
    });
  }
  async function accountAction(act, id) {
    const a = accById(id);
    if (act === 'main') {
      const s = state.sessions.get(id);
      if (s && (s.status === 'running' || s.status === 'launching')) {
        try { await api.windowsLayout('focus', { accountIds: [id] }); } catch (e) { toast(e.message, 'error'); }
        return;
      }
      if (!a.hasCookie) { toast('Akun ini belum punya cookie. Edit akun lalu tempel .ROBLOSECURITY.', 'warn'); openAccountModal(a); return; }
      state.checked.add(id); saveChecked();
      const t = collectTarget();
      if (t.url && !t.placeId && !t.linkCode && !t.accessCode && !t.jobId) { toast('Link tidak dikenali — perbaiki link-nya, atau kosongkan kolomnya untuk Beranda Roblox (Home).', 'warn'); $('#linkInput').focus(); return; }
      try { const r = await api.launchOne(id, t); toast('Meluncurkan ' + (a.label || a.username) + ' (PID ' + r.pid + ')', 'success'); armSewa(); setTimeout(() => { renderAccounts(); }, 600); }
      catch (e) { toast('Gagal meluncur: ' + e.message, 'error'); }
    } else if (act === 'restart') {
      const target = (state.sessions.get(id) || {}).target || collectTarget();
      try { await api.stopOne(id); await sleep(900); const r = await api.launchOne(id, target); toast('Restart sesi ' + (a.label || '') + ' (PID ' + r.pid + ')', 'success'); }
      catch (e) { toast('Gagal restart: ' + e.message, 'error'); }
    } else if (act === 'edit') {
      openAccountModal(a);
    } else if (act === 'del') {
      if (!confirm('Hapus akun "' + (a.label || a.username || '') + '" dari aplikasi ini?\nCookie lokalnya ikut terhapus. Sesi yang berjalan akan ditutup.')) return;
      try { await api.stopOne(id); } catch (_) {}
      state.checked.delete(id); saveChecked();
      state.accounts = await api.deleteAccount(id);
      renderAccounts(); renderSquads(); toast('Akun dihapus', 'success');
    }
  }
  $('#accFilter').addEventListener('input', renderAccounts);
  $('#btnCheckAll').addEventListener('click', () => { state.accounts.forEach((a) => state.checked.add(a.id)); saveChecked(); renderAccounts(); renderEngineTargetInfo(); });
  $('#btnCheckNone').addEventListener('click', () => { state.checked.clear(); saveChecked(); renderAccounts(); renderEngineTargetInfo(); });
  $('#btnRefreshAll').addEventListener('click', async () => {
    const targets = state.accounts.filter((a) => a.hasCookie);
    if (!targets.length) { toast('Tidak ada akun ber-cookie untuk disegarkan.', 'warn'); return; }
    toast('Menyegarkan ' + targets.length + ' profil…');
    for (const a of targets) {
      try { const upd = await api.refreshAccount(a.id); const i = state.accounts.findIndex((x) => x.id === a.id); if (i >= 0) state.accounts[i] = upd; }
      catch (e) { toast((a.label || a.username) + ': ' + e.message, 'error'); }
    }
    renderAccounts();
  });
  function renderEngineTargetInfo() {
    const n = targetIds().length;
    $('#engineTargetInfo').textContent = 'Target klon/ketuk: ' + (state.checked.size ? state.checked.size + ' akun tercentang' : n + ' sesi berjalan (semua)') + '. Tidak ada centang = semua sesi berjalan.';
  }

  // account modal
  function openAccountModal(acc) {
    state.editingAccountId = acc ? acc.id : null;
    $('#accModalTitle').textContent = acc ? 'Edit Akun — ' + (acc.label || acc.username || '') : 'Tambah Akun Roblox';
    $('#accLabel').value = acc ? (acc.label || '') : '';
    $('#accUsername').value = acc ? (acc.username || '') : '';
    $('#accRole').value = acc ? (acc.role || 'Alt') : 'Alt';
    $('#accCookie').value = '';
    $('#accCookie').placeholder = acc ? (acc.hasCookie ? 'Kosongkan = cookie lama tetap dipakai. Tempel untuk mengganti.' : 'Tempel kode .ROBLOSECURITY di sini') : 'Tempel kode .ROBLOSECURITY di sini';
    $('#accProxy').value = acc && acc.proxy ? acc.proxy : '';
    setSwitch('#swBulk', false);
    openModal('modalAccountWrap');
    setTimeout(() => $('#accLabel').focus(), 60);
  }
  bindSwitch('#swBulk', async () => {});
  $('#btnSaveAccount').addEventListener('click', async () => {
    const cookieRaw = $('#accCookie').value.trim();
    const bulk = getSwitch('#swBulk') && !state.editingAccountId;
    const btn = $('#btnSaveAccount'); btn.disabled = true;
    try {
      if (bulk) {
        const lines = cookieRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!lines.length) { toast('Mode massal: tempel 1 cookie per baris dulu.', 'warn'); return; }
        let ok = 0;
        for (let i = 0; i < lines.length; i++) {
          await api.saveAccount({ label: 'Akun ' + (i + 1) + ' — ' + $('#accRole').value, username: '', role: $('#accRole').value, cookie: lines[i], proxy: $('#accProxy').value.trim() });
          ok++;
        }
        toast(ok + ' akun berhasil diimpor', 'success');
      } else {
        const saved = await api.saveAccount({
          id: state.editingAccountId || undefined,
          label: $('#accLabel').value.trim(), username: $('#accUsername').value.trim().replace(/^@/, ''),
          role: $('#accRole').value, cookie: cookieRaw || undefined, proxy: $('#accProxy').value.trim(),
        });
        closeModal('modalAccountWrap');
        if (cookieRaw && !saved.username) {
          try { const upd = await api.refreshAccount(saved.id); toast('Profil terhubung: ' + upd.displayName + ' (@' + upd.username + ')', 'success'); }
          catch (e) { toast('Akun tersimpan, tapi profil gagal ditarik: ' + e.message, 'warn'); }
        } else toast('Akun tersimpan', 'success');
      }
      const data = await api.storeGet();
      state.accounts = data.accounts; state.squads = data.squads;
      closeModal('modalAccountWrap');
      renderAccounts(); renderSquads();
    } catch (e) { toast('Gagal menyimpan: ' + e.message, 'error'); }
    finally { btn.disabled = false; }
  });
  const btnFirstStatic = document.getElementById('btnFirstAccStatic');
  if (btnFirstStatic) btnFirstStatic.addEventListener('click', () => openAccountModal());
  ['btnAddAccountTop', 'btnAddAccount', 'btnAddAccount2'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => openAccountModal());
  });

  // ---------- squads ----------
  function renderSquads() {
    $('#squadCount').textContent = state.squads.length + ' Skuad';
    const list = $('#squadList');
    if (!state.squads.length) {
      list.innerHTML = '<p class="muted small">Belum ada Tim Akun. Klik + Buat Skuad supaya besok bisa buka banyak akun sekaligus dalam 1 klik.</p>';
      return;
    }
    list.innerHTML = state.squads.map((s) => {
      const names = (s.accountIds || []).map((id) => { const a = accById(id); return a ? (a.label || a.username || '?') : '—'; }).join(', ');
      return `<div class="squad-item"><span>👥</span><div style="flex:1;min-width:0"><b>${esc(s.name)}</b><div class="muted small">${esc(names || 'kosong')}</div><div class="muted small">🎯 ${esc(squadDestLabel(s))}</div></div>
        <button class="btn btn-green btn-xs" data-squad-launch="${esc(s.id)}">▶ Jalankan</button>
        <button class="mini-btn" data-squad-edit="${esc(s.id)}" title="Edit nama & link tujuan skuad">✎</button>
        <button class="mini-btn danger" data-squad-del="${esc(s.id)}" title="Hapus skuad">🗑</button></div>`;
    }).join('');
    $$('[data-squad-edit]', list).forEach((b) => b.addEventListener('click', () => openSquadModal(state.squads.find((x) => x.id === b.dataset.squadEdit))));
    $$('[data-squad-launch]', list).forEach((b) => b.addEventListener('click', () => launchSquad(b.dataset.squadLaunch)));
    $$('[data-squad-del]', list).forEach((b) => b.addEventListener('click', async () => {
      state.squads = state.squads.filter((s) => s.id !== b.dataset.squadDel);
      await api.saveSquads(state.squads); renderSquads(); toast('Skuad dihapus', 'success');
    }));
  }
  async function launchManyNow(ids, target) {
    return api.launchMany(ids.map((id) => ({ id, target })));
  }
  function squadDestLabel(s) {
    const t = s && s.target;
    if (!t || (!t.url && !t.placeId && !t.linkCode && !t.jobId)) return 'Beranda Roblox (Home)';
    if (t.gameName) return t.gameName + ((t.linkCode || t.shareCode) ? ' · private server' : t.jobId ? ' · server' : '');
    if (t.placeId) return 'Place ' + t.placeId + ((t.linkCode || t.shareCode) ? ' · private server' : '');
    return 'Private Server';
  }
  async function launchSquad(squadId) {
    const s = state.squads.find((x) => x.id === squadId);
    if (!s || !(s.accountIds || []).length) { toast('Skuad kosong.', 'warn'); return; }
    if (!state.armed) { toast('Aktifkan Multi-Sesi dulu (banner di atas) sebelum meluncurkan banyak akun.', 'warn'); $('#btnArmMulti').focus(); return; }
    const target = (s.target && (s.target.url || s.target.placeId || s.target.linkCode || s.target.jobId)) ? Object.assign({}, s.target) : collectTarget();
    const results = await launchManyNow(s.accountIds, target);
    const ok = results.filter((r) => r.ok).length;
    const skipped = results.filter((r) => !r.ok && /dilewati/i.test(r.error || '')).length;
    toast(ok + '/' + results.length + ' akun skuad diluncurkan' + (skipped ? ' · ' + skipped + ' dilewati (sudah jalan)' : ''), ok ? 'success' : skipped ? 'info' : 'error');
    armSewa();
  }
  let editingSquadId = null;
  function openSquadModal(squad) {
    editingSquadId = squad ? squad.id : null;
    $('#squadModalTitle').textContent = squad ? 'Edit Skuad Akun' : 'Buat Skuad Akun';
    $('#squadName').value = squad ? (squad.name || '') : '';
    const linkEl = $('#squadLink');
    linkEl.value = squad ? ((squad.target && squad.target.url) || '') : ($('#linkInput').value || '');
    const members = squad ? (squad.accountIds || []) : Array.from(state.checked);
    $('#squadPreview').textContent = members.length + ' akun' + (squad ? ' (anggota tidak berubah di mode edit)' : ' terpilih') + ': ' + members.map((id) => { const a = accById(id); return a ? (a.label || a.username) : ''; }).join(', ');
    $('#btnSaveSquad').textContent = squad ? 'Simpan Perubahan' : 'Simpan Skuad';
    openModal('modalSquadWrap');
    setTimeout(() => $('#squadName').focus(), 60);
  }
  async function resolveSquadTarget(rawUrl) {
    const url = (rawUrl || '').trim();
    if (!url) return null;
    const f = await resolveLinkFields(url);
    return Object.assign({ url }, f);
  }
  $('#btnSaveSelection').addEventListener('click', async () => {
    if (!state.checked.size) { toast('Centang akun dulu di Daftar Akun.', 'warn'); return; }
    const name = 'Pilihan Saya — ' + new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    let target = null;
    const rawUrl = $('#linkInput').value.trim();
    if (rawUrl) {
      try { target = await resolveSquadTarget(rawUrl); }
      catch (e) { toast('Link tujuan tidak valid (' + e.message + ') — skuad disimpan tanpa tujuan (Beranda).', 'warn'); }
    }
    state.squads.push({ id: 'sq' + Date.now().toString(36), name, accountIds: Array.from(state.checked), target });
    await api.saveSquads(state.squads); renderSquads();
    toast('Pilihan disimpan sebagai skuad' + (target ? ' dengan tujuan ' + (target.gameName || target.placeId || 'server') : ''), 'success');
  });
  $('#btnBuatSquad').addEventListener('click', () => {
    if (!state.checked.size) { toast('Centang minimal 1 akun dulu.', 'warn'); return; }
    openSquadModal(null);
  });
  $('#btnSaveSquad').addEventListener('click', async () => {
    const btn = $('#btnSaveSquad');
    const name = $('#squadName').value.trim() || ('Skuad ' + (state.squads.length + 1));
    const rawUrl = $('#squadLink').value.trim();
    btn.disabled = true; btn.textContent = 'Meresolve…';
    try {
      let target = null;
      if (rawUrl) target = await resolveSquadTarget(rawUrl);
      if (editingSquadId) {
        const sq = state.squads.find((x) => x.id === editingSquadId);
        if (!sq) throw new Error('Skuad tidak ditemukan (mungkin sudah dihapus).');
        sq.name = name; sq.target = target;
        await api.saveSquads(state.squads); renderSquads(); closeModal('modalSquadWrap');
        toast('Skuad "' + name + '" diperbarui' + (target ? ' → ' + (target.gameName || target.placeId || 'server') : ' → Beranda'), 'success');
      } else {
        state.squads.push({ id: 'sq' + Date.now().toString(36), name, accountIds: Array.from(state.checked), target });
        await api.saveSquads(state.squads); renderSquads(); closeModal('modalSquadWrap');
        toast('Skuad "' + name + '" dibuat' + (target ? ' → ' + (target.gameName || target.placeId || 'server') : ''), 'success');
      }
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = editingSquadId ? 'Simpan Perubahan' : 'Simpan Skuad'; }
  });

  // ---------- target / link ----------
  $('#linkInput').addEventListener('input', () => {
    try { localStorage.setItem('bc-link', $('#linkInput').value); } catch (_) {}
    if (!$('#linkInput').value.trim()) {
      $('#linkInfo').innerHTML = 'Belum ada link — akun akan dibuka ke <b>Beranda Roblox (Home)</b> sebagai tujuan default.';
    }
  });
  try {
    const savedLink = localStorage.getItem('bc-link');
    if (savedLink && !$('#linkInput').value) $('#linkInput').value = savedLink;
  } catch (_) {}
  $('#btnStartMain').addEventListener('click', launchCheckedToTarget);
  async function launchCheckedToTarget() {
    const t = collectTarget();
    if (!state.checked.size) {
      if (!state.accounts.length) { toast('Tambah akun dulu (Tahap 1) — klik + Tambah Profil.', 'warn'); return; }
      state.accounts.forEach((a) => state.checked.add(a.id)); saveChecked(); renderAccounts();
      toast('Tidak ada centang — semua ' + state.accounts.length + ' akun dipilih.', 'info');
    }
    const ids = Array.from(state.checked).filter((id) => { const a = accById(id); return a && a.hasCookie; });
    if (!ids.length) { toast('Akun tercentang belum punya cookie. Edit akun → tempel .ROBLOSECURITY.', 'warn'); return; }
    if (!state.armed && ids.length > 1) { toast('Aktifkan Multi-Sesi dulu (banner di atas) sebelum meluncurkan banyak akun.', 'warn'); $('#btnArmMulti').focus(); return; }
    if (t.url && !t.placeId && !t.linkCode && !t.accessCode && !t.jobId) { toast('Link tidak dikenali — perbaiki link-nya, atau kosongkan kolomnya untuk Beranda Roblox (Home) sebagai tujuan default.', 'warn'); $('#linkInput').focus(); return; }
    toast('Meluncurkan ' + ids.length + ' akun' + (t.placeId ? ' ke ' + (t.gameName || 'place ' + t.placeId) : ' ke Lobby') + '…');
    const results = await launchManyNow(ids, t);
    const ok = results.filter((r) => r.ok).length;
    const skipped = results.filter((r) => !r.ok && /dilewati/i.test(r.error || '')).length;
    toast(ok + '/' + results.length + ' akun diluncurkan' + (skipped ? ' · ' + skipped + ' dilewati (sudah jalan)' : ''), ok ? 'success' : skipped ? 'info' : 'error');
    if (ok) armSewa();
    renderAccounts();
  }
  $('#btnCekLink').addEventListener('click', async () => {
    const p = parseLink($('#linkInput').value);
    if (!p.placeId && p.shareCode) {
      $('#linkInfo').textContent = 'Me-resolve link share…';
      try {
        const accId = (Array.from(state.checked).find((id) => { const a = accById(id); return a && a.hasCookie; })) || (state.accounts.find((a) => a.hasCookie) || {}).id;
        const r = await api.gameResolveShare(p.shareCode, p.linkType || 'Server', accId);
        if (!r.placeId) throw new Error('Link share tidak mengarah ke game/server yang valid (mungkin sudah expired).');
        state.resolvedShare = { code: p.shareCode, placeId: r.placeId, linkCode: r.linkCode || '', jobId: r.jobId || '', gameName: r.gameName || '' };
        state.targetInfo = { placeId: r.placeId, name: r.gameName || '' };
        $('#linkInfo').innerHTML = `✓ <b>${esc(r.gameName || ('Place ' + r.placeId))}</b> · placeId <b>${esc(r.placeId)}</b>${r.jobId ? ` · server <code>${esc(String(r.jobId).slice(0, 8))}…</code>` : ' · private server'}${r.status ? ` · status ${esc(r.status)}` : ''} — siap Mulai Main`;
        toast('Link share ter-resolve: ' + (r.gameName || r.placeId), 'success');
        api.linksAdd({ url: $('#linkInput').value.trim(), name: r.gameName || '', placeId: r.placeId, jobId: r.jobId || p.jobId || '', linkCode: r.linkCode || p.linkCode || '', accessCode: p.accessCode || '', shareCode: p.shareCode || '', linkType: p.linkType || 'Server' }).then((list) => { state.linkHistory = list; renderLinkHistory(); }).catch(() => {});
      } catch (e) {
        $('#linkInfo').textContent = 'Resolve link share gagal: ' + e.message;
        toast('Gagal resolve link share: ' + e.message, 'error');
      }
      return;
    }
    if (!p.placeId) { toast('Link tidak dikenali — tempel URL game Roblox (…/games/<id>/…), link share (…/share?code=…&type=Server), atau angka placeId.', 'error'); return; }
    $('#linkInfo').textContent = 'Mengecek place ' + p.placeId + '…';
    try {
      const g = await api.gameLookup(p.placeId);
      state.targetInfo = g;
      if (g) {
        $('#linkInfo').innerHTML = `✓ <b>${esc(g.name)}</b> · placeId <b>${p.placeId}</b>` + (p.jobId ? ` · job <code>${esc(p.jobId.slice(0, 12))}…</code>` : '') + (p.linkCode ? ` · <span style="color:var(--amber)">private/link code terdeteksi</span>` : '') + (p.accessCode ? ` · accessCode terdeteksi` : '');
        toast('Game ditemukan: ' + g.name, 'success');
        api.linksAdd({ url: $('#linkInput').value.trim(), name: g.name, placeId: p.placeId, jobId: p.jobId || '', linkCode: p.linkCode || '', accessCode: p.accessCode || '', shareCode: p.shareCode || '', linkType: p.linkType || '' }).then((list) => { state.linkHistory = list; renderLinkHistory(); }).catch(() => {});
      } else $('#linkInfo').textContent = 'Place ' + p.placeId + ' tidak merespons lookup (mungkin private). Tetap bisa diluncurkan.';
    } catch (e) { $('#linkInfo').textContent = 'Lookup gagal: ' + e.message; }
  });
  $('#linkInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btnCekLink').click(); });
  $('#btnStarFav').addEventListener('click', async () => {
    const p = parseLink($('#linkInput').value);
    if (!p.placeId && !p.shareCode && !p.linkCode) { toast('Isi link game dulu, baru klik ☆.', 'warn'); return; }
    const g = state.targetInfo && state.targetInfo.placeId === p.placeId ? state.targetInfo.name : ('Place ' + p.placeId);
    state.favorites.push({ id: 'fav' + Date.now().toString(36), name: g, url: $('#linkInput').value.trim(), placeId: p.placeId, jobId: p.jobId, linkCode: p.linkCode, accessCode: p.accessCode });
    await api.saveFavorites(state.favorites); renderFavorites(); toast('Favorit ditambahkan: ' + g, 'success');
  });
  $('#topSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value.trim();
    if (!v) return;
    if (/^https?:\/\//i.test(v) || parseLink(v).placeId) {
      $('#linkInput').value = v;
      goPage('mulai');
      toast('Link dimuat ke Play Hub — klik Cek / Mulai Main.', 'success');
    } else {
      $('#accFilter').value = v;
      goPage('mulai'); renderAccounts();
    }
  });

  // proxy toggle (demo state)
  let proxyOn = false;
  $('#proxyToggle').addEventListener('click', () => {
    proxyOn = !proxyOn;
    const b = $('#proxyToggle');
    b.classList.toggle('on', proxyOn);
    b.innerHTML = `<span class="dot"></span>Multi-Proxy: <b>${proxyOn ? 'ON' : 'OFF'}</b>`;
    toast(proxyOn ? 'Multi-Proxy ON (demo clone — isi proxy per akun di Edit Akun)' : 'Multi-Proxy OFF', proxyOn ? 'warn' : 'info');
  });

  // ---------- daftar link / riwayat tujuan ----------
  function relTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60000) return 'baru saja';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' mnt lalu';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' jam lalu';
    if (diff < 604800000) return Math.floor(diff / 86400000) + ' hari lalu';
    return new Date(ts).toLocaleDateString('id-ID');
  }
  function lhKindLabel(e) {
    if (e.kind === 'share') return 'link share';
    if (e.kind === 'private' || e.linkCode || e.accessCode) return 'private server';
    if (e.kind === 'job' || e.jobId) return 'server';
    return 'game';
  }
  function lhName(e) {
    if (e.label) return e.label;
    if (e.name) return e.name;
    if (e.placeId) return 'Place ' + e.placeId;
    if (e.kind === 'share' || e.shareCode) return 'Private Server (share link)';
    if (e.linkCode) return 'Private Server';
    return 'Tujuan';
  }
  let editingLinkId = null;
  function openLinkModal(entry) {
    editingLinkId = entry ? entry.id : null;
    $('#linkModalTitle').textContent = entry ? 'Edit Link Tujuan' : 'Tambah Link Tujuan';
    $('#lnkLabel').value = entry ? (entry.label || '') : '';
    $('#lnkUrl').value = entry ? (entry.url || '') : '';
    $('#btnSaveLink').textContent = entry ? 'Simpan Perubahan' : 'Simpan Link';
    openModal('modalLinkWrap');
    setTimeout(() => $('#lnkUrl').focus(), 60);
  }
  async function resolveLinkFields(rawUrl) {
    const p = parseLink(rawUrl);
    if (p.shareCode && !p.placeId) {
      const accId = (Array.from(state.checked).find((id) => { const a = accById(id); return a && a.hasCookie; })) || (state.accounts.find((a) => a.hasCookie) || {}).id;
      const r = await api.gameResolveShare(p.shareCode, p.linkType || 'Server', accId);
      if (!r.placeId) throw new Error('Link share tidak bisa di-resolve ke placeId (mungkin sudah expired).');
      return { placeId: r.placeId, jobId: r.jobId || p.jobId || '', linkCode: r.linkCode || p.linkCode || '', accessCode: p.accessCode || '', shareCode: p.shareCode, linkType: p.linkType || 'Server', name: r.gameName || '' };
    }
    if (!p.placeId && !p.jobId && !p.linkCode && !p.accessCode) throw new Error('Link tidak dikenali — tempel URL game Roblox, link private server, atau link share.');
    let name = '';
    if (p.placeId) { const g = await api.gameLookup(p.placeId).catch(() => null); if (g) name = g.name; }
    return { placeId: p.placeId || '', jobId: p.jobId || '', linkCode: p.linkCode || '', accessCode: p.accessCode || '', shareCode: p.shareCode || '', linkType: p.linkType || '', name };
  }
  $('#btnSaveLink').addEventListener('click', async () => {
    const url = $('#lnkUrl').value.trim();
    const label = $('#lnkLabel').value.trim();
    if (!url) { toast('Tempel link-nya dulu.', 'warn'); $('#lnkUrl').focus(); return; }
    const btn = $('#btnSaveLink');
    btn.disabled = true; btn.textContent = 'Meresolve…';
    try {
      const f = await resolveLinkFields(url);
      let list;
      if (editingLinkId) {
        list = await api.linksUpdate(editingLinkId, Object.assign({ label, url }, f));
        toast('Link diperbarui: ' + (label || f.name || 'tujuan'), 'success');
      } else {
        list = await api.linksAdd(Object.assign({ label, url }, f));
        toast('Link ditambahkan: ' + (label || f.name || 'tujuan'), 'success');
      }
      state.linkHistory = list;
      renderLinkHistory();
      closeModal('modalLinkWrap');
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = editingLinkId ? 'Simpan Perubahan' : 'Simpan Link'; }
  });
  function renderLinkHistory() {
    const box = $('#linkHistoryList'); if (!box) return;
    const list = state.linkHistory || [];
    $('#linkHistoryCount').textContent = list.length;
    const clearBtn = $('#btnClearLinks'); if (clearBtn) clearBtn.hidden = !list.length;
    if (!list.length) { box.innerHTML = '<p class="muted small" style="margin:0">Belum ada link tersimpan. Klik <b>+ Tambah Link</b> buat nambah manual, atau tempel link di atas lalu Cek / Mulai Main — otomatis kesimpen di sini.</p>'; return; }
    box.innerHTML = list.map((e) => {
      const isFav = state.favorites.some((f) => f.url && e.url && f.url === e.url);
      const sub = [e.label && e.name && e.name !== e.label ? e.name : '', e.placeId ? ('place ' + e.placeId) : '', e.jobId ? ('job ' + String(e.jobId).slice(0, 8) + '…') : '', lhKindLabel(e), e.useCount ? ('dipakai ' + e.useCount + '×') : '', relTime(e.lastUsedAt)].filter(Boolean).join(' · ');
      return `<div class="lh-item" data-lh="${esc(e.id)}" title="${esc(e.url || '')}">
        <span class="lh-avatar" style="background:${avatarColor(e.id)}">${esc(initials({ label: lhName(e) }))}</span>
        <span class="lh-main"><span class="lh-name">${esc(lhName(e))}</span><span class="lh-sub" style="display:block">${esc(sub)}</span></span>
        <button class="btn btn-green btn-xs" data-lh-use="${esc(e.id)}">Pakai</button>
        <button class="mini-btn" data-lh-edit="${esc(e.id)}" title="Edit link">✎</button>
        <button class="mini-btn" data-lh-star="${esc(e.id)}" title="${isFav ? 'Sudah di Favorit — klik buat hapus' : 'Simpan ke Favorit'}">${isFav ? '★' : '☆'}</button>
        <button class="mini-btn danger" data-lh-del="${esc(e.id)}" title="Hapus dari riwayat">🗑</button>
      </div>`;
    }).join('');
  }
  function applyLinkEntry(e) {
    if (!e) return;
    $('#linkInput').value = e.url || '';
    try { localStorage.setItem('bc-link', e.url || ''); } catch (_) {}
    if (e.shareCode) state.resolvedShare = { code: e.shareCode, placeId: e.placeId || '', linkCode: e.linkCode || '', jobId: e.jobId || '', gameName: e.name || '' };
    else state.resolvedShare = null;
    if (e.placeId) state.targetInfo = { placeId: e.placeId, name: e.name || '' };
    goPage('mulai');
    $('#btnCekLink').click();
  }
  $('#linkHistoryList').addEventListener('click', async (ev) => {
    const item = ev.target.closest('[data-lh]'); if (!item) return;
    const entry = (state.linkHistory || []).find((x) => x.id === item.dataset.lh); if (!entry) return;
    if (ev.target.closest('[data-lh-del]')) {
      state.linkHistory = await api.linksRemove(entry.id); renderLinkHistory(); toast('Link dihapus dari riwayat', 'success'); return;
    }
    if (ev.target.closest('[data-lh-edit]')) { openLinkModal(entry); return; }
    if (ev.target.closest('[data-lh-star]')) {
      const isFav = state.favorites.some((f) => f.url && entry.url && f.url === entry.url);
      if (isFav) state.favorites = state.favorites.filter((f) => f.url !== entry.url);
      else state.favorites.unshift({ id: 'fav' + Date.now().toString(36), name: lhName(entry), url: entry.url || '', placeId: entry.placeId || '', jobId: entry.jobId || '', linkCode: entry.linkCode || '', accessCode: entry.accessCode || '' });
      await api.saveFavorites(state.favorites); renderFavorites(); renderLinkHistory();
      toast(isFav ? 'Dihapus dari Favorit' : 'Disimpan ke Favorit: ' + lhName(entry), 'success');
      return;
    }
    applyLinkEntry(entry);
  });
  $('#btnAddLink').addEventListener('click', () => openLinkModal());
  $('#btnClearLinks').addEventListener('click', async () => {
    if (!confirm('Hapus semua riwayat link? Favorit tidak ikut terhapus.')) return;
    state.linkHistory = await api.linksClear(); renderLinkHistory(); toast('Riwayat link dikosongkan', 'success');
  });

  // ---------- arm / sewa ----------
  function armSewa() { if (!state.sewaStart) state.sewaStart = Date.now(); }
  $('#btnArmMulti').addEventListener('click', () => {
    state.armed = !state.armed;
    $('#btnArmMulti').textContent = state.armed ? 'Nonaktifkan' : 'Aktifkan';
    $('#btnArmMulti').className = 'btn btn-sm ' + (state.armed ? 'btn-dark' : 'btn-green');
    $('#bannerDot').classList.toggle('armed', state.armed);
    $('#chipMultiState').textContent = state.armed ? 'AKTIF' : 'MATI';
    $('#bannerText').innerHTML = state.armed
      ? '<b>Mode Multi-Sesi Aktif</b> · Boleh membuka banyak akun sekaligus'
      : '<b>Buka Banyak Akun Belum Aktif</b> · Klik Aktifkan sebelum membuka beberapa akun';
    if (state.armed) { armSewa(); toast('Mode Multi-Sesi AKTIF', 'success'); }
    else toast('Mode Multi-Sesi dimatikan (sesi berjalan tidak ditutup)', 'info');
  });
  setInterval(() => {
    $('#chipSewa').textContent = '● SEWA ' + fmtDur(state.sewaStart ? Date.now() - state.sewaStart : 0);
  }, 1000);

  // ---------- client ----------
  async function refreshClientInfo() {
    try {
      const r = await api.clientResolve();
      const name = r.resolved ? r.resolved.split('\\').pop() : '';
      $('#clientInfo').textContent = r.resolved ? (name + (r.custom ? ' · custom' : ' · Otomatis (Default Windows)')) : 'belum terdeteksi';
      $('#setClientPath').value = r.custom || r.resolved || '';
      $('#setClientPath').placeholder = r.resolved || 'Otomatis (terdeteksi dari %LOCALAPPDATA%\\Roblox\\Versions)';
      return r;
    } catch (_) { return null; }
  }
  async function pickClient() {
    const r = await api.clientPick();
    if (r && !r.canceled) { $('#setClientPath').value = r.path; await refreshClientInfo(); }
  }
  $('#btnPickClientPlayhub').addEventListener('click', pickClient);
  $('#btnPickClient2').addEventListener('click', pickClient);
  $('#btnAutoClient').addEventListener('click', async () => { await api.setSettings({ clientPath: '' }); await refreshClientInfo(); toast('Client: mode Otomatis', 'info'); });

  // ---------- sessions (Akun page) ----------
  function renderSessions() {
    const list = $('#sessionList');
    const q = ($('#sessionSearch').value || '').toLowerCase();
    const dest = $('#sessionDest').value;
    $('#sessionAutoDest').textContent = dest === 'link' ? 'Otomatis: Link Play Hub saat ini' : 'Otomatis: Lobi Roblox / link terakhir';
    const rows = state.accounts.filter((a) => {
      const s = state.sessions.get(a.id);
      const running = s && (s.status === 'running' || s.status === 'launching');
      if (state.sessionFilter === 'running' && !running) return false;
      if (state.sessionFilter === 'standby' && running) return false;
      if (q && !(a.label + ' ' + a.username + ' ' + ((s && s.gameName) || '')).toLowerCase().includes(q)) return false;
      return true;
    });
    if (!state.accounts.length) { list.innerHTML = '<p class="muted small">Belum ada akun. Tambah profil dulu di Play Hub.</p>'; return; }
    list.innerHTML = rows.map((a) => {
      const s = state.sessions.get(a.id);
      const running = s && (s.status === 'running' || s.status === 'launching');
      const thumb = state.thumbs[a.id];
      const game = (s && s.gameName) || '';
      const dur = s && s.startedAt ? fmtDur(Date.now() - s.startedAt) : '';
      return `<div class="session-row">
        <div class="preview-box" data-preview="${esc(a.id)}">${thumb ? `<img src="${thumb}" alt="Layar ${esc(a.label || a.username)}" />` : (running ? 'memuat layar…' : '<span>▣<br/>Standby</span>')}</div>
        <div class="sess-who">
          <span class="avatar" style="background:${avatarColor(a.id)}">${esc(initials(a))}</span>
          <div><div class="acc-name">${esc(a.label || a.displayName || 'Akun')}</div><div class="acc-user">${a.username ? '@' + esc(a.username) : ''}</div></div>
        </div>
        <div class="sess-col"><small>BERJALAN DI MANA</small><span class="v">${running ? esc(game || 'Jendela Roblox terbuka') : s && s.status === 'dc' ? 'Terputus (DC)' : 'Belum diluncurkan'}</span>
          <div class="sub">${running ? '<span class="mini-tag tag-live">● Live</span>' : '<span class="mini-tag">Standby</span>'}<span class="mini-tag">${esc(ROLE_LABEL[a.role] || a.role)}</span>${s && s.pid ? `<span class="mini-tag mono">PID ${s.pid}</span>` : ''}</div></div>
        <div class="sess-col"><small>MENJALANKAN APA</small><span class="v" style="font-size:.85rem">${running ? esc(game || ('Place ' + (s.placeId || '—'))) : 'Standby — siap dijalankan'}</span>
          <div class="sub">${s && s.placeId ? `<span class="mini-tag mono">place ${esc(s.placeId)}</span>` : ''}${s && s.jobId ? `<span class="mini-tag mono">job ${esc(String(s.jobId).slice(0, 8))}…</span>` : ''}</div></div>
        <div class="sess-col"><small>SESI &amp; DC</small><span class="v" style="font-size:.85rem">${s && s.startedAt ? dur : 'Belum ada sesi'}</span>
          <div class="sub"><span class="mini-tag tag-dc">DC: ${s ? (s.dcCount || 0) : 0}×</span>${s && s.ramMb ? `<span class="mini-tag mono">${fmtNum(s.ramMb)} MB</span>` : ''}</div></div>
        <button class="btn btn-green btn-sm" data-sess-main="${esc(a.id)}">▶ ${running ? 'Fokuskan' : 'Main'}</button>
      </div>`;
    }).join('') || '<p class="muted small">Tidak ada akun cocok filter.</p>';
    $$('[data-sess-main]', list).forEach((b) => b.addEventListener('click', () => accountAction('main', b.dataset.sessMain)));
    $$('[data-preview]', list).forEach((el) => el.addEventListener('click', () => {
      const id = el.dataset.preview;
      if (state.thumbs[id]) focusAccount(id);
    }));
  }
  function focusAccount(id) { api.windowsLayout('focus', { accountIds: [id] }).catch((e) => toast(e.message, 'error')); }
  $('#sessionSearch').addEventListener('input', renderSessions);
  $('#sessionDest').addEventListener('change', renderSessions);
  $$('#sessionTabs button').forEach((b) => b.addEventListener('click', () => {
    state.sessionFilter = b.dataset.sf;
    $$('#sessionTabs button').forEach((x) => x.classList.toggle('on', x === b));
    renderSessions();
  }));
  $('#btnResetDc').addEventListener('click', async () => {
    try {
      await api.sessionsResetDc();
      toast('Statistik DC direset untuk semua sesi aktif', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  // ---------- gallery / canvas ----------
  $$('#gallerySeg button').forEach((b) => b.addEventListener('click', () => {
    state.galleryCols = Number(b.dataset.cols);
    $$('#gallerySeg button').forEach((x) => x.classList.toggle('on', x === b));
    $('#galleryGrid').dataset.cols = state.galleryCols;
  }));
  function renderGallery() {
    const g = $('#galleryGrid');
    const running = state.accounts.filter((a) => { const s = state.sessions.get(a.id); return s && (s.status === 'running' || s.status === 'launching'); });
    $('#galleryBadge').textContent = running.length + ' Layar Live';
    if (!running.length) { g.innerHTML = '<p class="muted small">Belum ada layar live. Jalankan akun dari Play Hub (tombol Main).</p>'; }
    else g.innerHTML = running.map((a) => {
      const s = state.sessions.get(a.id);
      return `<figure class="thumb-card" data-thumb-acc="${esc(a.id)}" style="margin:0">${state.thumbs[a.id] ? `<img src="${state.thumbs[a.id]}" alt="Layar ${esc(a.label || a.username)}" />` : '<div class="preview-box" style="border:none;border-radius:0;height:140px">memuat layar…</div>'}<figcaption><span>${esc(a.label || a.username || '')}</span><span class="mono">${s.ramMb ? fmtNum(s.ramMb) + ' MB' : ''} · ${s.startedAt ? fmtDur(Date.now() - s.startedAt) : ''}</span></figcaption></figure>`;
    }).join('');
    $$('[data-thumb-acc]', g).forEach((el) => el.addEventListener('click', () => focusAccount(el.dataset.thumbAcc)));
    renderCanvas();
  }
  function renderCanvas() {
    const c = $('#canvasGrid');
    const cols = state.canvasSlots <= 12 ? 3 : state.canvasSlots <= 20 ? 4 : state.canvasSlots <= 36 ? 5 : 6;
    c.style.gridTemplateColumns = `repeat(${cols},1fr)`;
    const running = state.accounts.filter((a) => { const s = state.sessions.get(a.id); return s && (s.status === 'running' || s.status === 'launching'); });
    let html = running.map((a) => {
      const s = state.sessions.get(a.id);
      return `<figure class="thumb-card" data-canvas-acc="${esc(a.id)}" style="margin:0">${state.thumbs[a.id] ? `<img src="${state.thumbs[a.id]}" alt="" />` : '<div class="preview-box" style="border:none;border-radius:0;height:110px">…</div>'}<figcaption><span>${esc(a.label || a.username || '')}</span><span class="mono">${fmtDur(s.startedAt ? Date.now() - s.startedAt : 0)}</span></figcaption></figure>`;
    }).join('');
    const empties = Math.max(0, state.canvasSlots - running.length);
    for (let i = 0; i < empties; i++) html += `<div class="preview-box" style="height:118px">Slot kosong</div>`;
    c.innerHTML = html || '<p class="muted small canvas-empty">Kanvas kosong — jalankan akun dulu.</p>';
    $$('[data-canvas-acc]', c).forEach((el) => el.addEventListener('click', () => focusAccount(el.dataset.canvasAcc)));
  }
  $$('#canvasSlots button').forEach((b) => b.addEventListener('click', () => {
    state.canvasSlots = Number(b.dataset.slots);
    $$('#canvasSlots button').forEach((x) => x.classList.toggle('on', x === b));
    renderCanvas();
  }));
  async function refreshThumbs() {
    try {
      const thumbs = await api.thumbsGet();
      let changed = false;
      for (const t of thumbs || []) { if (state.thumbs[t.accountId] !== t.dataUrl) { state.thumbs[t.accountId] = t.dataUrl; changed = true; } }
      if (changed && (state.page === 'akun' || state.page === 'multilayar')) { renderSessions(); renderGallery(); }
    } catch (_) {}
  }
  setInterval(() => { if (state.page === 'akun' || state.page === 'multilayar') refreshThumbs(); }, 3500);
  // Kanvas Penuh: large in-app DWM preview of one running session (game keeps running in its real window)
  let cfTimer = null, cfAccountId = null;
  async function openCanvasFull(accountId) {
    const s = accountId ? state.sessions.get(accountId) : Array.from(state.sessions.values()).find((x) => x.status === 'running' || x.status === 'launching');
    if (!s) { toast('Belum ada sesi berjalan untuk Kanvas Penuh. Jalankan akun dulu dari Play Hub.', 'warn'); return; }
    cfAccountId = s.accountId;
    const acc = accById(s.accountId);
    $('#cfTitle').textContent = 'Kanvas Penuh — ' + (acc ? (acc.label || acc.username || '') : '');
    $('#cfSub').textContent = s.gameName ? ('· ' + s.gameName) : '';
    $('#cfImg').removeAttribute('src');
    $('#canvasFullOverlay').hidden = false;
    const tick = async () => {
      if (!cfAccountId) return;
      try {
        const thumbs = await api.thumbsGet({ width: 1280, height: 800 });
        const t = (thumbs || []).find((x) => x.accountId === cfAccountId);
        if (t && t.dataUrl) $('#cfImg').src = t.dataUrl;
      } catch (_) {}
    };
    tick();
    if (cfTimer) clearInterval(cfTimer);
    cfTimer = setInterval(tick, 2000);
  }
  function closeCanvasFull() {
    $('#canvasFullOverlay').hidden = true;
    if (cfTimer) { clearInterval(cfTimer); cfTimer = null; }
    cfAccountId = null;
  }
  $('#cfClose').addEventListener('click', closeCanvasFull);
  $('#cfFocus').addEventListener('click', () => { if (cfAccountId) focusAccount(cfAccountId); });
  $('#cfImg').addEventListener('click', () => { if (cfAccountId) focusAccount(cfAccountId); });
  $('#btnOpenCanvas').addEventListener('click', () => { goPage('multilayar'); openCanvasFull(); });
  $('#btnGalleryOpen').addEventListener('click', () => goPage('multilayar'));
  $('#btnGalleryFull').addEventListener('click', () => openCanvasFull());
  $('#btnGalleryTile').addEventListener('click', () => doLayout('smart'));
  $('#btnGalleryScreen').addEventListener('click', toggleScreen);
  $('#topCanvas').addEventListener('click', () => { goPage('multilayar'); refreshThumbs(); });

  // ---------- layouts ----------
  async function doLayout(action, cols) {
    try {
      const r = await api.windowsLayout(action, { border: state.borderMode, monitorIndex: state.monitorIndex, cols: cols || 0, accountIds: targetIds().length ? targetIds() : undefined });
      const appliedN = r.applied != null ? r.applied : r.count;
      toast(appliedN ? ('Layout diterapkan ke ' + appliedN + ' jendela') : 'Layout gagal diterapkan ke jendela mana pun', appliedN ? 'success' : 'error');
    } catch (e) { toast(e.message, 'error'); }
  }
  $$('.layout-btn').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.layout === 'screenOff') return toggleScreen();
    doLayout(b.dataset.layout);
  }));
  async function toggleScreen() {
    try {
      if (!state.screenOff) {
        const r = await api.windowsLayout('screenOff', {});
        state.screenOff = true;
        toast('Layar dimatikan (' + r.count + ' jendela minimize · ~0% GPU)', 'success');
      } else {
        const r = await api.windowsLayout('screenOn', {});
        state.screenOff = false;
        toast('Layar dihidupkan kembali (' + r.count + ' jendela)', 'success');
      }
      renderScreenButtons();
    } catch (e) { toast(e.message, 'error'); }
  }
  function renderScreenButtons() {
    $('#topScreen').classList.toggle('on', state.screenOff);
    $('#topScreen').textContent = state.screenOff ? '☀ Hidupkan Layar' : '☾ Matikan Layar';
    const g = $('#btnGalleryScreen'); if (g) g.textContent = state.screenOff ? 'Hidupkan Layar' : 'Matikan Layar';
    const p = $('#btnScreenAllPerf'); if (p) p.textContent = state.screenOff ? 'Hidupkan Layar Semua' : 'Matikan Layar Semua';
  }
  $('#topScreen').addEventListener('click', toggleScreen);
  function saveAutoTile(patch) {
    const cur = Object.assign({}, state.settings.autoTile || { enabled: true, mode: 'tile', cols: 0, border: state.borderMode }, patch || {});
    state.settings.autoTile = cur;
    return api.setSettings({ autoTile: cur });
  }
  function applyAutoTileNow() {
    const at = state.settings.autoTile || {};
    const action = at.mode === 'fixed' ? 'smallBorder' : at.mode === 'mini' ? 'miniBox' : at.mode === 'tile' ? 'tileGrid' : at.mode === 'tiny' ? 'tinyGrid' : at.mode === 'micro320' ? 'micro320' : 'grid';
    return doLayout(action, at.cols || 0);
  }
  bindSwitch('#swAutoTile', async (on) => {
    await saveAutoTile({ enabled: on });
    $('#autoTileHint').textContent = on ? 'Window baru langsung masuk grid rapi — nggak numpuk, nggak tumpang tindih.' : 'Auto-susun nonaktif — window tetap di tempatnya saat terbuka.';
    if (on) applyAutoTileNow();
  });
  $('#autoTileMode').addEventListener('change', async (e) => { await saveAutoTile({ mode: e.target.value }); if (getSwitch('#swAutoTile')) applyAutoTileNow(); });
  $('#autoTileCols').addEventListener('change', async (e) => { await saveAutoTile({ cols: Number(e.target.value) || 0 }); if (getSwitch('#swAutoTile')) applyAutoTileNow(); });
  $$('#borderSeg button').forEach((b) => b.addEventListener('click', () => {
    state.borderMode = b.dataset.border;
    api.setSettings({ borderMode: state.borderMode }).catch(() => {});
    saveAutoTile({ border: state.borderMode }).catch(() => {});
    $$('#borderSeg button').forEach((x) => x.classList.toggle('on', x === b));
    toast(state.borderMode === 'noborder' ? 'Mode Tanpa Border — layout berikutnya tanpa border (geser via Alt+drag Windows)' : 'Mode Pakai Border (bisa digeser)', 'info');
  }));
  bindSwitch('#swAutoFit', async (on) => {
    state.autoFit = on;
    $('#fitRuleText').textContent = on ? '1–5 akun tetap kecil berborder (bisa digeser) · 6+ akun otomatis fit penuh se-monitor.' : 'Auto Kecil & Fit NONAKTIF — semua layout mengikuti tombol yang ditekan persis.';
  });
  // akun-page chip toggles (visual state persisted in-memory; No Border feeds layout border mode)
  function bindChipToggle(id, initial, onChange) {
    const el = $(id);
    let on = initial;
    const paint = () => { el.classList.toggle('on', on); const b = el.querySelector('b'); if (b) b.textContent = on ? (el.dataset.on || 'ON') : (el.dataset.off || 'OFF'); };
    paint();
    el.addEventListener('click', () => { on = !on; paint(); onChange(on); });
    return { set: (v) => { on = v; paint(); }, get: () => on };
  }
  const tNoBorder = bindChipToggle('#tglNoBorder', false, (on) => {
    state.noBorder = on;
    state.borderMode = on ? 'noborder' : 'border';
    $$('#borderSeg button').forEach((x) => x.classList.toggle('on', x.dataset.border === state.borderMode));
  });
  $('#tglNoBorder').dataset.on = 'ON'; $('#tglNoBorder').dataset.off = 'OFF';
  tNoBorder.set(tNoBorder.get());
  $('#tglTaskbar').dataset.on = 'Tersembunyi'; $('#tglTaskbar').dataset.off = 'Ditampilkan';
  async function setStealth(on) {
    state.settings.stealthTaskbar = !!on;
    await api.setSettings({ stealthTaskbar: on });
    await api.stealthApply(on);
    syncStealthSwitches();
    toast(on ? 'Roblox disembunyikan dari taskbar — klik akun/Fokuskan di EgsyRob buat memunculkannya' : 'Tombol taskbar Roblox dikembalikan', 'info');
  }
  function syncStealthSwitches() {
    const on = !!(state.settings && state.settings.stealthTaskbar);
    setSwitch('#swHideRobloxHome', on);
    try { tTaskbar.set(on); } catch (_) {}
    const lbl = $('#hideRobloxState'); if (lbl) lbl.textContent = on ? 'AKTIF' : 'OFF';
  }
  const tTaskbar = bindChipToggle('#tglTaskbar', true, (on) => setStealth(on));
  bindSwitch('#swHideRobloxHome', (on) => setStealth(on));
  tTaskbar.set(true);
  $('#tglCaptures').dataset.on = 'Mati'; $('#tglCaptures').dataset.off = 'Aktif';
  const tCaptures = bindChipToggle('#tglCaptures', true, () => {});
  tCaptures.set(true);
  const tAutoTrimChip = bindChipToggle('#tglAutoTrim', true, async (on) => {
    state.engines.perf.autoTrim = on;
    if (api.perfSetTrimCfg) await api.perfSetTrimCfg({ autoTrim: on });
    const t2 = $('#tglPerfAutoTrim');
    t2.classList.toggle('on', on); t2.querySelector('b').textContent = on ? 'ON' : 'OFF';
    toast('Auto Kuras RAM ' + (on ? 'AKTIF tiap ' + (state.settings.trimIntervalMin || 5) + ' menit' : 'NONAKTIF'), 'info');
  });
  $('#tglAutoTrim').dataset.on = 'ON'; $('#tglAutoTrim').dataset.off = 'OFF';
  function syncTrimInterval(v) {
    ['#trimIntervalSel', '#perfTrimSel', '#setTrimInterval'].forEach((s) => { const el = $(s); if (el) el.value = String(v); });
    state.settings.trimIntervalMin = Number(v);
    state.engines.perf.trimIntervalMin = Number(v);
    if (api.perfSetTrimCfg) api.perfSetTrimCfg({ trimIntervalMin: Number(v) }).catch(() => {});
  }
  ['#trimIntervalSel', '#perfTrimSel', '#setTrimInterval'].forEach((s) => {
    const el = $(s);
    if (el) el.addEventListener('change', async () => { syncTrimInterval(el.value); await api.setSettings({ trimIntervalMin: Number(el.value) }); toast('Interval Auto Kuras RAM: tiap ' + el.value + ' menit', 'info'); });
  });

  // stop / trim buttons (several pages)
  async function stopAll() {
    if (!runningCount()) { toast('Tidak ada sesi berjalan.', 'warn'); return; }
    if (!confirm('Tutup semua akun Roblox yang berjalan?')) return;
    const n = await api.stopAll();
    state.screenOff = false; renderScreenButtons();
    toast(n + ' sesi ditutup', 'success');
  }
  ['#btnStopAllAkun', '#btnStopAllAkun2', '#btnStopAllMulti'].forEach((s) => { const el = $(s); if (el) el.addEventListener('click', stopAll); });
  const btnHideAll = $('#btnHideAll');
  if (btnHideAll) btnHideAll.addEventListener('click', async () => {
    try {
      const n = await api.windowsHideAll();
      toast(n ? (n + ' window disembunyikan ke latar (tanpa tombol taskbar) — klik akun di EgsyRob buat memunculkan') : 'Tidak ada sesi berjalan', n ? 'success' : 'warn');
    } catch (e) { toast(e.message, 'error'); }
  });
  async function doTrim() { try { const n = await api.perfTrim(); toast('Kuras RAM: ' + n + ' proses dipangkas', 'success'); } catch (e) { toast(e.message, 'error'); } }
  ['#btnTrimBanner', '#btnTrimAkun', '#btnTrimMulti', '#btnTrimPerf', '#btnDeepTrim'].forEach((s) => { const el = $(s); if (el) el.addEventListener('click', doTrim); });

  // ---------- engines UI ----------
  $('#topClone').addEventListener('click', async () => { await api.setClone({ on: !state.engines.clone.on, mode: state.engines.clone.mode, targets: targetIds() }); });
  $('#btnToggleClone').addEventListener('click', async () => { await api.setClone({ on: !state.engines.clone.on, mode: state.engines.clone.mode, targets: targetIds() }); });
  $$('#cloneModeCards .radio-card').forEach((c) => c.addEventListener('click', async () => {
    await api.setClone({ on: state.engines.clone.on, mode: c.dataset.cloneMode, targets: targetIds() });
    toast('Mode Klon: ' + (c.dataset.cloneMode === 'auto' ? 'Otomatis (PostMessage ke semua jendela)' : '1 Layar Fokus'), 'info');
  }));
  async function pushTapCfg() {
    const cfg = {
      on: state.engines.autotap.on, mode: state.engines.autotap.mode,
      action: $('#tapAction').value, delayMs: Math.max(50, Number($('#tapDelay').value) || 800),
      vk: Number($('#tapKey').value) || 32, targets: targetIds(),
    };
    await api.setAutoTap(cfg);
  }
  $('#topTap').addEventListener('click', async () => { state.engines.autotap.on = !state.engines.autotap.on; await pushTapCfg(); });
  $('#btnToggleTap').addEventListener('click', async () => { state.engines.autotap.on = !state.engines.autotap.on; await pushTapCfg(); });
  $$('#tapModeCards .radio-card').forEach((c) => c.addEventListener('click', async () => { state.engines.autotap.mode = c.dataset.tapMode; await pushTapCfg(); }));
  ['#tapAction', '#tapDelay', '#tapKey'].forEach((s) => $(s).addEventListener('change', pushTapCfg));
  $('#topAfk').addEventListener('click', async () => { await api.setAfk({ on: !state.engines.afk.on }); });

  // ---------- AFK page ----------
  bindSwitch('#swAfk', async (on) => {
    await api.setAfk({ on, intervalMin: Number($('#afkInterval').value) || 15, autoRejoin: getSwitch('#swRejoin'), rejoinDelaySec: Number($('#rejoinDelay').value) || 10, targets: Array.from(state.afkTargets) });
  });
  bindSwitch('#swRejoin', async (on) => {
    await api.setAfk({ on: state.engines.afk.on, autoRejoin: on, rejoinDelaySec: Number($('#rejoinDelay').value) || 10, intervalMin: Number($('#afkInterval').value) || 15, targets: Array.from(state.afkTargets) });
  });
  ['#afkInterval', '#rejoinDelay'].forEach((s) => $(s).addEventListener('change', async () => {
    await api.setAfk({ on: state.engines.afk.on, intervalMin: Number($('#afkInterval').value) || 15, autoRejoin: getSwitch('#swRejoin'), rejoinDelaySec: Number($('#rejoinDelay').value) || 10, targets: Array.from(state.afkTargets) });
  }));
  function renderAfkTargets() {
    const box = $('#afkTargets');
    const running = state.accounts.filter((a) => state.sessions.has(a.id));
    if (!running.length) { box.innerHTML = '<p class="muted small">Jalankan akun dulu untuk memilih target.</p>'; $('#afkTargetInfo').textContent = 'kosong = semua berjalan'; return; }
    box.innerHTML = running.map((a) => `<label class="target-item"><input type="checkbox" data-afk-target="${esc(a.id)}" ${state.afkTargets.has(a.id) ? 'checked' : ''} /> ${esc(a.label || a.username || 'Akun')} <span class="muted small">@${esc(a.username || '')}</span></label>`).join('');
    $$('[data-afk-target]', box).forEach((cb) => cb.addEventListener('change', async () => {
      cb.checked ? state.afkTargets.add(cb.dataset.afkTarget) : state.afkTargets.delete(cb.dataset.afkTarget);
      $('#afkTargetInfo').textContent = state.afkTargets.size ? state.afkTargets.size + ' sesi dipilih' : 'kosong = semua berjalan';
      await api.setAfk({ on: state.engines.afk.on, targets: Array.from(state.afkTargets), intervalMin: Number($('#afkInterval').value) || 15, autoRejoin: getSwitch('#swRejoin'), rejoinDelaySec: Number($('#rejoinDelay').value) || 10 });
    }));
  }
  function renderAfkLog() {
    const box = $('#afkLog');
    if (!state.afkLogs.length) { box.innerHTML = '<p class="muted small">Belum ada kejadian.</p>'; return; }
    box.innerHTML = state.afkLogs.slice(0, 12).map((l) => `<div><span class="muted mono">${new Date(l.ts).toLocaleTimeString('id-ID')}</span> ${esc(l.msg)}</div>`).join('');
  }

  // ---------- performance page ----------
  async function togglePerf() {
    const on = !state.engines.perf.on;
    try { await api.perfPerformance(on); renderEngines(); updatePerfTiles(lastMonitor); }
    catch (e) { toast(e.message, 'error'); }
  }
  $('#btnTogglePerf').addEventListener('click', togglePerf);
  async function applyHemat(on) {
    try {
      const res = await api.perfSetHemat(on);
      if (res) state.engines = res;
      if (res && res.screenApplied != null) { state.screenOff = on ? !!res.screenApplied : false; renderScreenButtons(); }
      if (res && res.perf) syncTrimInterval(res.perf.trimIntervalMin || 5);
      if (!on) { state.cpuLimit = 100; const cs = $('#cpuLimitSel'); if (cs) cs.value = '100'; state.modeIrit = false; }
      else { state.cpuLimit = 35; const cs = $('#cpuLimitSel'); if (cs) cs.value = '35'; }
      updatePerfTiles(lastMonitor);
      renderEngines();
      toast(on ? 'Mode Hemat RAM aktif — Performance + idle + layar mati + kuras tiap 1 menit' : 'Mode Hemat RAM dimatikan — semua kembali normal', on ? 'success' : 'info');
    } catch (e) { renderEngines(); toast(e.message, 'error'); }
  }
  bindSwitch('#swHemat', applyHemat);
  bindSwitch('#swHematAkun', applyHemat);
  $('#btnRestoreOrig').addEventListener('click', async () => {
    if (state.engines.perf.on) await api.perfPerformance(false);
    await api.windowsLayout('screenOn', {}).catch(() => {});
    state.screenOff = false; renderScreenButtons(); renderEngines();
    toast('Dikembalikan ke normal: prioritas proses & layar dipulihkan', 'success');
  });
  const btnNormalPerf = $('#btnNormalPerf');
  if (btnNormalPerf) btnNormalPerf.addEventListener('click', async () => { if (state.engines.perf.on) await togglePerf(); state.cpuLimit = 100; $('#cpuLimitSel').value = '100'; updatePerfTiles(lastMonitor); toast('Mode Normal: tanpa batas CPU', 'info'); });
  // (Mode Irit digabung ke Mode Hemat RAM di atas.)
  $('#btnPerAccountLimit').addEventListener('click', async () => {
    state.cpuLimit = Math.max(3, Math.round(state.cpuLimit / Math.max(1, runningCount())));
    $('#cpuLimitSel').value = '35';
    toast('Batas per-akun diterapkan ±' + state.cpuLimit + '%/akun (prioritas idle untuk sesi latar)', 'info');
    updatePerfTiles(lastMonitor);
  });
  $('#cpuLimitSel').addEventListener('change', (e) => { state.cpuLimit = Number(e.target.value); updatePerfTiles(lastMonitor); });
  $('#tglPerfAutoTrim').addEventListener('click', async () => {
    const on = !state.engines.perf.autoTrim;
    state.engines.perf.autoTrim = on;
    if (api.perfSetTrimCfg) await api.perfSetTrimCfg({ autoTrim: on });
    const t2 = $('#tglAutoTrim');
    t2.classList.toggle('on', on); t2.querySelector('b').textContent = on ? 'ON' : 'OFF';
    renderEngines();
    toast('Auto Kuras RAM ' + (on ? 'ON' : 'OFF'), 'info');
  });
  $('#btnTempGuard').addEventListener('click', (e) => {
    state.tempGuard = !state.tempGuard;
    e.currentTarget.textContent = state.tempGuard ? 'Kontrol Suhu: AKTIF (80%)' : 'Kontrol Suhu: NONAKTIF';
    e.currentTarget.className = 'btn btn-sm ' + (state.tempGuard ? 'btn-green' : 'btn-dark');
  });
  $('#btnScreenAllPerf').addEventListener('click', toggleScreen);
  $('#btnCleanCache').addEventListener('click', async () => {
    try { const r = await api.perfCleanCache(); toast('Cache dibersihkan: ' + r.deleted + ' file (−' + r.freedMb + ' MB)', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });
  // ---------- hard cap OS (Job Object / EcoQoS / mute audio / rename) + profil grafis ----------
  function chipPaint(sel, on) { const el = $(sel); if (!el) return; el.classList.toggle('on', !!on); const b = el.querySelector('b'); if (b) b.textContent = on ? 'ON' : 'OFF'; }
  function paintCapsUi(preserveInputs) {
    const s = state.settings || {};
    const r = $('#hardRamCapInp'), c = $('#hardCpuCapInp');
    if (!preserveInputs) {
      if (r) r.value = s.hardRamCapMb || 0;
      if (c) c.value = s.hardCpuCapPct || 0;
    }
    chipPaint('#tglEcoQos', !!s.ecoQos);
    chipPaint('#tglMuteAudio', !!s.muteAllAudio);
    chipPaint('#tglRenameWin', !!s.autoRenameWindows);
    const g = $('#gfxProfileSel'); if (g) g.value = s.gfxProfile || 'normal';
    setSwitch('#swAutoStartWindows', !!s.autoStartWithWindows);
  }
  async function applyCapsFromUi(partial) {
    try {
      const r = await api.perfSetCaps(partial);
      if (r && r.settings) Object.assign(state.settings, r.settings);
      const capsTouched = partial && (partial.hardRamCapMb != null || partial.hardCpuCapPct != null);
      paintCapsUi(!capsTouched);
      toast('Pengaturan hard cap disimpan — ' + ((r && r.applied) || 0) + ' sesi aktif dibatasi Job Object (sesi baru ikut otomatis)', 'success');
      return true;
    } catch (e) { toast(e.message, 'error'); paintCapsUi(); return false; }
  }
  $('#btnApplyCaps').addEventListener('click', () => applyCapsFromUi({ hardRamCapMb: Number($('#hardRamCapInp').value) || 0, hardCpuCapPct: Number($('#hardCpuCapInp').value) || 0 }));
  [['#tglEcoQos', 'ecoQos'], ['#tglMuteAudio', 'muteAllAudio'], ['#tglRenameWin', 'autoRenameWindows']].forEach(([sel, key]) => {
    $(sel).addEventListener('click', async () => {
      const on = !$(sel).classList.contains('on');
      const prev = !on;
      state.settings[key] = on;
      chipPaint(sel, on);
      const ok = await applyCapsFromUi({ [key]: on });
      if (!ok) { state.settings[key] = prev; chipPaint(sel, prev); }
    });
  });
  $('#gfxProfileSel').addEventListener('change', async (e) => {
    const prev = state.settings.gfxProfile || 'normal';
    try {
      const r = await api.gfxApply(e.target.value);
      if (r && r.ok) {
        state.settings.gfxProfile = r.profile || e.target.value;
        toast('Profil grafis diterapkan ke ClientAppSettings.json — restart client Roblox untuk efeknya', 'success');
      } else {
        e.target.value = prev;
        toast('Gagal menerapkan profil grafis: ' + ((r && r.error) || 'tidak diketahui') + ' (profil tetap ' + prev + ')', 'error');
      }
    } catch (err) { e.target.value = prev; toast(err.message, 'error'); }
  });
  $('#btnCompressTrim').addEventListener('click', async () => {
    if (!state.engines.perf.on) await togglePerf();
    await doTrim();
    toast('Kompres Grafik + Kuras RAM diterapkan (tesktur polos, SkipMip, trim working-set)', 'success');
  });
  $('#btnLabDevice').addEventListener('click', () => goPage('spekpc'));
  let lastMonitor = null;
  function updatePerfTiles(d) {
    if (!d) return;
    // laptop RAM
    if (d.ramUsedGb != null) {
      $('#perfRamLaptop').textContent = d.ramUsedGb + ' / ' + d.ramTotalGb + ' GB';
      $('#perfRamBar').style.width = (d.ramPercent || 0) + '%';
      $('#perfRamPct').textContent = (d.ramPercent || 0) + '% terpakai · ' + runningCount() + ' sesi';
      $('#virtMem').textContent = (d.ramPercent || 0) + '% (' + d.ramUsedGb + '/' + d.ramTotalGb + ' GB)';
      const est = state.cap ? state.cap.sleep.hi : 0;
      $('#virtMemSub').textContent = est ? 'Pagefile aman · Muat +' + est + ' sesi lagi (estimasi)' : 'memuat estimasi…';
    }
    $('#perfRamRoblox').textContent = fmtNum(d.robloxRamMb) + ' MB';
    $('#perfRamRobloxSub').textContent = runningCount() + ' akun jalan';
    if (state.settings && (state.settings.hardCpuCapPct > 0 || state.settings.hardRamCapMb > 0)) {
      $('#perfCpuLimit').textContent = (state.settings.hardCpuCapPct > 0 ? state.settings.hardCpuCapPct + '% / sesi' : 'RAM ≤ ' + state.settings.hardRamCapMb + ' MB') + ' (Hard Cap)';
      $('#perfCpuLimitSub').textContent = runningCount() + ' sesi dibatasi Job Object' + (state.settings.hardCpuCapPct > 0 && state.settings.hardRamCapMb > 0 ? ' · RAM ≤ ' + state.settings.hardRamCapMb + ' MB/sesi' : '');
    } else {
      $('#perfCpuLimit').textContent = state.cpuLimit + '% Total';
      $('#perfCpuLimitSub').textContent = state.engines.perf.on ? (runningCount() + '/' + state.accounts.length + ' akun dibatasi') : 'mode normal — semua akun bebas';
    }
    if (d.drives && d.drives.length) {
      $('#driveText').textContent = ' ' + d.drives.map((x) => x.drive + ': ' + x.freeGb + ' GB kosong').join(' · ');
      $('#driveTag').textContent = d.drives.some((x) => x.freeGb < 5) ? 'HAMPIR PENUH' : 'LEGA';
    }
    if (state.lastTrim) {
      $('#perfLastTrim').textContent = '−' + state.lastTrim.freedMb + ' MB';
      $('#perfLastTrimSub').textContent = new Date(state.lastTrim.at).toLocaleTimeString('id-ID') + ' · ' + state.lastTrim.procs + ' proses dipangkas';
    }
    if (d.cacheMb != null) {
      $('#cacheTile').textContent = d.cacheMb + ' MB (' + (d.cacheFiles || 0) + ' file)';
      $('#cacheTileSub').textContent = 'Log Roblox · Mode Admin Aktif · aman dibersihkan';
    }
    $('#gpuLine').textContent = (state.hw.gpuName || 'GPU terdeteksi otomatis') + ' · ' + state.hw.threads + ' Jalur · Mode Admin Aktif';
    $('#gpuTile').textContent = (state.hw.gpuName ? state.hw.gpuName.split(' ').slice(0, 2).join(' ') : 'GPU') + ' Siap';
    $('#cpuTile').textContent = state.hw.threads + ' Thread CPU';
  }
  function updateStatAuto() {
    const names = [];
    if (state.engines.clone.on) names.push('Clone F8');
    if (state.engines.autotap.on) names.push('Ketuk F6');
    if (state.engines.afk.on) names.push('AFK Guard');
    if (state.engines.perf.on) names.push('Mode Performance');
    if (state.engines.recording) names.push('Rekam Makro');
    $('#statAuto').textContent = names.length;
    $('#statAutoSub').textContent = names.length ? names.join(' · ') : 'Tidak ada otomasi aktif';
  }

  // ---------- makro ----------
  function renderMacros() {
    const list = $('#macroList');
    $('#favCount').textContent = state.favorites.length + ' Favorit';
    if (!state.macros.length) { list.innerHTML = '<p class="muted small">Belum ada makro tersimpan. Rekam dengan F9 di jendela Roblox, lalu Simpan Rekaman.</p>'; return; }
    if (!state.macroSelectedId || !state.macros.find((m) => m.id === state.macroSelectedId)) state.macroSelectedId = state.macros[0].id;
    list.innerHTML = state.macros.map((m) => `<div class="macro-item">
      <span>${m.id === state.macroSelectedId ? '▶' : '🎮'}</span>
      <div style="flex:1"><b>${esc(m.name)}</b><div class="muted small">${(m.events || []).length} event · ${m.durationMs ? Math.round(m.durationMs / 1000) + 's' : '—'} · ${new Date(m.createdAt).toLocaleDateString('id-ID')}</div></div>
      <button class="btn btn-dark btn-xs" data-macro-sel="${esc(m.id)}">Pilih</button>
      <button class="btn btn-green btn-xs" data-macro-play="${esc(m.id)}">▶ Putar</button>
      <button class="mini-btn danger" data-macro-del="${esc(m.id)}">🗑</button></div>`).join('');
    $$('[data-macro-sel]', list).forEach((b) => b.addEventListener('click', () => { state.macroSelectedId = b.dataset.macroSel; renderMacros(); }));
    $$('[data-macro-play]', list).forEach((b) => b.addEventListener('click', async () => {
      state.macroSelectedId = b.dataset.macroPlay;
      try { await api.macroPlayToggle(b.dataset.macroPlay, targetIds()); } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-macro-del]', list).forEach((b) => b.addEventListener('click', async () => {
      state.macros = await api.deleteMacro(b.dataset.macroDel);
      renderMacros(); toast('Makro dihapus', 'success');
    }));
  }
  function startRecUiTimer() {
    stopRecUiTimer();
    state.recTimer = setInterval(() => {
      if (state.recStartedAt) $('#macroStatus').textContent = '● merekam… ' + fmtDur(Date.now() - state.recStartedAt) + ' — F9/ESC untuk stop';
    }, 500);
  }
  function stopRecUiTimer() { if (state.recTimer) clearInterval(state.recTimer); state.recTimer = null; }
  $('#btnRecordMacro').addEventListener('click', async () => {
    const out = await api.macroToggleRecord();
    if (out) onMacroRecorded(out);
    else { state.recStartedAt = Date.now(); startRecUiTimer(); }
  });
  function onMacroRecorded(out) {
    stopRecUiTimer();
    if (out && out.events && out.events.length) {
      state.pendingMacro = out;
      $('#btnSaveMacro').disabled = false;
      $('#macroStatus').textContent = 'rekaman siap: ' + out.events.length + ' event (' + Math.round(out.durationMs / 1000) + 's) — beri nama lalu Simpan';
      if (!$('#macroName').value) $('#macroName').value = 'Makro ' + new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    } else {
      $('#macroStatus').textContent = 'rekaman kosong — tidak ada input terdeteksi di jendela Roblox';
      toast('Rekaman kosong: pastikan jendela Roblox jadi fokus saat merekam.', 'warn');
    }
  }
  $('#btnSaveMacro').addEventListener('click', async () => {
    if (!state.pendingMacro) return;
    const name = $('#macroName').value.trim() || 'Makro Baru';
    state.macros.push({ id: 'mac' + Date.now().toString(36), name, events: state.pendingMacro.events, durationMs: state.pendingMacro.durationMs, createdAt: Date.now() });
    state.pendingMacro = null;
    $('#btnSaveMacro').disabled = true;
    await api.saveMacros(state.macros);
    renderMacros();
    $('#macroStatus').textContent = 'tersimpan: ' + name;
    toast('Makro "' + name + '" disimpan', 'success');
  });
  $('#btnPlayMacro').addEventListener('click', async () => {
    if (!state.macroSelectedId) { toast('Pilih / simpan makro dulu.', 'warn'); return; }
    try { await api.macroPlayToggle(state.macroSelectedId, targetIds()); } catch (e) { toast(e.message, 'error'); }
  });
  $('#btnStopMacro').addEventListener('click', async () => { await api.engineStopAll(); if (state.engines.recording) { const out = await api.macroToggleRecord(); if (out) onMacroRecorded(out); } });

  // ---------- bot ops ----------
  let botSaveTimer = null;
  function botCfg() { return { telegramToken: $('#botToken').value.trim(), telegramChatId: $('#botChat').value.trim(), discordWebhook: $('#botHook').value.trim() }; }
  function botStatusText() {
    const b = botCfg();
    const parts = [];
    if (b.telegramToken && b.telegramChatId) parts.push('Telegram siap'); else if (b.telegramToken) parts.push('Telegram: isi Chat ID');
    if (b.discordWebhook) parts.push('Discord siap');
    $('#botStatus').textContent = parts.length ? 'Terkonfigurasi: ' + parts.join(' · ') : 'belum dikonfigurasi';
    $('#badgeBot').textContent = parts.length ? 'AKTIF' : 'MATI';
    $('#badgeBot').className = 'side-mini' + (parts.length ? ' mini-perf' : '');
  }
  ['#botToken', '#botChat', '#botHook'].forEach((s) => $(s).addEventListener('input', () => {
    botStatusText();
    clearTimeout(botSaveTimer);
    botSaveTimer = setTimeout(() => api.setSettings({ bot: botCfg() }), 700);
  }));
  $('#btnBotTest').addEventListener('click', async () => {
    const btn = $('#btnBotTest'); btn.disabled = true; btn.textContent = 'Mengirim…';
    try {
      await api.setSettings({ bot: botCfg() });
      const r = await api.botSendTest({ bot: botCfg(), message: $('#botMsg').value.trim() });
      const sent = [];
      if (r.telegram) sent.push('Telegram');
      if (r.discord) sent.push('Discord');
      toast(sent.length ? 'Pesan tes terkirim ke ' + sent.join(' + ') : 'Pengiriman selesai (cek log)', sent.length ? 'success' : 'warn');
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = 'Kirim Pesan Tes'; }
  });
  $('#btnBotReset').addEventListener('click', async () => {
    if (!confirm('Reset Bot Ops? Token & webhook dikosongkan (fresh kosong).')) return;
    $('#botToken').value = ''; $('#botChat').value = ''; $('#botHook').value = '';
    await api.setSettings({ bot: { telegramToken: '', telegramChatId: '', discordWebhook: '', clearSecrets: true } });
    botStatusText();
    toast('Bot Ops direset — fresh kosong', 'success');
  });

  // ---------- favorit ----------
  const FAV_GRADS = ['linear-gradient(135deg,#0ea5e9,#2563eb)', 'linear-gradient(135deg,#f59e0b,#dc2626)', 'linear-gradient(135deg,#22c55e,#0d9488)', 'linear-gradient(135deg,#a855f7,#ec4899)'];
  function renderFavorites() {
    $('#favCount').textContent = state.favorites.length + ' Favorit';
    $('#badgeFav').textContent = state.favorites.length;
    const g = $('#favGrid');
    if (!state.favorites.length) { g.innerHTML = '<p class="muted small">Belum ada favorit. Tambahkan di atas, atau isi link di Play Hub lalu klik ☆.</p>'; return; }
    g.innerHTML = state.favorites.map((f, i) => `<div class="fav-card">
      <div class="fav-thumb" style="background:${FAV_GRADS[i % FAV_GRADS.length]}">${esc((f.name || 'Game').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</div>
      <div class="fav-body"><b>${esc(f.name)}</b><span class="muted small mono">place ${esc(f.placeId || '—')}${f.jobId ? ' · job ' + esc(String(f.jobId).slice(0, 8)) + '…' : ''}</span>
      <div class="row gap"><button class="btn btn-green btn-sm" style="flex:1" data-fav-launch="${esc(f.id)}">▶ Main (akun tercentang)</button>
      <button class="mini-btn danger" data-fav-del="${esc(f.id)}">🗑</button></div></div></div>`).join('');
    $$('[data-fav-launch]', g).forEach((bb) => bb.addEventListener('click', async () => {
      const f = state.favorites.find((x) => x.id === bb.dataset.favLaunch);
      if (!f) return;
      $('#linkInput').value = f.url || ('https://www.roblox.com/games/' + f.placeId);
      let ids = Array.from(state.checked).filter((id) => { const a = accById(id); return a && a.hasCookie; });
      if (!ids.length) {
        const first = state.accounts.find((a) => a.hasCookie);
        if (!first) { toast('Belum ada akun ber-cookie. Tambah akun di Play Hub.', 'warn'); return; }
        ids = [first.id];
      }
      if (ids.length > 1 && !state.armed) { toast('Aktifkan Multi-Sesi dulu untuk launch banyak akun.', 'warn'); return; }
      const target = { placeId: f.placeId, jobId: f.jobId || '', linkCode: f.linkCode || '', accessCode: f.accessCode || '', gameName: f.name, url: f.url || '' };
      const results = await launchManyNow(ids, target);
      const ok = results.filter((r) => r.ok).length;
      const skipped = results.filter((r) => !r.ok && /dilewati/i.test(r.error || '')).length;
      toast(ok + '/' + results.length + ' akun diluncurkan ke ' + f.name + (skipped ? ' · ' + skipped + ' dilewati (sudah jalan)' : ''), ok ? 'success' : skipped ? 'info' : 'error');
      if (ok) armSewa();
    }));
    $$('[data-fav-del]', g).forEach((bb) => bb.addEventListener('click', async () => {
      state.favorites = state.favorites.filter((x) => x.id !== bb.dataset.favDel);
      await api.saveFavorites(state.favorites); renderFavorites();
    }));
    // Ikon game asli dari API thumbnail Roblox (di-cache per placeId; gagal di-cache 5 mnt).
    state.favIcons = state.favIcons || {};
    state.favIconFail = state.favIconFail || {};
    state.favIconPending = state.favIconPending || new Set();
    state.favorites.forEach((f) => {
      if (!f.placeId || !/^\d+$/.test(String(f.placeId))) return;
      const btn = g.querySelector('[data-fav-launch="' + CSS.escape(f.id) + '"]');
      const thumb = btn && btn.closest('.fav-card') ? btn.closest('.fav-card').querySelector('.fav-thumb') : null;
      if (!thumb) return;
      const apply = (url) => {
        if (!url) return;
        const img = document.createElement('img');
        img.alt = '';
        img.src = url;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
        thumb.replaceChildren(img);
      };
      if (state.favIcons[f.placeId]) { apply(state.favIcons[f.placeId]); return; }
      if (state.favIconFail[f.placeId] && Date.now() - state.favIconFail[f.placeId] < 300000) return;
      if (state.favIconPending.has(f.placeId)) return;
      state.favIconPending.add(f.placeId);
      api.gamesIcon(f.placeId).then((u) => {
        state.favIconPending.delete(f.placeId);
        if (u) { state.favIcons[f.placeId] = u; delete state.favIconFail[f.placeId]; apply(u); }
        else state.favIconFail[f.placeId] = Date.now();
      }).catch(() => { state.favIconPending.delete(f.placeId); state.favIconFail[f.placeId] = Date.now(); });
    });
  }
  $('#btnAddFav').addEventListener('click', async () => {
    const name = $('#favName').value.trim();
    const url = $('#favUrl').value.trim();
    const p = parseLink(url);
    if (!p.placeId) { toast('Tempel link game yang valid dulu.', 'warn'); return; }
    let gameName = name;
    if (!gameName) { try { const g = await api.gameLookup(p.placeId); gameName = g ? g.name : ('Place ' + p.placeId); } catch (_) { gameName = 'Place ' + p.placeId; } }
    state.favorites.push({ id: 'fav' + Date.now().toString(36), name: gameName, url, placeId: p.placeId, jobId: p.jobId, linkCode: p.linkCode, accessCode: p.accessCode });
    await api.saveFavorites(state.favorites);
    renderFavorites();
    $('#favName').value = ''; $('#favUrl').value = '';
    toast('Favorit: ' + gameName, 'success');
  });

  // ---------- setelan ----------
  $('#setWaveDelay').addEventListener('change', async (e) => {
    const v = Math.max(0, Math.min(30, Number(e.target.value) || 0));
    e.target.value = v;
    await api.setSettings({ waveDelaySec: v });
    toast('Jeda luncur bertahap: ' + v + ' detik antar-akun', 'info');
  });
  async function onMonitorChange(idx) {
    state.monitorIndex = Number(idx);
    await api.setSettings({ monitorIndex: state.monitorIndex });
    const m = state.monitors[state.monitorIndex];
    $('#chipMonitor').textContent = m ? (m.primary ? 'Utama' : (m.label || 'Monitor ' + (state.monitorIndex + 1))) : '—';
    const ms = $('#monitorSelect'), ss = $('#setMonitor');
    if (ms) ms.value = String(state.monitorIndex);
    if (ss) ss.value = String(state.monitorIndex);
  }
  $('#monitorSelect').addEventListener('change', (e) => onMonitorChange(e.target.value));
  $('#setMonitor').addEventListener('change', (e) => onMonitorChange(e.target.value));
  bindSwitch('#swTray', async (on) => { await api.setSettings({ tray: on }); toast('Tray ' + (on ? 'ditampilkan' : 'disembunyikan'), 'info'); });
  bindSwitch('#swCloseTray', async (on) => { await api.setSettings({ closeToTray: on }); toast(on ? 'Tutup jendela = sembunyikan ke tray' : 'Tutup jendela = keluar aplikasi', 'info'); });
  bindSwitch('#swAutoStartWindows', async (on) => {
    state.settings.autoStartWithWindows = on;
    try {
      const r = await api.setSettings({ autoStartWithWindows: on });
      if (r && r.autoStartOk === false) throw new Error('Run key Windows gagal diubah (reg.exe window).');
      toast(on ? 'EgsyRob jalan otomatis saat Windows menyala' : 'Auto-start Windows NONAKTIF', 'info');
    } catch (e) {
      state.settings.autoStartWithWindows = !on;
      setSwitch('#swAutoStartWindows', !on);
      toast(e.message, 'error');
    }
  });
  $('#btnBackupExport').addEventListener('click', async () => {
    try { const r = await api.backupExport(); if (r && r.ok) toast('Backup diexport: ' + r.counts.accounts + ' akun, ' + r.counts.favorites + ' favorit', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('#btnBackupImport').addEventListener('click', async () => {
    try {
      const r = await api.backupImport();
      if (r && r.ok) { toast('Backup diimport: ' + r.counts.accounts + ' akun — memuat ulang tampilan…', 'success'); await loadAll(); }
    } catch (e) { toast(e.message, 'error'); }
  });
  $('#btnManualReport').addEventListener('click', async () => {
    try {
      const f = await api.reportManual();
      toast(f ? ('Laporan dibuat: ' + f) : 'Gagal membuat laporan', f ? 'success' : 'error');
    } catch (e) { toast(e.message, 'error'); }
  });
  $('#btnOpenReports').addEventListener('click', async () => {
    try { const dir = await api.reportOpenFolder(); toast('Folder laporan: ' + dir, 'info'); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('#btnWipe').addEventListener('click', async () => {
    if (!confirm('Hapus SEMUA data lokal (akun, favorit, skuad, makro, setelan)?\nCookie akun akan ikut terhapus dari PC ini.')) return;
    state.checked.clear(); saveChecked();
    await api.wipeData();
    await loadAll();
    toast('Semua data lokal dihapus', 'success');
  });

  // ---------- spek detector + kalkulator ----------
  function cleanGpuName(raw) {
    let s = String(raw || '').trim();
    const m = s.match(/^ANGLE\s*\(([^)]+)\)$/i);
    if (m) {
      const parts = m[1].split(',').map((p) => p.trim()).filter(Boolean);
      s = parts.find((p) => /(nvidia|geforce|rtx|gtx|radeon|rx\s?\d|intel|arc|iris|uhd|hd graphics|apple|mali|adreno)/i.test(p)) || parts[1] || parts[0] || s;
    }
    return s.replace(/\s*\(0x[0-9a-f]+\)/gi, '').replace(/\s*Direct3D\d+.*$/i, '').replace(/\s*vs_\d+_\d+.*$/i, '').replace(/\s*OpenGL.*$/i, '').replace(/\s{2,}/g, ' ').trim();
  }
  function classifyGpu(name) {
    const low = String(name || '').toLowerCase();
    if (/arc\s*a7|arc\s*b5/i.test(low)) return { tier: 'mid', hint: '8–16 GB Dedicated VRAM' };
    if (/arc\s*a3|arc\s*a5/i.test(low)) return { tier: 'entry', hint: '4–6 GB Dedicated VRAM' };
    if (!low || /swiftshader|llvmpipe|basic render|microsoft basic|intel|uhd|iris|hd graphics|vega\s*[3-9]|vega\s*1[01]|radeon\(tm\)\s*graphics|mali|adreno|apple/i.test(low)) return { tier: 'igpu', hint: 'Shared System RAM (iGPU)' };
    if (/(rtx\s*(3080|3090|4070|4080|4090|5070|5080|5090)|rx\s*(6800|6900|6950|7700|7800|7900|9070))/i.test(low)) return { tier: 'high', hint: '10–24 GB Dedicated VRAM' };
    if (/(rtx\s*(2060|2070|2080|3060|3070|4060|5060)|rx\s*(5600|5700|6600|6650|6700|6750|7600)|gtx\s*(1070|1080|1660))/i.test(low)) return { tier: 'mid', hint: '6–8 GB Dedicated VRAM' };
    if (/(gtx|rtx|rx\s*\d|radeon\s*r[579]|quadro|tesla)/i.test(low)) return { tier: 'entry', hint: '2–4 GB Dedicated VRAM' };
    return { tier: 'igpu', hint: 'Shared / Standar' };
  }
  function detectGpu() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) return { name: '', tier: 'igpu', hint: 'WebGL tidak aktif' };
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      const name = cleanGpuName(raw);
      const c = classifyGpu(name);
      return { name, tier: c.tier, hint: c.hint };
    } catch (_) { return { name: '', tier: 'igpu', hint: 'Tidak terbaca browser' }; }
  }
  async function detectOs() {
    const ua = navigator.userAgent || '';
    const scr = `${window.screen.width || 0}×${window.screen.height || 0}`;
    let label = 'Sistem Tidak Dikenal', sub = 'Layar ' + scr, nonWin = false;
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        const hi = await navigator.userAgentData.getHighEntropyValues(['platform', 'platformVersion', 'architecture', 'bitness']);
        const plat = String(hi.platform || '');
        if (/windows/i.test(plat)) {
          const major = parseInt(String(hi.platformVersion || '').split('.')[0], 10);
          label = (!Number.isNaN(major) && major >= 13) ? `Windows 11 ${hi.bitness || 64}-bit` : `Windows 10/11 ${hi.bitness || 64}-bit`;
          sub = `${String(hi.architecture || 'x86').toUpperCase()} · Layar ${scr}`;
          return { label, sub, nonWin: false };
        }
        if (plat) { nonWin = true; label = plat; sub = `Layar ${scr}`; return { label, sub, nonWin }; }
      }
    } catch (_) {}
    if (/Windows NT 10\.0/i.test(ua)) label = /Win64|WOW64|x64/i.test(ua) ? 'Windows 10/11 64-bit' : 'Windows 10/11';
    else if (/Mac OS X/i.test(ua)) { label = 'macOS'; nonWin = true; }
    else if (/Linux/i.test(ua)) { label = 'Linux'; nonWin = true; }
    else if (/Android/i.test(ua)) { label = 'Android'; nonWin = true; }
    return { label, sub, nonWin };
  }
  function ensureThreadOption(threads) {
    const sel = $('#calcThreads');
    const clamped = Math.max(2, Math.min(64, Number(threads) || 8));
    let opt = Array.from(sel.options).find((o) => Number(o.value) === clamped);
    if (!opt) {
      const prev = sel.querySelector('option[data-auto-thread="1"]');
      if (prev) prev.remove();
      opt = document.createElement('option');
      opt.value = String(clamped); opt.dataset.autoThread = '1';
      opt.textContent = `${clamped} Thread · Terdeteksi Otomatis`;
      sel.insertBefore(opt, sel.firstChild);
    }
    sel.value = String(clamped);
  }
  function calcCapacity(ramGB, threads, gpuTier, weight) {
    const safeRam = Math.max(2, Math.min(256, Number(ramGB) || 8));
    const safeThreads = Math.max(2, Math.min(64, Number(threads) || 8));
    const wMul = weight === 'heavy' ? 1.22 : 1.0;
    const effCores = Math.max(1.5, safeThreads * 0.72);
    const osReserve = safeRam <= 4 ? 1.8 : safeRam <= 8 ? 2.4 : Math.min(5.5, 2.2 + safeRam * 0.08);
    const usableRamMB = Math.max(900, (safeRam - osReserve) * 1024);
    const vramMap = { igpu: Math.min(safeRam * 256, 3072), entry: 3584, mid: 7168, high: 14336 };
    const usableVram = Math.max(768, (vramMap[gpuTier] || 2048) - 512);
    const evalMode = (cpuPer, ramPer, vramPer) => {
      const cCpu = Math.max(1, Math.floor(effCores / (cpuPer * wMul)));
      const cRam = Math.max(1, Math.floor(usableRamMB / (ramPer * wMul)));
      const cGpu = Math.max(1, Math.floor(usableVram / (vramPer * wMul)));
      const lim = Math.min(cCpu, cRam, cGpu);
      let bottleneck = 'RAM';
      if (lim === cCpu && cCpu < cRam && cCpu <= cGpu) bottleneck = 'CPU';
      else if (lim === cGpu && cGpu < cRam && cGpu < cCpu) bottleneck = 'VRAM GPU';
      const hi = Math.max(1, Math.min(100, lim));
      return { lo: Math.max(1, Math.floor(hi * 0.78)), hi, bottleneck };
    };
    const live = evalMode(0.235, 800, 115);
    const sleepM = evalMode(0.165, 540, 58);
    let tier = 'PC Ringan / Entry';
    if (sleepM.hi >= 40) tier = 'High-End Multi-Farm';
    else if (sleepM.hi >= 22) tier = 'Mid-High Multi-Farm';
    else if (sleepM.hi >= 10) tier = 'PC Menengah';
    return { live, sleep: sleepM, tier };
  }
  function renderCapacity() {
    const hw = state.hw;
    const res = calcCapacity(hw.ramGB, hw.threads, hw.gpuTier, hw.gameWeight);
    state.cap = res;
    const liveText = res.live.lo === res.live.hi ? `${res.live.hi} Tab Akun Roblox` : `${res.live.lo} – ${res.live.hi} Tab Akun Roblox`;
    const sleepText = res.sleep.lo === res.sleep.hi ? `${res.sleep.hi} Tab Akun Roblox` : `${res.sleep.lo} – ${res.sleep.hi} Tab Akun Roblox`;
    $('#capLiveVal').textContent = liveText;
    $('#capLiveSub').textContent = `Estimasi lancar di RAM ${hw.ramGB} GB · ${hw.threads} Thread · Pembatas utama: ${res.live.bottleneck}`;
    $('#capSleepVal').textContent = sleepText;
    $('#capSleepSub').textContent = `Pembatas utama: ${res.sleep.bottleneck}` + (res.sleep.hi > 20 ? ' · Disarankan Multi-Proxy untuk >20 tab' : ' · Render 3D berhenti & Auto Kuras RAM aktif');
    $('#specTierPill').textContent = `${hw.ramUserChosen ? 'Simulasi RAM ' + hw.ramGB + ' GB' : 'Terdeteksi Otomatis'} · ${res.tier}`;
    hw.tierLabel = res.tier;
    const tips = [];
    if (hw.ramGB <= 8) tips.push('Aktifkan <strong>Auto Kuras RAM</strong> &amp; <strong>Matikan Layar (~0% GPU)</strong> + siapkan <strong>Pagefile / Virtual Memory</strong> agar tidak crash.');
    else if (res.sleep.hi > 20) tips.push('PC kamu sangat kuat untuk multi-farm! Gunakan <strong>Mode ~0% GPU</strong> dan aktifkan <strong>Multi-Proxy</strong> bila >20 akun.');
    else tips.push('Gunakan <strong>Mode Performance + Matikan Layar (~0% GPU)</strong> untuk AFK 24 jam agar suhu tetap adem.');
    tips.push(res.sleep.hi <= 5 ? '<strong>5 Akun</strong> sudah pas untuk spek ini.' : `Untuk memaksimalkan hingga <strong>${res.sleep.hi} tab</strong>, atur formasi dari menu <strong>Multi-Layar</strong>.`);
    $('#capAdvisor').innerHTML = `<strong>Saran EgsyRob:</strong> ${tips.join(' ')}`;
    // perf page sync
    $('#perfAdvice').textContent = `Saran Perangkat: ${res.live.lo}–${res.live.hi} Aktif · ${res.sleep.lo}–${res.sleep.hi} Layar Mati`;
    $('#capLiveTag').textContent = `Aktif: ${res.live.lo}–${res.live.hi} Sesi`;
    $('#capSleepTag').textContent = `Layar Mati: ${res.sleep.lo}–${res.sleep.hi} Sesi`;
    $('#capDesc').textContent = `Mode Performance · Auto Kuras RAM (Tiap ${state.settings.trimIntervalMin || 5} Menit) · Prioritas Memori Rendah · Matikan Layar (240×150 + SkipMip 8x + Smooth Plastic) · RAM ${hw.ramGB} GB · ${hw.threads} Thread`;
    // table highlight
    const rows = $$('#specRefTable tbody tr[data-tier-ram]');
    let best = null, bestDiff = Infinity;
    rows.forEach((r) => { const d = Math.abs(Number(r.dataset.tierRam) - hw.ramGB); if (d < bestDiff) { bestDiff = d; best = r; } });
    rows.forEach((r) => r.classList.toggle('host-row', r === best));
    updatePerfTiles(lastMonitor);
  }
  async function runAutoDetect(notify = false) {
    const threads = Math.max(2, Number(navigator.hardwareConcurrency) || 8);
    const cores = threads >= 4 && threads % 2 === 0 ? Math.round(threads / 2) : threads;
    const devMem = Number(navigator.deviceMemory) || 0;
    const gpu = detectGpu();
    const osInfo = await detectOs();
    state.hw.threads = threads;
    state.hw.gpuName = gpu.name;
    state.hw.gpuTier = gpu.tier;
    $('#hwCpuVal').textContent = threads + ' Logical Threads';
    $('#hwCpuSub').textContent = `Perkiraan ~${cores} Core · Terbaca dari perangkat ini`;
    $('#hwGpuVal').textContent = gpu.name || 'GPU Standar / iGPU';
    $('#hwGpuSub').textContent = gpu.hint + ' · Terbaca via WebGL';
    $('#hwOsVal').textContent = osInfo.label;
    $('#hwOsSub').textContent = osInfo.sub;
    ensureThreadOption(threads);
    $('#calcGpu').value = gpu.tier;
    state.hw.ramUserChosen = false;
    if (devMem > 0 && devMem < 8) state.hw.ramGB = devMem <= 4 ? 4 : 8;
    else if (gpu.tier === 'high' || threads >= 16) state.hw.ramGB = 32;
    else if (gpu.tier === 'mid' || threads >= 12) state.hw.ramGB = 16;
    else state.hw.ramGB = 8;
    syncRamChips(state.hw.ramGB);
    renderCapacity();
    if (notify) toast('Spek perangkat dideteksi ulang', 'success');
  }
  function syncRamChips(ram) {
    let matched = false;
    $$('#ramChips [data-ram]').forEach((b) => { const on = Number(b.dataset.ram) === ram; b.classList.toggle('on', on); if (on) matched = true; });
    const c = $('#ramCustom');
    if (document.activeElement !== c) c.value = matched ? '' : String(ram);
    $('#hwRamVal').textContent = state.hw.ramUserChosen ? `${ram} GB RAM` : ((Number(navigator.deviceMemory) >= 8) ? `≥ 8 GB (Set: ${ram} GB)` : `${ram} GB RAM`);
    $('#hwRamSub').textContent = state.hw.ramUserChosen ? 'Kapasitas RAM dipilih oleh kamu · hasil tab diperbarui real-time' : 'Browser membatasi bacaan otomatis maks 8 GB — klik RAM asli PC-mu';
  }
  $('#ramChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ram]');
    if (!b) return;
    state.hw.ramGB = Number(b.dataset.ram) || 16;
    state.hw.ramUserChosen = true;
    syncRamChips(state.hw.ramGB); renderCapacity();
  });
  $('#ramCustom').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (!Number.isNaN(v) && v >= 2 && v <= 256) { state.hw.ramGB = v; state.hw.ramUserChosen = true; syncRamChips(v); renderCapacity(); }
  });
  $('#calcThreads').addEventListener('change', (e) => { state.hw.threads = Number(e.target.value) || 8; renderCapacity(); });
  $('#calcGpu').addEventListener('change', (e) => { state.hw.gpuTier = e.target.value; renderCapacity(); });
  $('#calcWeight').addEventListener('change', (e) => { state.hw.gameWeight = e.target.value; renderCapacity(); });
  $('#btnRedetectHw').addEventListener('click', () => runAutoDetect(true));

  // ---------- panduan ----------
  const MANUAL = [
    ['Play Hub — Mulai', 'Tambah akun (cookie terenkripsi DPAPI lokal), centang, tempel link game / Private Server di Direct Link, klik Cek lalu Mulai Main. Kolom link kosong = masuk Beranda Roblox (Home). Link server spesifik memakai jobId dari link.'],
    ['Akun — Monitor Live', 'Setiap akun tampil kartu live: game terdeteksi dari judul jendela, RAM sesi, durasi, hitungan DC, dan thumbnail layar (WebView/DWM capture). Klik thumbnail/Main untuk fokus.'],
    ['Performance — Mode Dingin 0% GPU', 'Aktifkan Mode Performance (prioritas proses di bawah normal + kuras RAM berkala), lalu Matikan Layar (minimize + prioritas idle) agar render berhenti. Kembalikan Asli untuk reset.'],
    ['Multi-Layar — Formasi', 'Susun Pintar: 1–5 jendela kecil berborder (bebas digeser), 6+ fit penuh se-monitor. F7 menukar jendela di kursor antara Standar 800×500 dan Mikro 240×150.'],
    ['Klon Input F8', 'Klik & tombol di satu jendela disalin (PostMessage) ke jendela target lain secara real-time. Tanpa injeksi memori/DLL — murni input Windows standar.'],
    ['Ketuk Otomatis F6', 'Gilir Multi-Akun memfokuskan tiap jendela lalu klik/ketuk; Layar Aktif hanya di jendela terdepan untuk klik super cepat. ESC menghentikan semuanya.'],
    ['Makro F9/F10', 'F9 merekam klik & tombol relatif terhadap jendela Roblox fokus, F10 memutarnya ke semua jendela target. Simpan dengan nama untuk dipakai ulang.'],
    ['Mode AFK & Auto-Rejoin', 'Tap Space berkala anti kick idle 20 menit. Bila proses mati (crash/DC), sesi dihitung DC dan diluncurkan ulang ke place+job yang sama setelah jeda yang diatur.'],
    ['Otomasi / Bot Ops', 'Token Telegram & webhook Discord tersimpan terenkripsi lokal, kosong secara default. Tombol Reset mengosongkan sekali klik.'],
    ['Favorit & Skuad', '☆ menyimpan link jadi favorit; Skuad menyimpan kumpulan akun tercentang untuk diluncurkan sekali klik di sesi berikutnya.'],
    ['Privasi 100% Lokal', 'Cookie & token hanya tersimpan terenkripsi di PC ini (safeStorage/DPAPI) dan hanya dikirim langsung ke auth.roblox.com saat meluncurkan sesi. Tidak ada server logging.'],
    ['Tanpa Cheat / Tanpa Injeksi', 'Murni pengelola jendela Win32 eksternal: enumerasi jendela, SetWindowPos, prioritas proses, EmptyWorkingSet, dan input standar Windows. Tidak membaca/memodifikasi memori Roblox.'],
  ];
  const HK_GLOBAL = [
    [['F6'], 'Auto Tap / Auto Clicker ON/OFF', 'Menyalakan atau mematikan klik/tombol otomatis ke semua jendela Roblox terpilih langsung dari dalam game.'],
    [['F7'], 'Zoom / Perkecil Jendela di Kursor', 'Arahkan mouse ke jendela Roblox lalu tekan F7 untuk ganti cepat ukuran Standar (800×500) ↔ Mini AFK (240×150).'],
    [['F8'], 'Clone Input (Mirror Klik & Keyboard)', 'Menyalin gerakan klik dan tombol keyboard dari 1 akun utama ke seluruh akun Roblox yang aktif secara bersamaan.'],
    [['F9'], 'Rekam / Stop Rekam Makro', 'Mulai atau menghentikan perekaman urutan klik & keyboard makro baru secara langsung.'],
    [['F10'], 'Putar / Stop Makro Multi-Akun', 'Menjalankan atau menghentikan loop makro yang dipilih pada jendela Roblox target.'],
  ];
  const HK_APP = [
    [['Ctrl', 'Enter'], 'Luncurkan Akun Terpilih', 'Langsung meluncurkan semua akun yang sedang dicentang ke game/Private Server target.', () => launchCheckedToTarget()],
    [['Ctrl', 'G'], 'Susun Multi-Layar Otomatis', 'Menata jendela Roblox rapi sesuai aturan monitor (1–5 kecil berborder, >5 fit penuh monitor).', () => doLayout('smart')],
    [['Ctrl', 'Shift', 'S'], 'Matikan / Aktifkan Semua Layar', 'Toggle mode Hemat ~0% GPU untuk mematikan atau menyalakan render layar semua sesi Roblox.', () => toggleScreen()],
    [['Ctrl', 'Shift', 'R'], 'Kuras RAM Roblox Sekarang', 'Membersihkan memori tak terpakai (Working Set) seluruh proses Roblox agar PC tetap adem ringan.', () => doTrim()],
    [['Ctrl', 'Shift', 'X'], 'Tutup Semua Akun Roblox', 'Menutup seluruh sesi Roblox yang sedang berjalan dari EgsyRob.', () => stopAll()],
    [['Esc'], 'Stop Semua Otomasi', 'Menghentikan Klon F8, Ketuk F6, putar makro, dan perekaman seketika.', async () => { await api.engineStopAll(); }],
  ];
  function hkRow(keys, title, desc, fn) {
    return `<div class="hk-row"><div class="hk-keys">${keys.map((k, i) => `${i ? '<span class="muted">+</span>' : ''}<span class="hk-key">${esc(k)}</span>`).join('')}</div><div><b>${esc(title)}</b><p>${esc(desc)}</p></div>${fn ? '<button class="btn btn-dark btn-xs" data-hk-run>Jalankan</button>' : ''}</div>`;
  }
  function renderGuideContent() {
    $('#manualGrid').innerHTML = MANUAL.map(([t, d]) => `<div class="manual-card"><b>${esc(t)}</b><p>${esc(d)}</p></div>`).join('');
    $('#hkGlobalList').innerHTML = HK_GLOBAL.map(([k, t, d]) => hkRow(k, t, d, null)).join('');
    $('#hkAppList').innerHTML = HK_APP.map(([k, t, d]) => hkRow(k, t, d, true)).join('');
    $$('#hkAppList [data-hk-run]').forEach((b, i) => b.addEventListener('click', () => { closeModal('modalGuideWrap'); HK_APP[i][3](); }));
  }
  function openGuide(tab) {
    $$('#guideTabs button').forEach((b) => b.classList.toggle('on', b.dataset.gtab === tab));
    $$('.gtab-pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
    openModal('modalGuideWrap');
  }
  $$('#guideTabs button').forEach((b) => b.addEventListener('click', () => openGuide(b.dataset.gtab)));
  $('#btnGuideTrayToggle').addEventListener('click', async () => {
    closeModal('modalGuideWrap');
    await api.winControl('close');
  });

  // ---------- monitor / engines push ----------
  function onMonitor(d) {
    if (!d || !d.sessions) { if (d && d.perfTrim) { state.lastTrim = d.perfTrim; updatePerfTiles(d); } return; }
    lastMonitor = d;
    state.procs = d.procs || [];
    state.sessions = new Map((d.sessions || []).map((s) => [s.accountId, s]));
    if (d.perfTrim) state.lastTrim = d.perfTrim;
    const running = runningCount();
    $('#chipRamRoblox').textContent = `◉ ${running} · ${fmtNum(d.robloxRamMb)} MB`;
    $('#chipCpuRam').textContent = `CPU ${d.cpuPercent || 0}% · RAM ${d.ramPercent || 0}%`;
    $('#chipAktif').textContent = running;
    $('#chipRamBanner').textContent = fmtNum(d.robloxRamMb) + ' MB';
    $('#badgeMulti').textContent = running;
    $('#badgeAkun').textContent = running + '/' + state.accounts.length;
    // akun tiles
    $('#statRunning').textContent = running + ' / ' + state.accounts.length;
    $('#statRunningSub').textContent = running + ' berjalan · ' + Math.max(0, state.accounts.length - running) + ' standby';
    const games = new Set(Array.from(state.sessions.values()).filter((s) => s.status === 'running' && s.gameName).map((s) => s.gameName));
    $('#statGames').textContent = games.size;
    $('#statGamesSub').textContent = games.size ? Array.from(games).join(', ') : 'Belum ada sesi aktif';
    $('#statRamSesi').textContent = fmtNum(d.robloxRamMb) + ' MB';
    updatePerfTiles(d);
    renderEngines();
    renderAccountsLight();
    renderSessions();
    renderGallery();
    renderAfkTargets();
    renderEngineTargetInfo();
  }
  function renderAccountsLight() {
    // Cheap refresh: update run dots + main button labels without rebuilding (keeps checkbox focus)
    $$('#accountGrid .acc-card').forEach((card) => {
      const id = card.dataset.acc;
      const s = state.sessions.get(id);
      const running = s && (s.status === 'running' || s.status === 'launching');
      card.classList.toggle('running', !!running);
      const dot = card.querySelector('.run-dot'); if (dot) dot.classList.toggle('live', !!running);
      const btn = card.querySelector('[data-act="main"]'); if (btn) btn.textContent = running ? '▶ Fokuskan' : '▶ Main';
      const chips = card.querySelector('.acc-chips');
      if (chips) {
        // Remove every stale live-game chip first (marked or cyan-styled from a full render), then add at most one.
        chips.querySelectorAll('span.role-chip').forEach((sp) => {
          if (sp.dataset.liveGame || (sp.getAttribute('style') || '').includes('--cyan')) sp.remove();
        });
        if (running && s.gameName) {
          const sp = document.createElement('span');
          sp.className = 'role-chip'; sp.dataset.liveGame = '1'; sp.style.cssText = 'color:var(--cyan);border-color:rgba(34,211,238,.5)';
          sp.textContent = s.gameName;
          chips.appendChild(sp);
        }
      }
    });
    $('#badgeAkun').textContent = runningCount() + '/' + state.accounts.length;
  }

  // ---------- keyboard ----------
  document.addEventListener('keydown', async (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = ['input', 'textarea', 'select'].includes(tag);
    if (e.key === 'Escape') {
      if (!$('#canvasFullOverlay').hidden) { closeCanvasFull(); return; }
      const open = $$('.modal-wrap').find((m) => !m.hidden);
      if (open) { openModalClose(open.id); return; }
      await api.engineStopAll();
      if (state.engines.recording) { const out = await api.macroToggleRecord(); if (out) onMacroRecorded(out); }
      return;
    }
    if (e.key === '/' && !typing) { e.preventDefault(); $('#topSearch').focus(); return; }
    if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); launchCheckedToTarget(); }
    else if (e.ctrlKey && !e.shiftKey && (e.key === 'g' || e.key === 'G')) { e.preventDefault(); doLayout('smart'); }
    else if (e.ctrlKey && e.shiftKey && (e.key === 'S' || e.key === 's')) { e.preventDefault(); toggleScreen(); }
    else if (e.ctrlKey && e.shiftKey && (e.key === 'R' || e.key === 'r')) { e.preventDefault(); doTrim(); }
    else if (e.ctrlKey && e.shiftKey && (e.key === 'X' || e.key === 'x')) { e.preventDefault(); stopAll(); }
  });
  function openModalClose(id) { closeModal(id); }

  // ---------- init ----------
  async function loadAll() {
    const data = await api.storeGet();
    state.accounts = data.accounts || [];
    state.favorites = data.favorites || [];
    state.squads = data.squads || [];
    state.macros = data.macros || [];
    state.linkHistory = data.linkHistory || [];
    state.settings = data.settings || {};
    // settings -> UI
    if (state.settings.theme) applyTheme(state.settings.theme);
    if (state.settings.lang) applyLang(state.settings.lang);
    if (state.settings.waveDelaySec != null) $('#setWaveDelay').value = state.settings.waveDelaySec;
    syncTrimInterval(state.settings.trimIntervalMin || 5);
    setSwitch('#swTray', state.settings.tray !== false);
    setSwitch('#swCloseTray', !!state.settings.closeToTray);
    paintCapsUi();
    if (state.settings.borderMode) {
      state.borderMode = state.settings.borderMode;
      $$('#borderSeg button').forEach((x) => x.classList.toggle('on', x.dataset.border === state.borderMode));
    }
    const atInit = state.settings.autoTile || {};
    setSwitch('#swAutoTile', atInit.enabled !== false);
    if ($('#autoTileMode')) $('#autoTileMode').value = atInit.mode || 'tile';
    if ($('#autoTileCols')) $('#autoTileCols').value = String(atInit.cols || 0);
    if (atInit.enabled === false) $('#autoTileHint').textContent = 'Auto-susun nonaktif — window tetap di tempatnya saat terbuka.';
    syncStealthSwitches();
    state.monitorIndex = Number(state.settings.monitorIndex) || 0;
    // bot
    const bot = state.settings.bot || {};
    $('#botToken').value = bot.telegramToken || '';
    $('#botChat').value = bot.telegramChatId || '';
    $('#botHook').value = bot.discordWebhook || '';
    botStatusText();
    // monitors
    try {
      state.monitors = await api.screens();
      const opts = state.monitors.map((m, i) => `<option value="${i}">${esc(m.label || ('Monitor ' + (i + 1)))}${m.primary ? ' (Utama)' : ''} — ${m.workArea.width}×${m.workArea.height}</option>`).join('');
      $('#monitorSelect').innerHTML = opts || '<option value="0">Monitor Utama</option>';
      $('#setMonitor').innerHTML = opts || '<option value="0">Monitor Utama</option>';
      await onMonitorChange(state.monitorIndex);
    } catch (_) {}
    $('#win32Status').innerHTML = (data.win32Available
      ? '✓ Win32 aktif — tiling jendela, kuras RAM, klon input F8 &amp; ketuk F6 tersedia.'
      : '<span style="color:var(--amber)">⚠ Win32 (koffi) tidak tersedia</span> — tiling/input-clone nonaktif. Detail: ' + esc(data.win32Error || 'tidak diketahui'))
      + (data.secretPlainFallback ? '<br/><span style="color:var(--amber)">⚠ DPAPI tidak tersedia di perangkat ini — cookie/token disimpan dengan fallback base64 (kurang aman).</span>' : '');
    renderAccounts();
    renderSquads();
    renderFavorites();
    renderLinkHistory();
    renderMacros();
    renderSessions();
    renderAfkTargets();
    renderAfkLog();
    renderGuideContent();
    renderEngines();
    renderScreenButtons();
    renderEngineTargetInfo();
    await refreshClientInfo();
    const eng = await api.engineState();
    if (eng) { state.engines = eng; renderEngines(); }
    runAutoDetect(false);
  }
  api.onMonitor(onMonitor);
  api.onLog(addLog);
  api.onEngine((s) => { state.engines = s; renderEngines(); if (!s.recording) stopRecUiTimer(); });
  api.onHotkey((d) => {
    if (d.key === 'F1') openGuide('hotkey');
    else if (d.key === 'F10') {
      if (state.macroSelectedId) api.macroPlayToggle(state.macroSelectedId, targetIds()).catch((e) => toast(e.message, 'error'));
      else toast('Belum ada makro dipilih. Buka menu Makro untuk merekam.', 'warn');
    }
  });
  if (api.onMacroRecorded) api.onMacroRecorded(onMacroRecorded);
  if (api.onLinks) api.onLinks((list) => { state.linkHistory = list || []; renderLinkHistory(); });
  window.addEventListener('error', (ev) => { try { if (api.reportClientError) api.reportClientError(String(ev.message || 'Script error') + ' @ ' + (ev.filename || '') + ':' + (ev.lineno || '')).catch(() => {}); } catch (_) {} });
  window.addEventListener('unhandledrejection', (ev) => { try { if (api.reportClientError) api.reportClientError('Unhandled rejection: ' + String((ev.reason && ev.reason.message) || ev.reason)).catch(() => {}); } catch (_) {} });
  loadAll().then(() => {
    const m = location.hash.match(/page-([a-z]+)/i);
    if (m) goPage(m[1]);
  }).catch((e) => {
    console.error(e);
  });
})();
