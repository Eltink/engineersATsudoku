/* Sudoku PWA v2 — UI, game state, persistence. Engine lives in solver.js (global Sudoku). */
(() => {
  'use strict';
  const APP_VERSION = '2.0';
  const SD = self.Sudoku;
  const { PEERS, UNITS, ROW, COL, BOX, POP, LEVELS } = SD;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const bit = (d) => 1 << d;
  const POOL_TARGET = 8;

  /* ================= storage + settings ================= */
  const store = {
    get(k, def) { try { const v = localStorage.getItem('sdk.' + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem('sdk.' + k, JSON.stringify(v)); } catch { /* quota / private mode */ } },
  };
  const DEFAULTS = {
    theme: 'system', preset: 'phosphor', amoled: false, custom: { dark: {}, light: {} },
    digitSize: 100, noteSize: 100, padH: 0, toolH: 0, boardPos: 'bottom', padCounts: 'remaining',
    inputMode: 'digit', swipe: true, longPress: true, longPressMs: 400, autoAdvance: true,
    mistakes: 'request', hintMode: 'progressive',
    hlPeers: true, hlSame: true, hlPossible: false, hlBivalue: false,
    haptics: 'light', sound: true, soundStyle: 'blip', volume: 40, flash: true, wake: true, v: 3,
  };
  const rawSettings = store.get('settings', {});
  if (typeof rawSettings.haptics === 'boolean') rawSettings.haptics = rawSettings.haptics ? 'light' : 'off';
  if ('peers' in rawSettings) { rawSettings.hlPeers = rawSettings.peers; delete rawSettings.peers; }
  if ((rawSettings.v || 0) < 3) { rawSettings.boardPos = 'bottom'; rawSettings.v = 3; }
  const settings = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), rawSettings);
  settings.custom = Object.assign({ dark: {}, light: {} }, settings.custom);
  for (const m of ['dark', 'light']) if (settings.custom[m].warn) { settings.custom[m].hint = settings.custom[m].warn; delete settings.custom[m].warn; }
  const saveSettings = () => store.set('settings', settings);

  const blankStats = () => ({ started: 0, won: 0, clean: 0, best: null, cleanTotal: 0, streak: 0, bestStreak: 0 });
  const stats = Object.assign({ 1: blankStats(), 2: blankStats(), 3: blankStats(), 4: blankStats() }, store.get('stats', {}));
  let history = store.get('history', []);
  const pool = Object.assign({ 1: [], 2: [], 3: [], 4: [] }, store.get('pool', {}));
  const bankPos = store.get('bankPos', {});
  let bank = null;

  /* ================= runtime state ================= */
  let game = store.get('game', null);
  if (game && !game.proven) game.proven = new Array(81).fill(0);
  const ui0 = store.get('ui', {});
  const uiOk = game && !game.done && ui0.game === game.startedAt;   // only restore for the same game
  let armed = uiOk && (ui0.armed === 'erase' || (ui0.armed >= 1 && ui0.armed <= 9)) ? ui0.armed : null; // digit 1..9, 'erase', or null
  let notesMode = !!(uiOk && ui0.notesMode);
  let sel = -1;              // selected cell (cell-first) / last tapped cell (digit-first)
  let checkMarks = new Set();
  let flashCells = new Set();
  let hint = null;           // {step, stage}
  let paused = false;
  let runStart = null;
  let pendingNew = null;

  /* ================= themes ================= */
  const PRESETS = {
    phosphor: {
      dark: { bg: '#0b0f0d', panel: '#121a16', panel2: '#18231d', line: '#2e4037', lineStrong: '#7f998c', text: '#dbe5df', dim: '#93a69c', given: '#f2f7f4', accent: '#3ddc97', ink: '#04140c', warn: '#ffb347', err: '#ff6b6b', hb: '#5aaaff' },
      light: { bg: '#e6e9e3', panel: '#f4f6f1', panel2: '#dde3da', line: '#b6c0b4', lineStrong: '#2f3b34', text: '#18201b', dim: '#56645b', given: '#0d1410', accent: '#087a48', ink: '#f4f6f1', warn: '#b26a00', err: '#c62828', hb: '#1964c8' },
    },
    amber: {
      dark: { bg: '#0f0b06', panel: '#18120a', panel2: '#21190e', line: '#43331c', lineStrong: '#a88654', text: '#f0e2c8', dim: '#b49c78', given: '#fff4e0', accent: '#ffb000', ink: '#1a1000', warn: '#c792ff', err: '#ff6b5b', hb: '#5ec8ff' },
      light: { bg: '#f3ece0', panel: '#fbf6ec', panel2: '#ebe1cf', line: '#cdbb9c', lineStrong: '#3d2e17', text: '#24190b', dim: '#6b5739', given: '#1a1206', accent: '#9a5800', ink: '#fbf6ec', warn: '#6d3fb0', err: '#c0281c', hb: '#0b6aa8' },
    },
    ice: {
      dark: { bg: '#070c12', panel: '#0e1620', panel2: '#15202e', line: '#26394f', lineStrong: '#7896b8', text: '#d9e6f4', dim: '#8fa7c2', given: '#f2f7ff', accent: '#5ec8ff', ink: '#02121c', warn: '#ffb347', err: '#ff6b6b', hb: '#c792ff' },
      light: { bg: '#e7eef5', panel: '#f5f8fb', panel2: '#dbe5ef', line: '#b4c4d6', lineStrong: '#1f3247', text: '#0f1b28', dim: '#4f6378', given: '#08121d', accent: '#0b6aa8', ink: '#f5f8fb', warn: '#b26a00', err: '#c62828', hb: '#7b3fc4' },
    },
    contrast: {
      dark: { bg: '#000000', panel: '#000000', panel2: '#141414', line: '#5c5c5c', lineStrong: '#f0f0f0', text: '#ffffff', dim: '#cfcfcf', given: '#ffffff', accent: '#ffe600', ink: '#000000', warn: '#00e5ff', err: '#ff4d4d', hb: '#ff5cf0' },
      light: { bg: '#ffffff', panel: '#ffffff', panel2: '#ececec', line: '#8a8a8a', lineStrong: '#000000', text: '#000000', dim: '#303030', given: '#000000', accent: '#0033cc', ink: '#ffffff', warn: '#b35900', err: '#cc0000', hb: '#a0008c' },
    },
  };
  const PICKERS = [['bg', 'background'], ['panel', 'board'], ['line', 'thin lines'], ['lineStrong', 'thick lines'],
    ['hl', 'same-digit highlight'], ['peerC', 'row / column / box shade'], ['hint', 'hint highlight']];
  const VIVID = {
    dark: ['#3ddc97', '#ffb000', '#5ec8ff', '#ffe600', '#ff6b6b', '#c792ff', '#ff8ad8', '#7cff4d', '#00e5ff', '#ffffff', '#ff9f43', '#4d7cff', '#a0a0a0'],
    light: ['#087a48', '#9a5800', '#0b6aa8', '#0033cc', '#c62828', '#6d3fb0', '#b0347a', '#3d8a00', '#00838f', '#000000', '#c45f00', '#2f4fd6', '#707070'],
  };
  const SWATCHES = {
    dark: {
      hl: VIVID.dark, peerC: VIVID.dark, hint: VIVID.dark,
      bg: ['#000000', '#0b0f0d', '#0f0b06', '#070c12', '#101010', '#16161d', '#0d1117', '#1a1410', '#0a1414', '#140a14', '#1c1c1c', '#121a16', '#1e2228'],
      panel: ['#000000', '#121a16', '#18120a', '#0e1620', '#151515', '#1b1b24', '#161b22', '#201811', '#0f1c1c', '#1c111c', '#242424', '#0b0f0d', '#2a2f36'],
      line: ['#2e4037', '#43331c', '#26394f', '#3a3a3a', '#4a4a4a', '#5c5c5c', '#2d333b', '#3b2f4a', '#2f4a4a', '#4a3b2f', '#30363d', '#404040', '#6b6b6b'],
      lineStrong: ['#7f998c', '#a88654', '#7896b8', '#9e9e9e', '#c8c8c8', '#f0f0f0', '#3ddc97', '#ffb000', '#5ec8ff', '#c792ff', '#ff8a65', '#6e7681', '#ffffff'],
    },
    light: {
      hl: VIVID.light, peerC: VIVID.light, hint: VIVID.light,
      bg: ['#ffffff', '#f6f6f2', '#e6e9e3', '#f3ece0', '#e7eef5', '#efefef', '#f5efe6', '#eaf2ea', '#f0ebf5', '#e9e4d8', '#dfe3e8', '#fafafa', '#d8dcd5'],
      panel: ['#ffffff', '#f4f6f1', '#fbf6ec', '#f5f8fb', '#f7f7f7', '#fffdf7', '#f2f7f2', '#f7f2fa', '#eeeeee', '#fdfaf3', '#f0f4f8', '#e9ece6', '#e2e2e2'],
      line: ['#b6c0b4', '#cdbb9c', '#b4c4d6', '#bdbdbd', '#9e9e9e', '#8a8a8a', '#c9c9c9', '#a8b5a5', '#c4b8d0', '#b0a48c', '#aab4be', '#d0d0d0', '#707070'],
      lineStrong: ['#2f3b34', '#3d2e17', '#1f3247', '#000000', '#424242', '#616161', '#087a48', '#9a5800', '#0b6aa8', '#6d3fb0', '#b23c17', '#24292f', '#888888'],
    },
  };
  const mq = matchMedia('(prefers-color-scheme: light)');
  const themeMode = () => (settings.theme === 'system' ? (mq.matches ? 'light' : 'dark') : settings.theme);
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function inkFor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
    return lum > 140 ? '#000000' : '#ffffff';
  }
  function palette() {
    const mode = themeMode();
    const p = Object.assign({}, (PRESETS[settings.preset] || PRESETS.phosphor)[mode]);
    if (mode === 'dark' && settings.amoled) Object.assign(p, { bg: '#000000', panel: '#000000', panel2: '#0f0f0f' });
    p.hl = p.accent; p.peerC = p.accent; p.hint = p.warn;
    Object.assign(p, settings.custom[mode] || {});
    return { p, mode };
  }
  function applyTheme() {
    const { p, mode } = palette();
    const dark = mode === 'dark';
    const v = {
      bg: p.bg, panel: p.panel, panel2: p.panel2, line: p.line, 'line-strong': p.lineStrong, text: p.text, dim: p.dim,
      given: p.given, user: p.accent, accent: p.accent, 'accent-ink': p.ink, warn: p.warn, err: p.err,
      peer: rgba(p.peerC, dark ? 0.1 : 0.08), same: rgba(p.hl, dark ? 0.3 : 0.24), sel: p.hl, 'nh-bg': p.hl, 'nh-ink': inkFor(p.hl),
      'err-bg': rgba(p.err, 0.18), 'hint-cell': rgba(p.hint, 0.26), 'hint-unit': rgba(p.hint, 0.1), hint: p.hint,
      'hint-b': rgba(p.hb, 0.26), 'hint-b-line': p.hb,
    };
    const st = document.documentElement.style;
    for (const k in v) st.setProperty('--' + k, v[k]);
    document.documentElement.style.colorScheme = mode;
    $('meta[name=theme-color]').setAttribute('content', p.bg);
  }
  mq.addEventListener?.('change', () => applyAll());

  /* ================= DOM ================= */
  const boardEl = $('#board');
  function makeCell(i, parent) {
    const el = document.createElement('div');
    el.dataset.i = i;
    const v = document.createElement('span');
    const n = document.createElement('div');
    n.className = 'notes';
    const ns = [];
    for (let d = 1; d <= 9; d++) { const s = document.createElement('span'); n.appendChild(s); ns.push(s); }
    el.append(v, n);
    parent.appendChild(el);
    return { el, v, n, ns };
  }
  const cells = [];
  for (let i = 0; i < 81; i++) cells.push(makeCell(i, boardEl));
  const baseCls = (i) => 'cell' + (COL[i] % 3 === 2 ? ' br' : '') + (ROW[i] % 3 === 2 ? ' bb' : '') + (COL[i] === 8 ? ' c8' : '') + (ROW[i] === 8 ? ' r8' : '');

  const padEl = $('#pad');
  const padBtns = [null];
  for (let d = 1; d <= 9; d++) {
    const b = document.createElement('button');
    b.innerHTML = `<span class="d">${d}</span><span class="n"></span>`;
    b.setAttribute('aria-label', 'Digit ' + d);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); onDigit(d); });
    padEl.appendChild(b);
    padBtns.push(b);
  }
  const toolBtn = {};
  $$('#tools button').forEach((b) => { toolBtn[b.dataset.tool] = b; b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!b.disabled) onTool(b.dataset.tool); });
    b.addEventListener('click', (e) => { if (e.detail === 0) onTool(b.dataset.tool); }); });

  /* ================= layout ================= */
  function layout() {
    const main = $('main');
    const mh = main.clientHeight - 16;           // main padding
    const mw = main.clientWidth - 16;
    const overhead = 16 + 6 + 18;                 // main gaps, controls gap, status line
    const fixedTool = settings.toolH > 0 ? settings.toolH : null;
    const fixedPad = settings.padH > 0 ? settings.padH : null;
    let tool = fixedTool ?? 48, pad = fixedPad ?? 54;
    let board = Math.min(mw, 600, mh - overhead - tool - pad);
    let free = mh - overhead - tool - pad - board;
    if (free > 0 && !fixedPad) { const add = Math.min(free * 0.65, 190 - pad); pad += add; free -= add; }
    if (free > 0 && !fixedTool) { const add = Math.min(free * 0.5, 96 - tool); tool += add; free -= add; }
    board = Math.max(180, Math.floor(board));
    const st = document.documentElement.style;
    st.setProperty('--board', board + 'px');
    st.setProperty('--pad-h', Math.round(pad) + 'px');
    st.setProperty('--tool-h', Math.round(tool) + 'px');
    document.body.classList.toggle('tools-compact', tool < 44);
  }
  new ResizeObserver(() => layout()).observe($('main'));

  /* ================= feedback: haptics, sound, wake lock ================= */
  const HP = { tap: 4, place: 10, note: 6, toggle: 14, erase: 8, error: [25, 40, 25], unit: [14, 30, 14], win: [30, 60, 30, 60, 90] };
  function buzz(kind) {
    if (settings.haptics === 'off' || !navigator.vibrate || !(kind in HP)) return;
    const m = settings.haptics === 'strong' ? 2.6 : 1;
    const p = HP[kind];
    navigator.vibrate(Array.isArray(p) ? p.map((x, k) => (k % 2 ? x : Math.round(x * m))) : Math.round(p * m));
  }
  let actx = null, noiseBuf = null;
  function audio() {
    if (!actx) {
      const AC = self.AudioContext || self.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
      noiseBuf = actx.createBuffer(1, actx.sampleRate * 0.08, actx.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let k = 0; k < ch.length; k++) ch[k] = (Math.random() * 2 - 1) * (1 - k / ch.length);
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, t0, dur, type, vol) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(actx.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  function knock(f, t0, dur, vol) {
    const src = actx.createBufferSource(), bp = actx.createBiquadFilter(), g = actx.createGain();
    src.buffer = noiseBuf; bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 2.5;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp).connect(g).connect(actx.destination);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }
  function sfx(kind) {
    if (!settings.sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime + 0.005, v = (settings.volume / 100) * 0.22;
    if (settings.soundStyle === 'blip') {
      const sq = (f, dt, dur, k = 1) => tone(f, t + dt, dur, 'square', v * 0.45 * k);
      ({
        tap: () => sq(660, 0, 0.02, 0.5), place: () => sq(880, 0, 0.05), note: () => sq(1320, 0, 0.03, 0.7),
        toggle: () => { sq(740, 0, 0.03); sq(990, 0.04, 0.03); }, erase: () => sq(440, 0, 0.05),
        error: () => { sq(196, 0, 0.09); sq(165, 0.1, 0.12); }, unit: () => { sq(988, 0, 0.06); sq(1319, 0.06, 0.08); },
        win: () => [523, 659, 784, 1047].forEach((f, k) => sq(f, k * 0.09, 0.16)),
      }[kind] || (() => {}))();
    } else {
      const kn = (f, dt, dur, k = 1) => knock(f, t + dt, dur, v * 3 * k);
      const si = (f, dt, dur, k = 1) => tone(f, t + dt, dur, 'sine', v * 1.2 * k);
      ({
        tap: () => kn(2600, 0, 0.02, 0.5), place: () => kn(1900, 0, 0.04), note: () => kn(3400, 0, 0.025, 0.7),
        toggle: () => { kn(2400, 0, 0.03); kn(3000, 0.05, 0.03); }, erase: () => kn(1100, 0, 0.05),
        error: () => { si(220, 0, 0.12); si(185, 0.12, 0.16); }, unit: () => { kn(1900, 0, 0.04); si(880, 0.02, 0.25, 0.7); },
        win: () => [523, 659, 784, 1047].forEach((f, k) => si(f, k * 0.1, 0.5, 0.8)),
      }[kind] || (() => {}))();
    }
  }
  const fx = (kind) => { buzz(kind); sfx(kind); };

  let wakeLock = null;
  async function updateWake() {
    const want = settings.wake && game && !game.done && !paused && document.visibilityState === 'visible';
    try {
      if (want && !wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch { wakeLock = null; }
  }

  /* ================= status line ================= */
  let statusTimer = 0;
  function status(msg, kind = 'flash') {
    $('#status-text').textContent = msg;
    const s = $('#status');
    s.className = kind;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { s.className = ''; }, 2500);
  }

  /* ================= clock ================= */
  const clockRunning = () => runStart != null;
  const shouldRun = () => game && !game.done && !paused && document.visibilityState === 'visible' && !document.querySelector('dialog[open]');
  function syncClock() {
    if (shouldRun() && !clockRunning()) runStart = performance.now();
    else if (!shouldRun() && clockRunning()) { game.elapsed += performance.now() - runStart; runStart = null; save(); }
    updateWake();
  }
  const elapsed = () => (game ? game.elapsed + (clockRunning() ? performance.now() - runStart : 0) : 0);
  function fmt(ms) {
    const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  setInterval(() => { $('#btn-timer').textContent = fmt(elapsed()); }, 250);
  setInterval(() => { if (clockRunning()) save(); }, 5000);
  let updateReady = false;   // a new version is installed: switch to it the next time the app is hidden
  document.addEventListener('visibilitychange', () => {
    syncClock();
    if (document.visibilityState === 'hidden') { saveUi(); if (updateReady) location.reload(); }
  });
  function saveUi() { store.set('ui', { game: game && game.startedAt, armed, notesMode }); }
  function save() { if (game) store.set('game', Object.assign({}, game, { elapsed: elapsed() })); }

  /* ================= puzzle supply ================= */
  let worker = null;
  function startWorker() {
    if (worker || !self.Worker) return;
    try { worker = new Worker('worker.js'); } catch { return; }
    worker.onmessage = (e) => {
      const { level, puzzle } = e.data;
      if (pendingNew === level) { pendingNew = null; beginGame(level, puzzle, 'generated'); }
      else if (pool[level].length < POOL_TARGET * 2) { pool[level].push(puzzle); store.set('pool', pool); }
      requestPuzzles();
    };
    requestPuzzles();
  }
  function requestPuzzles() {
    if (!worker) return;
    const need = {};
    for (const l of [1, 2, 3, 4]) need[l] = Math.max(0, POOL_TARGET - pool[l].length);
    if (pendingNew) need[pendingNew] = Math.max(need[pendingNew], 1);
    worker.postMessage({ need, priority: pendingNew });
  }
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  function fromBank(level) {
    if (!bank || !bank[level] || !bank[level].length) return null;
    const N = bank[level].length;
    let p = bankPos[level];
    if (!p || p.n !== N) {
      let step = 1 + Math.floor(Math.random() * (N - 1));
      while (gcd(step, N) !== 1) step++;
      p = bankPos[level] = { n: N, start: Math.floor(Math.random() * N), step, k: 0 };
    }
    if (p.k >= N) return null;
    const idx = (p.start + p.k * p.step) % N;
    p.k++;
    store.set('bankPos', bankPos);
    return bank[level][idx];
  }
  async function loadBank() { try { bank = await (await fetch('puzzles.json')).json(); } catch { bank = null; } }
  function nextPuzzle(level) {
    if (pool[level].length) { const p = pool[level].shift(); store.set('pool', pool); requestPuzzles(); return p; }
    return fromBank(level);
  }

  /* ================= game lifecycle ================= */
  const inProgress = () => game && !game.done && game.history.length > 0;
  function newGame(level) {
    if (inProgress()) stats[game.level].streak = 0;
    const p = nextPuzzle(level);
    closeDialogs();
    if (p) { beginGame(level, p, 'bank'); return; }
    pendingNew = level;
    game = null;
    render();
    status(`generating a ${LEVELS[level].toLowerCase()} puzzle…`);
    startWorker();
    requestPuzzles();
  }
  function beginGame(level, pstr, source) {
    pendingNew = null;
    const puzzle = SD.fromString(pstr);
    const solution = SD.solve(puzzle, 1).solution;
    game = {
      level, source, puzzle: pstr, solution: solution.join(''),
      values: puzzle.slice(), notes: new Array(81).fill(0), proven: new Array(81).fill(0),
      elapsed: 0, assisted: settings.mistakes === 'immediate', done: false,
      history: [], future: [], startedAt: Date.now(),
    };
    stats[level].started++;
    store.set('stats', stats);
    armed = null; notesMode = false; sel = -1; checkMarks.clear(); hint = null; paused = false; runStart = null;
    save(); syncClock(); render();
    status(`new ${LEVELS[level].toLowerCase()} puzzle · ${puzzle.filter(Boolean).length} clues`);
  }
  const given = (i) => game.puzzle[i] !== '0';
  const sol = (i) => +game.solution[i];
  const derived = () => SD.initState(game.values).c;
  const trueCands = () => { const c = derived(); for (let i = 0; i < 81; i++) c[i] &= ~game.proven[i]; return c; };
  const digitCount = (d) => game.values.reduce((n, v) => n + (v === d), 0);

  /* ================= edits + undo ================= */
  // changes: [i, newValue, newNotes]; opts.kind: place | note | erase | quiet; opts.merge: append to the last undo record
  function commit(changes, opts = {}) {
    const rec = [];
    const placed = [];
    for (const [i, v, n] of changes) {
      if (game.values[i] === v && game.notes[i] === n) continue;
      rec.push([i, game.values[i], game.notes[i], v, n]);
      if (v && v !== game.values[i]) placed.push(i);
      game.values[i] = v; game.notes[i] = n;
    }
    if (!rec.length) return false;
    if (opts.merge && game.history.length) game.history[game.history.length - 1].push(...rec);
    else game.history.push(rec);
    game.future = [];
    if (settings.mistakes === 'immediate') markAssisted();
    afterChange(opts.kind || 'place', placed);
    return true;
  }
  function placeChanges(i, d) {
    const ch = [[i, d, 0]];
    for (const p of PEERS[i]) if (!game.values[p] && game.notes[p] & bit(d)) ch.push([p, 0, game.notes[p] & ~bit(d)]);
    return ch;
  }
  function undo() {
    const rec = game.history.pop();
    if (!rec) return;
    for (let k = rec.length - 1; k >= 0; k--) { const [i, v, n] = rec[k]; game.values[i] = v; game.notes[i] = n; }
    game.future.push(rec);
    afterChange('quiet', []);
    fx('tap');
  }
  function redo() {
    const rec = game.future.pop();
    if (!rec) return;
    for (const [i, , , v, n] of rec) { game.values[i] = v; game.notes[i] = n; }
    game.history.push(rec);
    afterChange('quiet', []);
    fx('tap');
  }
  function afterChange(kind, placed) {
    checkMarks.clear();
    hint = null;
    if (kind !== 'quiet') {
      let unitDone = false;
      if (placed.length) {
        const fresh = new Set();
        for (const i of placed) for (const u of [ROW[i], 9 + COL[i], 18 + BOX[i]]) {
          if (UNITS[u].every((j) => game.values[j])) { unitDone = true; UNITS[u].forEach((j) => fresh.add(j)); }
        }
        if (fresh.size && settings.flash) {
          flashCells = fresh;
          setTimeout(() => { flashCells = new Set(); render(); }, 750);
        }
      }
      const wrong = settings.mistakes === 'immediate' && placed.some((i) => game.values[i] !== sol(i));
      fx(wrong ? 'error' : unitDone ? 'unit' : kind);
    }
    if (game.values.every((v) => v)) {
      if (game.values.every((v, i) => v === sol(i))) { win(); return; }
      if (settings.mistakes !== 'immediate') { status('grid is full, but something is wrong', 'bad'); fx('error'); }
    }
    if (kind === 'place' && !(drag && drag.moved)) maybeAutoAdvance(placed);
    save();
    render();
  }
  function markAssisted() { if (!game.assisted) { game.assisted = true; save(); } }

  function win() {
    game.done = true;
    syncClock();
    const t = game.elapsed;
    const st = stats[game.level];
    st.won++;
    let record = false;
    if (!game.assisted) {
      st.clean++; st.cleanTotal += t; st.streak++;
      st.bestStreak = Math.max(st.bestStreak, st.streak);
      if (st.best == null || t < st.best) { st.best = t; record = true; }
    } else st.streak = 0;
    store.set('stats', stats);
    let techs = [];
    try { techs = Object.keys(SD.grade(SD.fromString(game.puzzle)).techniques); } catch { /* keep empty */ }
    history.push({ d: Date.now(), l: game.level, t: Math.round(t), a: !!game.assisted, k: techs });
    if (history.length > 2000) history = history.slice(-2000);
    store.set('history', history);
    save();
    armed = null; sel = -1; hint = null;
    render();
    fx('win');
    $('#win-text').textContent = [
      `level     ${LEVELS[game.level].toLowerCase()}`,
      `time      ${fmt(t)}${record ? '  ← new best' : ''}`,
      `mode      ${game.assisted ? 'assisted (not ranked)' : 'clean'}`,
      `best      ${st.best != null ? fmt(st.best) : '—'}`,
      `streak    ${st.streak}`,
    ].join('\n');
    setTimeout(() => { $('#dlg-win').showModal(); syncClock(); }, 450);
  }

  /* ================= input ================= */
  const playable = () => game && !game.done && !paused;
  function onCell(i) {
    if (!playable()) return;
    hint = null;
    const v = game.values[i];
    if (settings.inputMode === 'cell') { sel = i; fx('tap'); render(); return; }
    sel = i;
    if (armed === 'erase') {
      if (!given(i) && (v || game.notes[i])) commit([[i, 0, 0]], { kind: 'erase' }); else render();
      return;
    }
    if (given(i)) { armed = v; render(); return; }
    if (typeof armed === 'number') {
      const d = armed;
      if (notesMode) {
        if (!v) commit([[i, 0, game.notes[i] ^ bit(d)]], { kind: 'note' });
        else { armed = v; render(); }
        return;
      }
      if (v === d) commit([[i, 0, 0]], { kind: 'erase' });
      else if (v) { armed = v; fx('tap'); render(); }   // filled cell: arm its digit, like a given
      else commit(placeChanges(i, d));
      return;
    }
    if (v) armed = v;
    render();
  }
  // long-press / double-tap in notes mode: write the digit (on a given or filled cell: arm its digit)
  function writeDigit(i, d) {
    if (!playable()) return;
    sel = i;
    if (game.values[i] && (given(i) || game.values[i] !== d)) { armed = game.values[i]; fx('tap'); render(); return; }
    if (game.values[i] === d) { render(); return; }
    commit(placeChanges(i, d));
  }
  function maybeAutoAdvance(placed) {
    if (settings.inputMode !== 'digit' || !settings.autoAdvance || typeof armed !== 'number') return;
    if (!placed.some((i) => game.values[i] === armed) || digitCount(armed) < 9) return;
    let next = null;
    for (let k = 1; k <= 8; k++) { const d = ((armed - 1 + k) % 9) + 1; if (digitCount(d) < 9) { next = d; break; } }
    armed = next;
    sel = -1;            // same as switching digits by hand: drop the old cell highlight
  }
  function onDigit(d) {
    if (!playable()) return;
    if (settings.inputMode === 'cell') {
      if (sel < 0 || given(sel)) { fx('tap'); return; }
      const v = game.values[sel];
      if (notesMode) { if (!v) commit([[sel, 0, game.notes[sel] ^ bit(d)]], { kind: 'note' }); }
      else if (v === d) commit([[sel, 0, 0]], { kind: 'erase' });
      else commit(placeChanges(sel, d));
      return;
    }
    armed = armed === d ? null : d;
    sel = -1;            // the old cell must not look like it holds the new digit
    hint = null;
    fx('tap');
    render();
  }
  function onTool(t) {
    if (!playable()) return;
    switch (t) {
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'erase':
        if (settings.inputMode === 'cell') { if (sel >= 0 && !given(sel)) commit([[sel, 0, 0]], { kind: 'erase' }); }
        else { armed = armed === 'erase' ? null : 'erase'; sel = -1; fx('tap'); render(); }
        break;
      case 'notes': notesMode = !notesMode; fx('toggle'); render(); break;
      case 'auto': fillCandidates(); break;
      case 'hint': onHintTool(); break;
      case 'check': check(); break;
    }
  }

  // Board gestures: tap, swipe-to-fill, long-press-to-write (notes mode)
  let drag = null;
  function cellAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const c = el && el.closest ? el.closest('#board .cell') : null;
    return c ? +c.dataset.i : -1;
  }
  // Digit mode: nothing happens on touch-down. Release without moving = tap; moving into another cell = swipe
  // (the start cell is then treated like every other swiped cell); holding = long-press (notes mode).
  // The digit/tool is frozen at touch-down, so auto-advance can't change it mid-swipe.
  let lastTap = null;   // {i, up, h}: for double-tap = write digit
  boardEl.addEventListener('pointerdown', (e) => {
    const i = cellAt(e.clientX, e.clientY);
    if (i < 0 || !playable()) return;
    e.preventDefault();
    try { boardEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (hint) { hint = null; drag = null; render(); return; }      // first tap only closes an open hint
    if (settings.inputMode === 'cell') { drag = null; onCell(i); return; }
    const cw = cells[i].el.getBoundingClientRect().width;
    drag = {
      start: i, last: i, moved: false, fired: false, down: performance.now(), x0: e.clientX, y0: e.clientY, minTravel: cw * 0.45,
      digit: typeof armed === 'number' ? armed : null, erase: armed === 'erase', notes: notesMode,
      rec: null, timer: 0, noteAdd: null, placed: [],
    };
    if (drag.notes && drag.digit && settings.longPress) {
      const d0 = drag;
      d0.timer = setTimeout(() => { if (drag === d0 && !d0.moved) { d0.fired = true; lastTap = null; writeDigit(i, d0.digit); } }, settings.longPressMs);
    }
  });
  function swipeCommit(changes, kind) {
    const merge = drag.rec != null && drag.rec === game.history.length - 1;
    if (commit(changes, { kind, merge }) && game && !game.done) drag.rec = game.history.length - 1;
  }
  function swipeApply(i) {
    if (!playable()) return;
    if (drag.erase) {
      if (!given(i) && (game.values[i] || game.notes[i])) swipeCommit([[i, 0, 0]], 'erase');
    } else if (drag.digit && drag.notes) {
      const b = bit(drag.digit);
      if (drag.noteAdd == null) {
        const st = drag.start;
        drag.noteAdd = !(!game.values[st] && game.notes[st] & b); // start cell has the note -> the swipe removes
      }
      if (game.values[i] || given(i)) return;
      const n = drag.noteAdd ? game.notes[i] | b : game.notes[i] & ~b;
      if (n !== game.notes[i]) swipeCommit([[i, 0, n]], 'note');
    } else if (drag.digit) {
      if (!game.values[i] && !given(i) && digitCount(drag.digit) < 9) {
        swipeCommit(placeChanges(i, drag.digit), 'place');
        drag && drag.placed.push(i);
      }
    }
  }
  boardEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const i = cellAt(e.clientX, e.clientY);
    if (i < 0 || i === drag.last) return;
    if (!settings.swipe) return;                                   // swipe off: any drift is still a tap
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < drag.minTravel) return; // finger wobble over a border
    const first = !drag.moved;
    drag.last = i; drag.moved = true;
    clearTimeout(drag.timer);
    if (drag.fired || !settings.swipe || !playable()) return;
    if (first) swipeApply(drag.start);
    if (drag) swipeApply(i);
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    clearTimeout(d.timer);
    if (!game || game.done) return;
    if (d.fired) return;
    if (d.moved) { sel = d.last; maybeAutoAdvance(d.placed); save(); render(); return; }
    if (e.type === 'pointercancel') return;                         // an interrupted touch is not a tap
    const now = performance.now();
    if (d.notes && d.digit && settings.longPress && lastTap && lastTap.i === d.start && d.down - lastTap.up < 300) {
      // second tap of a double-tap: drop the first tap's note toggle, then write the digit
      if (lastTap.h != null && game.history.length - 1 === lastTap.h) {
        const rec = game.history.pop();
        for (let k = rec.length - 1; k >= 0; k--) { const [j, v, n] = rec[k]; game.values[j] = v; game.notes[j] = n; }
      }
      lastTap = null;
      writeDigit(d.start, d.digit);
      return;
    }
    const h0 = game.history.length;
    onCell(d.start);
    lastTap = { i: d.start, up: now, h: game && game.history.length > h0 ? game.history.length - 1 : null };
  };
  boardEl.addEventListener('pointerup', endDrag);
  boardEl.addEventListener('pointercancel', endDrag);

  function fillCandidates() {
    const c = trueCands();
    const ch = [];
    for (let i = 0; i < 81; i++) if (!game.values[i]) ch.push([i, 0, c[i]]);
    markAssisted();
    if (commit(ch, { kind: 'note' })) status('candidates filled'); else { status('candidates already complete'); render(); }
  }
  function check() {
    markAssisted();
    checkMarks = new Set();
    for (let i = 0; i < 81; i++) if (game.values[i] && !given(i) && game.values[i] !== sol(i)) checkMarks.add(i);
    if (checkMarks.size) { status(`${checkMarks.size} wrong digit${checkMarks.size > 1 ? 's' : ''}`, 'bad'); fx('error'); }
    else { status('no mistakes so far'); fx('tap'); }
    render();
  }

  /* ================= hints (ignore the player's notes) ================= */
  function computeHint() {
    const wrong = [];
    for (let i = 0; i < 81; i++) if (game.values[i] && game.values[i] !== sol(i)) wrong.push(i);
    if (wrong.length) {
      return {
        tech: 'Mistake', cells: wrong, units: [], placements: [], elims: [], direct: true,
        text: `${wrong.map(SD.rc).join(', ')} ${wrong.length > 1 ? 'are' : 'is'} wrong. Apply clears ${wrong.length > 1 ? 'them' : 'it'}.`,
        apply: () => commit(wrong.map((i) => [i, 0, 0]), { kind: 'erase' }),
      };
    }
    const s = SD.initState(game.values);
    for (let i = 0; i < 81; i++) s.c[i] &= ~game.proven[i];
    let step = null, skipped = 0;
    for (let guard = 0; guard < 300; guard++) {
      step = SD.findStep(s);
      if (!step || step.placements.length) break;
      // Already reflected in the player's notes: every target cell has notes and none of them still shows the digit.
      const done = step.elims.every(([i, d]) => game.notes[i] && !(game.notes[i] & bit(d)));
      if (!done) break;
      for (const [i, d] of step.elims) { game.proven[i] |= bit(d); s.c[i] &= ~bit(d); }
      skipped++;
      step = null;
    }
    save();
    if (!step) {
      let best = -1;
      for (let i = 0; i < 81; i++) if (!game.values[i] && (best < 0 || POP[s.c[i]] < POP[s.c[best]])) best = i;
      step = {
        tech: 'Reveal', cells: [best], units: [], placements: [[best, sol(best)]], elims: [], direct: true,
        text: `None of my techniques find a step from here, so here is a cell: ${SD.rc(best)} = ${sol(best)}.`,
      };
    }
    if (skipped && step.tech !== 'Reveal') step.text += ` (Skipped ${skipped} earlier step${skipped > 1 ? 's' : ''} your notes already cover.)`;
    step.cands = s.c;
    step.apply = () => {
      const notes = new Map();
      for (const [i, d] of step.elims) {
        game.proven[i] |= bit(d);
        const n = notes.has(i) ? notes.get(i) : game.notes[i];
        if (n & bit(d)) notes.set(i, n & ~bit(d));
      }
      const ch = [...notes].map(([i, n]) => [i, 0, n]);
      for (const [i, d] of step.placements) ch.push(...placeChanges(i, d));
      const changed = commit(ch, { kind: step.placements.length ? 'place' : 'note' });
      if (!changed) {
        status(`${step.elims.length} candidate${step.elims.length > 1 ? 's' : ''} ruled out`);
        save(); render();
      }
    };
    return step;
  }
  const hintRegion = (st) => (st.units && st.units.length ? st.units.map(SD.UNIT_NAME).join(' and ') : st.cells.length ? `the area around ${SD.rc(st.cells[0])}` : 'the board');
  function onHintTool() {
    if (!hint) {
      const step = computeHint();
      markAssisted();
      hint = { step, stage: settings.hintMode === 'full' || step.direct ? 3 : 1 };
      fx('tap');
    } else if (hint.stage < 3) { hint.stage++; fx('tap'); }
    else hint = null;
    render();
  }
  $('#hint-more').addEventListener('click', () => { if (hint && hint.stage < 3) { hint.stage++; fx('tap'); render(); } });
  $('#hint-apply').addEventListener('click', () => { if (hint) { const h = hint.step; hint = null; h.apply(); } });
  $('#hint-close').addEventListener('click', () => { hint = null; render(); });

  /* ================= render ================= */
  function render() {
    const has = !!game;
    $('#lbl-level').textContent = has ? LEVELS[game.level].toLowerCase() : pendingNew ? 'generating…' : '—';
    $('#lbl-assist').hidden = !(has && game.assisted);
    $('#btn-timer').classList.toggle('paused', paused);
    $('#paused').hidden = !paused;
    if (!has) {
      cells.forEach((c, i) => { c.el.className = baseCls(i); c.v.textContent = ''; c.ns.forEach((s) => { s.textContent = ''; s.className = ''; }); });
      return;
    }
    const V = game.values;
    const cellMode = settings.inputMode === 'cell';
    const hd = cellMode ? (sel >= 0 ? V[sel] : 0) : typeof armed === 'number' ? armed : 0;
    const err = new Set(checkMarks);
    if (settings.mistakes === 'conflicts') {
      for (const u of UNITS) {
        const seen = {};
        for (const i of u) if (V[i]) (seen[V[i]] = seen[V[i]] || []).push(i);
        for (const k in seen) if (seen[k].length > 1) seen[k].forEach((i) => { if (!given(i)) err.add(i); });
      }
    } else if (settings.mistakes === 'immediate') {
      for (let i = 0; i < 81; i++) if (V[i] && V[i] !== sol(i)) err.add(i);
    }
    const tc = settings.hlPossible || settings.hlBivalue ? trueCands() : null;
    const dc = settings.hlPossible && hd ? (tc || trueCands()) : null;

    const H = hint ? hint.step : null, stage = hint ? hint.stage : 0;
    const hUnit = new Set(), hCell = new Set(), hPlace = new Set(), hElim = new Map();
    if (H) {
      for (const u of H.units || []) for (const i of UNITS[u]) hUnit.add(i);
      if (!(H.units || []).length && stage === 1 && H.cells.length) for (const i of UNITS[18 + BOX[H.cells[0]]]) hUnit.add(i);
      if (stage >= 2) {
        for (const i of H.cells) hCell.add(i);
        for (const [i, d] of H.elims) hElim.set(i, (hElim.get(i) || 0) | bit(d));
      }
      if (stage >= 3) for (const [i] of H.placements) hPlace.add(i);
    }
    const showSel = sel >= 0 && !H && !paused;
    const counts = new Array(10).fill(0);

    for (let i = 0; i < 81; i++) {
      const c = cells[i];
      const v = V[i];
      if (v) counts[v]++;
      let cls = baseCls(i);
      if (v) cls += given(i) ? ' given' : ' user';
      if (H) {
        if (hUnit.has(i)) cls += ' h-unit';
        if (hCell.has(i)) cls += H.colors ? (H.colors[1].includes(i) ? ' h-cb' : ' h-ca') : ' h-cell';
        if (hPlace.has(i)) cls += ' h-place';
      } else {
        if (showSel && settings.hlPeers && (ROW[i] === ROW[sel] || COL[i] === COL[sel] || BOX[i] === BOX[sel])) cls += ' peer';
        if (settings.hlSame && hd && v === hd) cls += ' same';
        if (showSel && i === sel) cls += ' sel';
        if (dc && !v && !(dc[i] & bit(hd))) cls += ' dim';
        if (dc && v && v !== hd) cls += ' dim';
        if (settings.hlBivalue && tc && !v && POP[tc[i]] === 2) cls += ' biv';
      }
      if (err.has(i)) cls += ' err';
      if (flashCells.has(i)) cls += ' flash';
      if (c.el.className !== cls) c.el.className = cls;
      c.v.textContent = v || '';
      let nm = v ? 0 : game.notes[i];
      const em = hElim.get(i) || 0;
      if (!v && !nm && H && stage >= 2 && H.cands && (em || hCell.has(i))) nm = H.cands[i];
      for (let d = 1; d <= 9; d++) {
        const s = c.ns[d - 1];
        const on = nm & bit(d);
        s.textContent = on ? d : '';
        const key = H && stage >= 2 && hCell.has(i) && !H.placements.length && (!H.hl || H.hl & bit(d));
        s.className = !on ? '' : em & bit(d) ? 'ne' : key ? 'nk' : !H && settings.hlSame && hd === d ? 'nh' : '';
      }
    }
    let visible = 0;
    for (let d = 1; d <= 9; d++) {
      const b = padBtns[d];
      const done = counts[d] >= 9;
      b.classList.toggle('armed', !cellMode && armed === d);
      b.classList.toggle('notes-on', !cellMode && armed === d && notesMode);
      b.classList.toggle('done', done);
      b.hidden = done && settings.padCounts === 'hide';
      if (!b.hidden) visible++;
      b.querySelector('.n').textContent = done ? '✓' : 9 - counts[d];
    }
    padEl.style.setProperty('--pad-n', Math.max(visible, 1));
    toolBtn.undo.disabled = !game.history.length;
    toolBtn.redo.disabled = !game.future.length;
    toolBtn.erase.classList.toggle('on', armed === 'erase' && !cellMode);
    toolBtn.notes.classList.toggle('on', notesMode);
    toolBtn.hint.classList.toggle('on', !!H);

    $('#hint').hidden = !H;
    if (H) {
      $('#hint-tech').textContent = stage >= 1 && !H.direct && stage < 3 ? 'hint' : H.tech;
      $('#hint-stage').textContent = H.direct ? '' : `${stage}/3`;
      let txt;
      if (stage === 1) txt = `There is a ${H.tech.toLowerCase()} to find. Look at ${hintRegion(H)}.`;
      else if (stage === 2) txt = `${H.tech}: the pattern is highlighted${H.elims.length ? '. Red struck-through candidates can be removed' : ''}${H.placements.length ? '. It places a digit' : ''}.`;
      else txt = H.text;
      $('#hint-text').textContent = txt;
      $('#hint-more').hidden = stage >= 3;
      $('#hint-apply').hidden = stage < 3;
    }
  }

  /* ================= settings preview ================= */
  const previewEl = $('#preview');
  const pv = [];
  for (let i = 0; i < 27; i++) pv.push(makeCell(i, previewEl));
  const PV_VALUES = [5, 0, 4, 0, 7, 0, 0, 1, 9, 0, 6, 0, 3, 8, 0, 4, 0, 0, 2, 0, 0, 0, 9, 1, 0, 0, 6];
  const PV_GIVEN = [1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1];
  const PV_NOTES = { 1: [1, 4, 8], 3: [2, 4, 6], 5: [3, 6], 6: [2, 3, 8], 9: [1, 4, 7, 8], 11: [1, 7], 14: [2, 5], 16: [2, 5, 7], 17: [2, 7], 19: [3, 4, 5, 7], 20: [1, 3], 21: [4, 5], 24: [3, 5, 7], 25: [3, 4, 5, 7] };
  function renderPreview() {
    const hd = 4, psel = 19;
    for (let i = 0; i < 27; i++) {
      const c = pv[i];
      let cls = baseCls(i) + (ROW[i] === 2 ? ' r2' : '');
      const v = PV_VALUES[i];
      if (v) cls += PV_GIVEN[i] ? ' given' : ' user';
      if (settings.hlPeers && (ROW[i] === ROW[psel] || COL[i] === COL[psel] || BOX[i] === BOX[psel])) cls += ' peer';
      if (settings.hlSame && v === hd) cls += ' same';
      if (i === psel) cls += ' sel';
      if (i === 13) cls += ' err';
      if (settings.hlBivalue && PV_NOTES[i] && PV_NOTES[i].length === 2) cls += ' biv';
      c.el.className = cls;
      c.v.textContent = v || '';
      const ns = PV_NOTES[i] || [];
      for (let d = 1; d <= 9; d++) {
        const on = !v && ns.includes(d);
        c.ns[d - 1].textContent = on ? d : '';
        c.ns[d - 1].className = on && settings.hlSame && d === hd ? 'nh' : '';
      }
    }
  }

  /* ================= dialogs ================= */
  function closeDialogs() { $$('dialog[open]').forEach((d) => d.close()); syncClock(); }
  function open(id) { closeDialogs(); $(id).showModal(); syncClock(); }
  $$('dialog').forEach((d) => {
    d.addEventListener('close', () => setTimeout(syncClock));
    d.addEventListener('click', (e) => { if (e.target === d && !d.classList.contains('full')) d.close(); });
  });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $$('nav.tabs').forEach((nav) => {
    const dlg = nav.closest('dialog');
    nav.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      nav.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      dlg.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      if (nav.dataset.tabs === 'settings') $('#preview-wrap').hidden = !['look', 'assists'].includes(b.dataset.tab);
      if (nav.dataset.tabs === 'stats') renderStats();
      dlg.querySelector('.full-body').scrollTop = 0;
    });
  });

  function openMenu() { $('#resume-row').hidden = !(game && !game.done); open('#dlg-menu'); }
  $('#btn-menu').addEventListener('click', openMenu);
  $$('[data-new]').forEach((b) => b.addEventListener('click', () => {
    const level = +b.dataset.new;
    if (inProgress()) confirmBox('Abandon the current game? It will reset your streak for that level.', () => newGame(level));
    else newGame(level);
  }));
  function confirmBox(text, yes) {
    $('#confirm-text').textContent = text;
    $('#confirm-yes').onclick = () => { $('#dlg-confirm').close(); yes(); };
    open('#dlg-confirm');
  }
  $('#btn-timer').addEventListener('click', () => { if (!game || game.done) return; paused = !paused; fx('tap'); syncClock(); render(); });
  $('#paused').addEventListener('click', () => { paused = false; syncClock(); render(); });
  $('#win-again').addEventListener('click', () => newGame(game.level));
  $('#win-menu').addEventListener('click', openMenu);

  /* ---------- settings UI ---------- */
  function fmtVal(k) {
    const v = settings[k];
    if (k === 'padH' || k === 'toolH') return v > 0 ? v + 'px' : 'auto';
    if (k === 'longPressMs') return v + ' ms';
    return v + '%';
  }
  function buildSegs() {
    $$('.seg[data-set]').forEach((seg) => {
      if (seg.childElementCount) return;
      for (const pair of seg.dataset.opts.split(',')) {
        const [val, label] = pair.split(':');
        const b = document.createElement('button');
        b.textContent = label;
        b.dataset.val = val;
        b.addEventListener('click', () => {
          settings[seg.dataset.set] = val;
          if (seg.dataset.set === 'preset') settings.custom[themeMode()] = {};
          if (seg.dataset.set === 'inputMode') { armed = null; sel = -1; }
          settingsChanged();
          if (seg.dataset.set === 'soundStyle' || seg.dataset.set === 'haptics') fx('place');
        });
        seg.appendChild(b);
      }
    });
  }
  function syncSettingsUI() {
    $$('.seg[data-set]').forEach((seg) => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.val === String(settings[seg.dataset.set]))));
    $$('input[type=checkbox][data-set]').forEach((el) => { el.checked = !!settings[el.dataset.set]; });
    $$('input[type=range][data-set]').forEach((el) => { el.value = settings[el.dataset.set]; });
    $$('[data-val]').forEach((el) => { if (el.tagName === 'B') el.textContent = fmtVal(el.dataset.val); });
    buildPickers();
  }
  $$('input[type=checkbox][data-set]').forEach((el) => el.addEventListener('change', () => {
    settings[el.dataset.set] = el.checked;
    settingsChanged();
    if (el.dataset.set === 'sound' && el.checked) sfx('place');
  }));
  $$('input[type=range][data-set]').forEach((el) => {
    el.addEventListener('input', () => { settings[el.dataset.set] = +el.value; settingsChanged(); });
    if (el.dataset.set === 'volume') el.addEventListener('change', () => sfx('place'));
  });
  function buildPickers() {
    const { p, mode } = palette();
    $('#color-mode-note').textContent = `· ${mode} mode`;
    const host = $('#pickers');
    host.innerHTML = '';
    for (const [key, label] of PICKERS) {
      const cur = p[key];
      const custom = settings.custom[mode][key];
      const wrap = document.createElement('div');
      wrap.className = 'picker';
      wrap.innerHTML = `<div class="picker-head"><span><span class="cur" style="background:${cur}"></span>${label} <span class="fine">${cur}</span></span>${custom ? '<button data-reset>reset</button>' : ''}</div><div class="swatches"></div>`;
      const sw = wrap.querySelector('.swatches');
      for (const hex of SWATCHES[mode][key]) {
        const b = document.createElement('button');
        b.style.background = hex;
        b.setAttribute('aria-label', hex);
        if (hex.toLowerCase() === cur.toLowerCase()) b.classList.add('on');
        b.addEventListener('click', () => setColor(mode, key, hex));
        sw.appendChild(b);
      }
      const lab = document.createElement('label');
      lab.innerHTML = `<span>+</span><input type="color" value="${cur}" aria-label="custom ${label}">`;
      lab.querySelector('input').addEventListener('input', (e) => setColor(mode, key, e.target.value, true));
      lab.querySelector('input').addEventListener('change', () => buildPickers());
      sw.appendChild(lab);
      const r = wrap.querySelector('[data-reset]');
      if (r) r.addEventListener('click', () => { delete settings.custom[mode][key]; settingsChanged(); });
      host.appendChild(wrap);
    }
  }
  function setColor(mode, key, hex, live) {
    settings.custom[mode][key] = hex;
    saveSettings();
    applyTheme();
    if (!live) buildPickers();
  }
  function settingsChanged() {
    saveSettings();
    if (game && !game.done && settings.mistakes === 'immediate') markAssisted();
    applyAll();
    syncSettingsUI();
  }
  function applyAll() {
    applyTheme();
    const st = document.documentElement.style;
    st.setProperty('--ds', settings.digitSize / 100);
    st.setProperty('--ns', settings.noteSize / 100);
    document.body.classList.remove('pos-top', 'pos-center', 'pos-bottom');
    document.body.classList.add('pos-' + settings.boardPos);
    layout();
    render();
    renderPreview();
    updateWake();
  }
  $('#open-settings').addEventListener('click', () => { buildSegs(); syncSettingsUI(); renderPreview(); open('#dlg-settings'); });
  $('#reset-stats').addEventListener('click', () => confirmBox('Reset all stats and the game history?', () => {
    for (const l of [1, 2, 3, 4]) stats[l] = blankStats();
    history = [];
    store.set('stats', stats); store.set('history', history);
    status('stats reset');
  }));
  $('#reset-settings').addEventListener('click', () => confirmBox('Reset every setting, including colors, to the defaults?', () => {
    const fresh = JSON.parse(JSON.stringify(DEFAULTS));
    for (const k of Object.keys(settings)) delete settings[k];
    Object.assign(settings, fresh);
    settingsChanged();
    status('settings reset');
  }));
  $('#about').textContent = `version ${APP_VERSION} · puzzles in bank: ${'…'}`;

  /* ---------- stats + charts ---------- */
  const TECH_ORDER = ['Hidden single', 'Naked single', 'Pointing', 'Box/line reduction', 'Naked pair', 'Hidden pair', 'Naked triple', 'Hidden triple', 'X-Wing', 'Naked quad', 'Hidden quad', 'Swordfish', 'XY-Wing', 'XYZ-Wing', 'Simple coloring'];
  let timesLevel = null, techsLevel = 0;
  function levelSeg(host, cur, withAll, onPick) {
    host.innerHTML = '';
    const opts = (withAll ? [0] : []).concat([1, 2, 3, 4]);
    for (const l of opts) {
      const b = document.createElement('button');
      b.textContent = l ? LEVELS[l].toLowerCase() : 'all';
      b.classList.toggle('on', l === cur);
      b.addEventListener('click', () => onPick(l));
      host.appendChild(b);
    }
  }
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  function renderStats() {
    // summary
    const rows = [1, 2, 3, 4].map((l) => {
      const s = stats[l];
      const avg = s.clean ? fmt(s.cleanTotal / s.clean) : '—';
      return `<tr><td>${LEVELS[l].toLowerCase()}</td><td>${s.started}</td><td>${s.won}</td><td>${s.best != null ? fmt(s.best) : '—'}</td><td>${avg}</td><td>${s.streak}/${s.bestStreak}</td></tr>`;
    });
    $('#stats-table').innerHTML = '<tr><th>level</th><th>played</th><th>won</th><th>best</th><th>avg</th><th>streak</th></tr>' + rows.join('');

    // times
    if (timesLevel == null) {
      const byL = [1, 2, 3, 4].map((l) => history.filter((h) => h.l === l).length);
      timesLevel = byL.some((n) => n) ? byL.indexOf(Math.max(...byL)) + 1 : 1;
    }
    levelSeg($('#times-level'), timesLevel, false, (l) => { timesLevel = l; renderStats(); });
    drawTimes();
    // techniques
    levelSeg($('#techs-level'), techsLevel, true, (l) => { techsLevel = l; renderStats(); });
    drawTechs();
    drawCalendar();
  }
  function drawTimes() {
    const host = $('#times-chart');
    const data = history.filter((h) => h.l === timesLevel);
    const W = 360, Hh = 210, L = 44, R = 10, T = 22, B = 26;
    if (!data.length) {
      host.innerHTML = `<svg viewBox="0 0 ${W} 80"><text class="empty" x="${W / 2}" y="40" text-anchor="middle">no ${LEVELS[timesLevel].toLowerCase()} solves yet</text></svg>`;
      $('#times-table').innerHTML = '';
      $('#times-readout').textContent = '';
      return;
    }
    const mins = data.map((h) => h.t / 60000);
    const maxY = Math.max(1, ...mins) * 1.1;
    const n = data.length;
    const x = (k) => (n === 1 ? L + (W - L - R) / 2 : L + (k / (n - 1)) * (W - L - R));
    const y = (m) => T + (1 - m / maxY) * (Hh - T - B);
    const { p } = palette();
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Solve times">`;
    const ticks = 4;
    for (let k = 0; k <= ticks; k++) {
      const v = (maxY / ticks) * k, yy = y(v);
      s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${p.line}" stroke-width="1"/>`;
      s += `<text x="${L - 6}" y="${yy + 3}" text-anchor="end">${fmt(v * 60000)}</text>`;
    }
    s += `<text x="${L}" y="${Hh - 6}">#1</text><text x="${W - R}" y="${Hh - 6}" text-anchor="end">#${n}</text>`;
    // rolling average of 5
    const avg = mins.map((_, k) => { const w = mins.slice(Math.max(0, k - 4), k + 1); return w.reduce((a, b) => a + b, 0) / w.length; });
    if (n > 1) s += `<polyline fill="none" stroke="${p.text}" stroke-opacity=".55" stroke-width="2" stroke-linejoin="round" points="${avg.map((v, k) => `${x(k)},${y(v)}`).join(' ')}"/>`;
    data.forEach((h, k) => {
      const fill = h.a ? p.panel : p.accent;
      s += `<circle cx="${x(k)}" cy="${y(mins[k])}" r="4.5" fill="${fill}" stroke="${h.a ? p.accent : p.bg}" stroke-width="${h.a ? 1.5 : 2}"/>`;
      s += `<circle class="hit" data-k="${k}" cx="${x(k)}" cy="${y(mins[k])}" r="12" fill="transparent"/>`;
    });
    // legend
    s += `<circle cx="${L + 4}" cy="8" r="4" fill="${p.accent}"/><text class="lbl" x="${L + 12}" y="11">clean</text>`;
    s += `<circle cx="${L + 70}" cy="8" r="4" fill="${p.panel}" stroke="${p.accent}" stroke-width="1.5"/><text class="lbl" x="${L + 78}" y="11">assisted</text>`;
    s += `<line x1="${L + 150}" x2="${L + 168}" y1="8" y2="8" stroke="${p.text}" stroke-opacity=".55" stroke-width="2"/><text class="lbl" x="${L + 174}" y="11">avg of last 5</text>`;
    s += '</svg>';
    host.innerHTML = s;
    host.querySelectorAll('.hit').forEach((c) => c.addEventListener('click', () => {
      const h = data[+c.dataset.k];
      $('#times-readout').textContent = `#${+c.dataset.k + 1} · ${fmtDate(h.d)} · ${fmt(h.t)}${h.a ? ' · assisted' : ''}`;
    }));
    $('#times-readout').textContent = 'tap a dot';
    const last = data.slice(-10).reverse();
    $('#times-table').innerHTML = '<tr><th>last solves</th><th>time</th><th>mode</th></tr>' +
      last.map((h) => `<tr><td>${fmtDate(h.d)}</td><td>${fmt(h.t)}</td><td>${h.a ? 'assisted' : 'clean'}</td></tr>`).join('');
  }
  function drawTechs() {
    const host = $('#techs-chart');
    const data = history.filter((h) => !techsLevel || h.l === techsLevel);
    const counts = {};
    for (const h of data) for (const t of h.k || []) counts[t] = (counts[t] || 0) + 1;
    const names = TECH_ORDER.filter((t) => counts[t]);
    const W = 360, rowH = 24, L = 132, R = 34;
    if (!names.length) {
      host.innerHTML = `<svg viewBox="0 0 ${W} 60"><text class="empty" x="${W / 2}" y="30" text-anchor="middle">no solves yet</text></svg>`;
      return;
    }
    const max = Math.max(...names.map((t) => counts[t]));
    const { p } = palette();
    let s = `<svg viewBox="0 0 ${W} ${names.length * rowH + 4}" role="img" aria-label="Techniques used">`;
    names.forEach((t, k) => {
      const yy = k * rowH + 4, w = Math.max(3, (counts[t] / max) * (W - L - R));
      s += `<text class="lbl" x="${L - 8}" y="${yy + 13}" text-anchor="end">${esc(t.toLowerCase())}</text>`;
      s += `<rect x="${L}" y="${yy + 3}" width="${w}" height="14" rx="4" fill="${p.accent}"/>`;
      s += `<text x="${L + w + 6}" y="${yy + 14}">${counts[t]}</text>`;
    });
    host.innerHTML = s + '</svg>';
  }
  function drawCalendar() {
    const host = $('#cal-chart');
    const weeks = 20, cs = 14, gap = 3, L = 24, T = 16;
    const key = (dt) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dow = (today.getDay() + 6) % 7; // Monday = 0
    const back = dow + (weeks - 1) * 7;   // days from the first cell to today
    const per = {};
    for (const h of history) { const k = key(new Date(h.d)); per[k] = (per[k] || 0) + 1; }
    const { p } = palette();
    const shade = (n) => (n <= 0 ? p.panel2 : n === 1 ? rgba(p.accent, 0.35) : n === 2 ? rgba(p.accent, 0.6) : n <= 4 ? rgba(p.accent, 0.82) : p.accent);
    const W = L + weeks * (cs + gap), Hh = T + 7 * (cs + gap) + 22;
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Games per day">`;
    ['M', '', 'W', '', 'F', '', ''].forEach((t, r) => { if (t) s += `<text x="0" y="${T + r * (cs + gap) + 11}">${t}</text>`; });
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      for (let r = 0; r < 7; r++) {
        const off = w * 7 + r;
        if (off > back) continue;
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + off);
        if (r === 0 && d.getMonth() !== lastMonth) {
          lastMonth = d.getMonth();
          s += `<text x="${L + w * (cs + gap)}" y="10">${d.toLocaleDateString(undefined, { month: 'short' })}</text>`;
        }
        const n = per[key(d)] || 0;
        s += `<rect class="day" data-ts="${d.getTime()}" data-n="${n}" x="${L + w * (cs + gap)}" y="${T + r * (cs + gap)}" width="${cs}" height="${cs}" rx="3" fill="${shade(n)}"/>`;
      }
    }
    const ly = T + 7 * (cs + gap) + 8;
    s += `<text x="${W - 34 - 5 * (cs + gap) - 30}" y="${ly + 10}">less</text>`;
    [0, 1, 2, 3, 5].forEach((n, k) => { s += `<rect x="${W - 34 - (5 - k) * (cs + gap)}" y="${ly}" width="${cs}" height="${cs}" rx="3" fill="${shade(n)}"/>`; });
    s += `<text x="${W - 30}" y="${ly + 10}">more</text>`;
    host.innerHTML = s + '</svg>';
    host.querySelectorAll('.day').forEach((r) => r.addEventListener('click', () => {
      const n = +r.dataset.n;
      $('#cal-readout').textContent = `${fmtDate(+r.dataset.ts)}: ${n} game${n === 1 ? '' : 's'} solved`;
    }));
    $('#cal-readout').textContent = `${history.length} solve${history.length === 1 ? '' : 's'} in total · tap a day`;
  }
  $('#open-stats').addEventListener('click', () => { renderStats(); open('#dlg-stats'); });

  /* ================= keyboard (desktop) ================= */
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key >= '1' && e.key <= '9') onDigit(+e.key);
    else if (e.key === 'n') onTool('notes');
    else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) onTool(e.shiftKey ? 'redo' : 'undo');
    else if (e.key === 'Backspace' || e.key === 'Delete') onTool('erase');
    else if (e.key === 'h') onTool('hint');
  });

  /* ================= boot ================= */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) updateReady = true;
      hadController = true;
    });
  }
  (async () => {
    buildSegs();
    applyAll();
    await loadBank();
    if (bank) $('#about').textContent = `version ${APP_VERSION} · ${[1, 2, 3, 4].map((l) => bank[l].length).reduce((a, b) => a + b, 0)} puzzles in the bank, plus background generation`;
    if (game && game.done) { render(); openMenu(); }
    else if (game) { syncClock(); render(); status('game restored'); }
    else openMenu();
    setTimeout(startWorker, 1500);
  })();
})();
