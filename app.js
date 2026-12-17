/* Sudoku PWA — UI, game state, persistence. Engine lives in solver.js (global Sudoku). */
(() => {
  'use strict';
  const SD = self.Sudoku;
  const { PEERS, UNITS, ROW, COL, BOX, DIGITS, POP, ALL, LEVELS } = SD;
  const $ = (s) => document.querySelector(s);
  const bit = (d) => 1 << d;
  const POOL_TARGET = 8;

  /* ---------- storage ---------- */
  const store = {
    get(k, def) {
      try { const v = localStorage.getItem('sdk.' + k); return v == null ? def : JSON.parse(v); } catch { return def; }
    },
    set(k, v) { try { localStorage.setItem('sdk.' + k, JSON.stringify(v)); } catch { /* quota or private mode */ } },
  };

  const settings = Object.assign({ mistakes: 'request', theme: 'system', haptics: true, peers: true }, store.get('settings', {}));
  const blankStats = () => ({ started: 0, won: 0, clean: 0, best: null, cleanTotal: 0, streak: 0, bestStreak: 0 });
  const stats = Object.assign({ 1: blankStats(), 2: blankStats(), 3: blankStats(), 4: blankStats() }, store.get('stats', {}));
  const pool = Object.assign({ 1: [], 2: [], 3: [], 4: [] }, store.get('pool', {}));
  const bankPos = store.get('bankPos', {});
  let bank = null;

  /* ---------- UI state ---------- */
  let game = store.get('game', null);
  let armed = null;        // 1..9, 'erase' or null
  let notesMode = false;
  let sel = -1;
  let checkMarks = new Set();
  let hint = null;
  let paused = false;
  let runStart = null;     // performance.now() when the clock last started
  let pendingNew = null;   // level waiting for a puzzle from the worker

  /* ---------- theme ---------- */
  const mq = matchMedia('(prefers-color-scheme: light)');
  function applyTheme() {
    const t = settings.theme === 'system' ? (mq.matches ? 'light' : 'dark') : settings.theme;
    document.documentElement.dataset.theme = t;
  }
  mq.addEventListener?.('change', applyTheme);
  applyTheme();

  /* ---------- build DOM ---------- */
  const boardEl = $('#board');
  const cells = [];
  for (let i = 0; i < 81; i++) {
    const el = document.createElement('div');
    const r = ROW[i], c = COL[i];
    el.className = 'cell' + (c % 3 === 2 ? ' br' : '') + (r % 3 === 2 ? ' bb' : '') + (c === 8 ? ' c8' : '') + (r === 8 ? ' r8' : '');
    el.setAttribute('role', 'gridcell');
    const v = document.createElement('span');
    const n = document.createElement('div');
    n.className = 'notes';
    const ns = [];
    for (let d = 1; d <= 9; d++) { const s = document.createElement('span'); n.appendChild(s); ns.push(s); }
    el.append(v, n);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); onCell(i); });
    boardEl.appendChild(el);
    cells.push({ el, v, n, ns });
  }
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
  document.querySelectorAll('#tools button').forEach((b) => {
    toolBtn[b.dataset.tool] = b;
    b.addEventListener('click', () => onTool(b.dataset.tool));
  });

  /* ---------- status line ---------- */
  let statusTimer = 0;
  function status(msg, kind = 'flash') {
    $('#status-text').textContent = msg;
    const s = $('#status');
    s.className = kind;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { s.className = ''; }, 2500);
  }
  function buzz(p) { if (settings.haptics && navigator.vibrate) navigator.vibrate(p); }

  /* ---------- clock ---------- */
  function clockRunning() { return runStart != null; }
  function shouldRun() {
    return game && !game.done && !paused && document.visibilityState === 'visible' && !document.querySelector('dialog[open]');
  }
  function syncClock() {
    if (shouldRun() && !clockRunning()) runStart = performance.now();
    else if (!shouldRun() && clockRunning()) { game.elapsed += performance.now() - runStart; runStart = null; save(); }
  }
  const elapsed = () => (game ? game.elapsed + (clockRunning() ? performance.now() - runStart : 0) : 0);
  function fmt(ms) {
    const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  setInterval(() => { $('#btn-timer').textContent = fmt(elapsed()); }, 250);
  setInterval(() => { if (clockRunning()) save(); }, 5000);
  document.addEventListener('visibilitychange', syncClock);

  /* ---------- persistence ---------- */
  function save() {
    if (!game) return;
    const snapshot = Object.assign({}, game, { elapsed: elapsed() });
    store.set('game', snapshot);
  }

  /* ---------- puzzles: pool (worker-generated) -> bank -> worker on demand ---------- */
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
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }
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
  async function loadBank() {
    try { bank = await (await fetch('puzzles.json')).json(); } catch { bank = null; }
  }
  function nextPuzzle(level) {
    if (pool[level].length) { const p = pool[level].shift(); store.set('pool', pool); requestPuzzles(); return p; }
    return fromBank(level);
  }

  /* ---------- game lifecycle ---------- */
  function inProgress() { return game && !game.done && game.history.length > 0; }
  function newGame(level) {
    if (inProgress()) { const st = stats[game.level]; st.streak = 0; }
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
    const puzzle = SD.fromString(pstr);
    const solution = SD.solve(puzzle, 1).solution;
    game = {
      level, source, puzzle: pstr, solution: solution.join(''),
      values: puzzle.slice(), notes: new Array(81).fill(0),
      elapsed: 0, assisted: settings.mistakes === 'immediate', done: false,
      history: [], future: [], startedAt: Date.now(),
    };
    stats[level].started++;
    store.set('stats', stats);
    armed = null; notesMode = false; sel = -1; checkMarks.clear(); hint = null; paused = false;
    runStart = null;
    save();
    syncClock();
    render();
    status(`new ${LEVELS[level].toLowerCase()} puzzle · ${puzzle.filter(Boolean).length} clues`);
  }
  const given = (i) => game.puzzle[i] !== '0';
  const sol = (i) => +game.solution[i];

  /* ---------- edits with undo ---------- */
  function commit(changes) {
    // changes: [i, newValue, newNotes]
    const rec = [];
    for (const [i, v, n] of changes) {
      if (game.values[i] === v && game.notes[i] === n) continue;
      rec.push([i, game.values[i], game.notes[i], v, n]);
      game.values[i] = v; game.notes[i] = n;
    }
    if (!rec.length) return false;
    game.history.push(rec);
    game.future = [];
    if (settings.mistakes === 'immediate') markAssisted();
    afterChange();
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
    afterChange(true);
  }
  function redo() {
    const rec = game.future.pop();
    if (!rec) return;
    for (const [i, , , v, n] of rec) { game.values[i] = v; game.notes[i] = n; }
    game.history.push(rec);
    afterChange(true);
  }
  function afterChange(quiet) {
    checkMarks.clear();
    hint = null;
    if (!quiet) buzz(8);
    const full = game.values.every((v) => v);
    if (full) {
      if (game.values.every((v, i) => v === sol(i))) { win(); return; }
      if (settings.mistakes !== 'immediate') status('grid is full, but something is wrong', 'bad');
    }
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
    save();
    armed = null; sel = -1;
    render();
    buzz([30, 60, 30, 60, 80]);
    const lines = [
      `level     ${LEVELS[game.level].toLowerCase()}`,
      `time      ${fmt(t)}${record ? '  ← new best' : ''}`,
      `mode      ${game.assisted ? 'assisted (not ranked)' : 'clean'}`,
      `best      ${st.best != null ? fmt(st.best) : '—'}`,
      `streak    ${st.streak}`,
    ];
    $('#win-text').textContent = lines.join('\n');
    setTimeout(() => $('#dlg-win').showModal(), 350);
  }

  /* ---------- input ---------- */
  function onCell(i) {
    if (!game || game.done || paused) return;
    sel = i;
    if (hint) { hint = null; }
    const v = game.values[i];
    if (armed === 'erase') {
      if (!given(i) && (v || game.notes[i])) commit([[i, 0, 0]]);
      else render();
      return;
    }
    if (given(i)) { armed = v; render(); return; }
    if (typeof armed === 'number') {
      const d = armed;
      if (notesMode) {
        if (!v) commit([[i, 0, game.notes[i] ^ bit(d)]]);
        else { armed = v; render(); }
        return;
      }
      if (v === d) commit([[i, 0, 0]]);
      else commit(placeChanges(i, d));
      return;
    }
    if (v) armed = v;
    render();
  }
  function onDigit(d) {
    if (!game || game.done || paused) return;
    armed = armed === d ? null : d;
    buzz(4);
    render();
  }
  function onTool(t) {
    if (!game || game.done) return;
    if (paused) return;
    switch (t) {
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'erase': armed = armed === 'erase' ? null : 'erase'; render(); break;
      case 'notes': notesMode = !notesMode; render(); break;
      case 'auto': fillCandidates(); break;
      case 'hint': showHint(); break;
      case 'check': check(); break;
    }
  }

  function derived(values) { return SD.initState(values).c; }

  function fillCandidates() {
    const c = derived(game.values);
    const ch = [];
    for (let i = 0; i < 81; i++) {
      if (game.values[i]) continue;
      const n = game.notes[i] ? (game.notes[i] & c[i]) || c[i] : c[i];
      ch.push([i, 0, n]);
    }
    markAssisted();
    if (commit(ch)) status('candidates filled'); else { status('candidates already complete'); render(); }
  }

  function check() {
    markAssisted();
    checkMarks = new Set();
    for (let i = 0; i < 81; i++) if (game.values[i] && !given(i) && game.values[i] !== sol(i)) checkMarks.add(i);
    if (checkMarks.size) { status(`${checkMarks.size} wrong digit${checkMarks.size > 1 ? 's' : ''}`, 'bad'); buzz([20, 40, 20]); }
    else status('no mistakes so far');
    render();
  }

  /* ---------- hints ---------- */
  function computeHint() {
    const wrong = [];
    for (let i = 0; i < 81; i++) if (game.values[i] && game.values[i] !== sol(i)) wrong.push(i);
    if (wrong.length) {
      return {
        tech: 'Mistake', cells: wrong, units: [], placements: [], elims: [],
        text: `${wrong.map(SD.rc).join(', ')} ${wrong.length > 1 ? 'are' : 'is'} wrong. Apply clears ${wrong.length > 1 ? 'them' : 'it'}.`,
        apply: () => commit(wrong.map((i) => [i, 0, 0])),
      };
    }
    const c = derived(game.values);
    const badNotes = [];
    for (let i = 0; i < 81; i++) if (!game.values[i] && game.notes[i] && !(game.notes[i] & bit(sol(i)))) badNotes.push(i);
    if (badNotes.length) {
      return {
        tech: 'Note error', cells: badNotes, units: [], placements: [], elims: [],
        text: `Your notes in ${badNotes.map(SD.rc).join(', ')} rule out the correct digit. Apply resets ${badNotes.length > 1 ? 'those cells' : 'that cell'} to all valid candidates.`,
        apply: () => commit(badNotes.map((i) => [i, 0, c[i]])),
      };
    }
    const s = SD.initState(game.values);
    for (let i = 0; i < 81; i++) if (!s.v[i] && game.notes[i]) s.c[i] &= game.notes[i];
    let step = SD.findStep(s);
    if (!step) {
      let best = -1;
      for (let i = 0; i < 81; i++) if (!game.values[i] && (best < 0 || POP[s.c[i]] < POP[s.c[best]])) best = i;
      step = {
        tech: 'Reveal', cells: [best], units: [], placements: [[best, sol(best)]], elims: [],
        text: `None of my techniques find a step from here, so here is a cell: ${SD.rc(best)} = ${sol(best)}.`,
      };
    }
    step.cands = s.c;
    step.apply = () => {
      const ch = [];
      const touched = new Map();
      for (const [i, d] of step.elims) {
        const base = touched.has(i) ? touched.get(i) : game.notes[i] || s.c[i];
        touched.set(i, base & ~bit(d));
      }
      for (const [i, n] of touched) ch.push([i, 0, n]);
      for (const [i, d] of step.placements) ch.push(...placeChanges(i, d));
      // placements win over note edits on the same cell
      const final = new Map();
      for (const x of ch) {
        const prev = final.get(x[0]);
        if (prev && prev[1] && !x[1]) continue;
        final.set(x[0], x);
      }
      return commit([...final.values()]);
    };
    return step;
  }
  function showHint() {
    if (hint) { hint = null; render(); return; }
    hint = computeHint();
    markAssisted();
    if (hint.placements.length === 1) armed = null;
    render();
  }
  $('#hint-apply').addEventListener('click', () => { if (hint) { const h = hint; hint = null; h.apply(); render(); } });
  $('#hint-close').addEventListener('click', () => { hint = null; render(); });

  /* ---------- render ---------- */
  function render() {
    const has = !!game;
    $('#lbl-level').textContent = has ? LEVELS[game.level].toLowerCase() : pendingNew ? 'generating…' : '—';
    $('#lbl-assist').hidden = !(has && game.assisted);
    $('#btn-timer').classList.toggle('paused', paused);
    $('#paused').hidden = !paused;

    if (!has) {
      cells.forEach((c) => { c.el.className = c.el.className.split(' ').filter((x) => ['cell', 'br', 'bb', 'c8', 'r8'].includes(x)).join(' '); c.v.textContent = ''; c.ns.forEach((s) => (s.textContent = '')); });
      return;
    }
    const V = game.values;
    const hd = typeof armed === 'number' ? armed : sel >= 0 && V[sel] ? V[sel] : 0;
    // error sets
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
    // hint highlight sets
    const hUnit = new Set(), hCell = new Set(), hPlace = new Map(), hElim = new Map();
    if (hint) {
      for (const u of hint.units) for (const i of UNITS[u]) hUnit.add(i);
      for (const i of hint.cells) hCell.add(i);
      for (const [i, d] of hint.placements) hPlace.set(i, d);
      for (const [i, d] of hint.elims) hElim.set(i, (hElim.get(i) || 0) | bit(d));
    }
    const hintCands = hint && hint.elims.length && hint.cands ? hint.cands : null;
    const counts = new Array(10).fill(0);

    for (let i = 0; i < 81; i++) {
      const c = cells[i];
      const v = V[i];
      if (v) counts[v]++;
      const cls = ['cell'];
      if (COL[i] % 3 === 2) cls.push('br');
      if (ROW[i] % 3 === 2) cls.push('bb');
      if (COL[i] === 8) cls.push('c8');
      if (ROW[i] === 8) cls.push('r8');
      if (v) cls.push(given(i) ? 'given' : 'user');
      if (hint) {
        if (hUnit.has(i)) cls.push('h-unit');
        if (hCell.has(i)) cls.push(hint.colors ? (hint.colors[1].includes(i) ? 'h-cb' : 'h-ca') : 'h-cell');
        if (hPlace.has(i)) cls.push('h-place');
      } else {
        if (settings.peers && sel >= 0 && !paused && (ROW[i] === ROW[sel] || COL[i] === COL[sel] || BOX[i] === BOX[sel])) cls.push('peer');
        if (hd && v === hd) cls.push('same');
        if (i === sel) cls.push('sel');
      }
      if (err.has(i)) cls.push('err');
      c.el.className = cls.join(' ');
      c.v.textContent = v || '';
      // notes
      let nm = v ? 0 : game.notes[i];
      const em = hElim.get(i) || 0;
      if (!v && !nm && hintCands && (em || hCell.has(i))) nm = hintCands[i]; // show candidates the hint reasons about
      for (let d = 1; d <= 9; d++) {
        const s = c.ns[d - 1];
        const on = nm & bit(d);
        s.textContent = on ? d : '';
        const key = hint && hCell.has(i) && !hint.placements.length && (!hint.hl || hint.hl & bit(d));
        s.className = !on ? '' : em & bit(d) ? 'ne' : key ? 'nk' : !hint && hd === d ? 'nh' : '';
      }
    }
    for (let d = 1; d <= 9; d++) {
      const b = padBtns[d];
      b.classList.toggle('armed', armed === d);
      b.classList.toggle('notes-on', armed === d && notesMode);
      b.classList.toggle('done', counts[d] >= 9);
      b.querySelector('.n').textContent = counts[d] >= 9 ? '✓' : 9 - counts[d];
    }
    toolBtn.undo.disabled = !game.history.length;
    toolBtn.redo.disabled = !game.future.length;
    toolBtn.erase.classList.toggle('on', armed === 'erase');
    toolBtn.notes.classList.toggle('on', notesMode);
    toolBtn.hint.classList.toggle('on', !!hint);

    const hp = $('#hint');
    hp.hidden = !hint;
    if (hint) {
      $('#hint-tech').textContent = hint.tech;
      $('#hint-text').textContent = hint.text;
    }
  }

  /* ---------- dialogs ---------- */
  function closeDialogs() { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); syncClock(); }
  function open(id) { closeDialogs(); $(id).showModal(); syncClock(); }
  document.querySelectorAll('dialog').forEach((d) => {
    d.addEventListener('close', () => setTimeout(syncClock));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // backdrop tap
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  function openMenu() {
    $('#resume-row').hidden = !(game && !game.done);
    open('#dlg-menu');
  }
  $('#btn-menu').addEventListener('click', openMenu);
  document.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', () => {
    const level = +b.dataset.new;
    if (inProgress()) confirmBox('Abandon the current game? It will reset your streak for that level.', () => newGame(level));
    else newGame(level);
  }));
  function confirmBox(text, yes) {
    $('#confirm-text').textContent = text;
    $('#confirm-yes').onclick = () => { $('#dlg-confirm').close(); yes(); };
    open('#dlg-confirm');
  }

  $('#btn-timer').addEventListener('click', () => {
    if (!game || game.done) return;
    paused = !paused;
    syncClock();
    render();
  });
  $('#paused').addEventListener('click', () => { paused = false; syncClock(); render(); });

  $('#open-stats').addEventListener('click', () => {
    const rows = [1, 2, 3, 4].map((l) => {
      const s = stats[l];
      const avg = s.clean ? fmt(s.cleanTotal / s.clean) : '—';
      return `<tr><td>${LEVELS[l].toLowerCase()}</td><td>${s.started}</td><td>${s.won}</td><td>${s.best != null ? fmt(s.best) : '—'}</td><td>${avg}</td><td>${s.streak}/${s.bestStreak}</td></tr>`;
    });
    $('#stats-table').innerHTML = '<tr><th>level</th><th>played</th><th>won</th><th>best</th><th>avg</th><th>streak</th></tr>' + rows.join('');
    open('#dlg-stats');
  });
  $('#open-settings').addEventListener('click', () => {
    $('#set-mistakes').value = settings.mistakes;
    $('#set-theme').value = settings.theme;
    $('#set-haptics').checked = settings.haptics;
    $('#set-peers').checked = settings.peers;
    open('#dlg-settings');
  });
  function saveSettings() {
    settings.mistakes = $('#set-mistakes').value;
    settings.theme = $('#set-theme').value;
    settings.haptics = $('#set-haptics').checked;
    settings.peers = $('#set-peers').checked;
    store.set('settings', settings);
    if (game && !game.done && settings.mistakes === 'immediate') markAssisted();
    applyTheme();
    render();
  }
  ['#set-mistakes', '#set-theme', '#set-haptics', '#set-peers'].forEach((s) => $(s).addEventListener('change', saveSettings));
  $('#reset-stats').addEventListener('click', () => confirmBox('Reset all stats?', () => {
    for (const l of [1, 2, 3, 4]) stats[l] = blankStats();
    store.set('stats', stats);
    status('stats reset');
  }));
  $('#win-again').addEventListener('click', () => newGame(game.level));
  $('#win-menu').addEventListener('click', openMenu);

  /* ---------- keyboard (desktop testing) ---------- */
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key >= '1' && e.key <= '9') onDigit(+e.key);
    else if (e.key === 'n') onTool('notes');
    else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) onTool(e.shiftKey ? 'redo' : 'undo');
    else if (e.key === 'Backspace' || e.key === 'Delete') onTool('erase');
    else if (e.key === 'h') onTool('hint');
  });

  /* ---------- boot ---------- */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) status('update installed — reopen the app to use it');
      hadController = true;
    });
  }

  (async () => {
    render();
    await loadBank();
    if (game && game.done) { render(); openMenu(); }
    else if (game) { syncClock(); render(); status('game restored'); }
    else openMenu();
    setTimeout(startWorker, 1500);
  })();
})();
