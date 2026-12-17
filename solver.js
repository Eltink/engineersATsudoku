/* Sudoku engine: brute-force solver, generator, and human-technique grader/hinter.
 * Works in the page, in a Web Worker (importScripts) and in Node (require).
 * Grid = array of 81 ints, 0 = empty. Candidate masks use bits 1..9. */
(function (root) {
  'use strict';

  const ALL = 0x3fe;
  const ROW = new Int8Array(81), COL = new Int8Array(81), BOX = new Int8Array(81);
  for (let i = 0; i < 81; i++) {
    ROW[i] = (i / 9) | 0;
    COL[i] = i % 9;
    BOX[i] = ((ROW[i] / 3) | 0) * 3 + ((COL[i] / 3) | 0);
  }
  // Units 0-8 rows, 9-17 columns, 18-26 boxes
  const UNITS = [];
  for (let r = 0; r < 9; r++) UNITS.push([...Array(9)].map((_, c) => r * 9 + c));
  for (let c = 0; c < 9; c++) UNITS.push([...Array(9)].map((_, r) => r * 9 + c));
  for (let b = 0; b < 9; b++) {
    const r0 = ((b / 3) | 0) * 3, c0 = (b % 3) * 3, u = [];
    for (let k = 0; k < 9; k++) u.push((r0 + ((k / 3) | 0)) * 9 + c0 + (k % 3));
    UNITS.push(u);
  }
  const PEERS = [];
  const SEES = new Uint8Array(81 * 81);
  for (let i = 0; i < 81; i++) {
    const p = [];
    for (let j = 0; j < 81; j++) {
      if (i !== j && (ROW[i] === ROW[j] || COL[i] === COL[j] || BOX[i] === BOX[j])) {
        p.push(j);
        SEES[i * 81 + j] = 1;
      }
    }
    PEERS.push(p);
  }
  const POP = new Uint8Array(1024);
  const DIGITS = [];
  for (let m = 0; m < 1024; m++) {
    let c = 0;
    const ds = [];
    for (let b = 0; b < 10; b++) if (m & (1 << b)) { c++; ds.push(b); }
    POP[m] = c;
    DIGITS.push(ds);
  }
  const sees = (a, b) => SEES[a * 81 + b] === 1;
  const lowDigit = (m) => 31 - Math.clz32(m & -m);
  const rc = (i) => `r${ROW[i] + 1}c${COL[i] + 1}`;
  const UNIT_NAME = (u) => (u < 9 ? `row ${u + 1}` : u < 18 ? `column ${u - 8}` : `box ${u - 17}`);

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---------- brute-force solver ---------- */
  function solve(grid, limit = 2, randomize = false) {
    const v = Int8Array.from(grid);
    const rowM = new Int16Array(9), colM = new Int16Array(9), boxM = new Int16Array(9);
    for (let i = 0; i < 81; i++) {
      const d = v[i];
      if (!d) continue;
      const b = 1 << d;
      if ((rowM[ROW[i]] | colM[COL[i]] | boxM[BOX[i]]) & b) return { count: 0, solution: null };
      rowM[ROW[i]] |= b; colM[COL[i]] |= b; boxM[BOX[i]] |= b;
    }
    let count = 0, solution = null;
    function rec() {
      let best = -1, bestMask = 0, bestN = 10;
      for (let i = 0; i < 81; i++) {
        if (v[i]) continue;
        const m = ALL & ~(rowM[ROW[i]] | colM[COL[i]] | boxM[BOX[i]]);
        const n = POP[m];
        if (n < bestN) { best = i; bestMask = m; bestN = n; if (n <= 1) break; }
      }
      if (best < 0) {
        count++;
        if (!solution) solution = Array.from(v);
        return count >= limit;
      }
      if (bestN === 0) return false;
      const ds = randomize ? shuffle(DIGITS[bestMask].slice()) : DIGITS[bestMask];
      const r = ROW[best], c = COL[best], x = BOX[best];
      for (const d of ds) {
        const b = 1 << d;
        v[best] = d; rowM[r] |= b; colM[c] |= b; boxM[x] |= b;
        if (rec()) return true;
        rowM[r] &= ~b; colM[c] &= ~b; boxM[x] &= ~b;
      }
      v[best] = 0;
      return false;
    }
    rec();
    return { count, solution };
  }

  const randomSolution = () => solve(new Array(81).fill(0), 1, true).solution;

  /* ---------- logical state ---------- */
  function initState(values) {
    const v = Int8Array.from(values);
    const c = new Uint16Array(81);
    for (let i = 0; i < 81; i++) {
      if (v[i]) continue;
      let m = ALL;
      for (const p of PEERS[i]) if (v[p]) m &= ~(1 << v[p]);
      c[i] = m;
    }
    return { v, c };
  }
  function place(s, i, d) {
    s.v[i] = d;
    s.c[i] = 0;
    const b = ~(1 << d);
    for (const p of PEERS[i]) s.c[p] &= b;
  }
  function applyStep(s, step) {
    for (const [i, d] of step.placements) place(s, i, d);
    for (const [i, d] of step.elims) s.c[i] &= ~(1 << d);
  }
  const mk = (tech, level, o) => Object.assign({ tech, level, placements: [], elims: [], cells: [], units: [] }, o);
  const digitList = (m) => DIGITS[m].join('/');

  function combos(arr, n, fn, start = 0, acc = []) {
    if (acc.length === n) return fn(acc);
    for (let k = start; k <= arr.length - (n - acc.length); k++) {
      acc.push(arr[k]);
      const r = combos(arr, n, fn, k + 1, acc);
      acc.pop();
      if (r) return r;
    }
    return null;
  }

  /* ---------- techniques ---------- */
  function hiddenSingle(s) {
    const order = [18, 19, 20, 21, 22, 23, 24, 25, 26, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    for (const u of order) {
      for (let d = 1; d <= 9; d++) {
        const b = 1 << d;
        let found = -1, n = 0;
        for (const i of UNITS[u]) if (s.c[i] & b) { n++; found = i; if (n > 1) break; }
        if (n === 1) {
          return mk('Hidden single', 1, {
            placements: [[found, d]], cells: [found], units: [u],
            text: `${d} fits in only one place in ${UNIT_NAME(u)}: ${rc(found)}.`,
          });
        }
      }
    }
    return null;
  }
  function nakedSingle(s) {
    for (let i = 0; i < 81; i++) {
      if (!s.v[i] && POP[s.c[i]] === 1) {
        const d = lowDigit(s.c[i]);
        return mk('Naked single', 1, {
          placements: [[i, d]], cells: [i],
          text: `${rc(i)} has only one candidate left: ${d}.`,
        });
      }
    }
    return null;
  }
  function pointing(s) {
    for (let bx = 0; bx < 9; bx++) {
      const u = 18 + bx;
      for (let d = 1; d <= 9; d++) {
        const b = 1 << d;
        const cells = UNITS[u].filter((i) => s.c[i] & b);
        if (cells.length < 2) continue;
        for (const [key, base, name] of [[ROW, 0, 'row'], [COL, 9, 'column']]) {
          if (cells.every((i) => key[i] === key[cells[0]])) {
            const line = base + key[cells[0]];
            const elims = UNITS[line].filter((i) => BOX[i] !== bx && s.c[i] & b).map((i) => [i, d]);
            if (elims.length) {
              return mk('Pointing', 2, {
                elims, cells, units: [u, line], hl: b,
                text: `In box ${bx + 1}, ${d} is confined to ${name} ${key[cells[0]] + 1}, so ${d} can be removed from the rest of that ${name}.`,
              });
            }
          }
        }
      }
    }
    for (let u = 0; u < 18; u++) {
      for (let d = 1; d <= 9; d++) {
        const b = 1 << d;
        const cells = UNITS[u].filter((i) => s.c[i] & b);
        if (cells.length < 2 || !cells.every((i) => BOX[i] === BOX[cells[0]])) continue;
        const bx = BOX[cells[0]];
        const elims = UNITS[18 + bx].filter((i) => !UNITS[u].includes(i) && s.c[i] & b).map((i) => [i, d]);
        if (elims.length) {
          return mk('Box/line reduction', 2, {
            elims, cells, units: [u, 18 + bx], hl: b,
            text: `In ${UNIT_NAME(u)}, ${d} only appears inside box ${bx + 1}, so ${d} can be removed from the rest of box ${bx + 1}.`,
          });
        }
      }
    }
    return null;
  }
  const SUBSET = ['', '', 'pair', 'triple', 'quad'];
  function nakedSubset(s, n, level) {
    for (let u = 0; u < 27; u++) {
      const cells = UNITS[u].filter((i) => !s.v[i] && POP[s.c[i]] >= 2 && POP[s.c[i]] <= n);
      if (cells.length < n) continue;
      const r = combos(cells, n, (combo) => {
        let m = 0;
        for (const i of combo) m |= s.c[i];
        if (POP[m] !== n) return null;
        const elims = [];
        for (const j of UNITS[u]) {
          if (s.v[j] || combo.includes(j)) continue;
          for (const d of DIGITS[s.c[j] & m]) elims.push([j, d]);
        }
        if (!elims.length) return null;
        return mk(`Naked ${SUBSET[n]}`, level, {
          elims, cells: combo.slice(), units: [u], hl: m,
          text: `${combo.map(rc).join(', ')} in ${UNIT_NAME(u)} can only hold ${digitList(m)} between them, so those digits can be removed from the other cells of ${UNIT_NAME(u)}.`,
        });
      });
      if (r) return r;
    }
    return null;
  }
  function hiddenSubset(s, n, level) {
    for (let u = 0; u < 27; u++) {
      const unit = UNITS[u];
      const pos = new Array(10).fill(0);
      for (let k = 0; k < 9; k++) for (const d of DIGITS[s.c[unit[k]]]) pos[d] |= 1 << k;
      const digits = [];
      for (let d = 1; d <= 9; d++) if (POP[pos[d]] >= 2 && POP[pos[d]] <= n) digits.push(d);
      if (digits.length < n) continue;
      const r = combos(digits, n, (ds) => {
        let pm = 0, dm = 0;
        for (const d of ds) { pm |= pos[d]; dm |= 1 << d; }
        if (POP[pm] !== n) return null;
        const cells = DIGITS[pm].map((k) => unit[k]);
        const elims = [];
        for (const i of cells) for (const d of DIGITS[s.c[i] & ~dm]) elims.push([i, d]);
        if (!elims.length) return null;
        return mk(`Hidden ${SUBSET[n]}`, level, {
          elims, cells, units: [u], hl: dm,
          text: `In ${UNIT_NAME(u)}, ${ds.join('/')} can only go in ${cells.map(rc).join(', ')}, so every other candidate can be removed from those cells.`,
        });
      });
      if (r) return r;
    }
    return null;
  }
  function fish(s, n, name, level) {
    for (let d = 1; d <= 9; d++) {
      const b = 1 << d;
      for (const byRow of [true, false]) {
        const idx = (line, cov) => (byRow ? line * 9 + cov : cov * 9 + line);
        const masks = [];
        const lines = [];
        for (let line = 0; line < 9; line++) {
          let m = 0;
          for (let cov = 0; cov < 9; cov++) if (s.c[idx(line, cov)] & b) m |= 1 << cov;
          masks[line] = m;
          if (POP[m] >= 2 && POP[m] <= n) lines.push(line);
        }
        if (lines.length < n) continue;
        const r = combos(lines, n, (ls) => {
          let um = 0;
          for (const l of ls) um |= masks[l];
          if (POP[um] !== n) return null;
          const covers = DIGITS[um];
          const elims = [];
          for (const cov of covers) for (let line = 0; line < 9; line++) {
            if (ls.includes(line)) continue;
            const i = idx(line, cov);
            if (s.c[i] & b) elims.push([i, d]);
          }
          if (!elims.length) return null;
          const cells = [];
          for (const l of ls) for (const cov of covers) if (s.c[idx(l, cov)] & b) cells.push(idx(l, cov));
          const A = byRow ? 'rows' : 'columns', B = byRow ? 'columns' : 'rows';
          return mk(name, level, {
            elims, cells, units: ls.map((l) => (byRow ? l : 9 + l)), hl: b,
            text: `In ${A} ${ls.map((l) => l + 1).join(', ')}, ${d} is restricted to ${B} ${covers.map((c) => c + 1).join(', ')}. Whichever way it resolves, ${d} must land in those ${B}, so it can be removed from them everywhere else.`,
          });
        });
        if (r) return r;
      }
    }
    return null;
  }
  function xyWing(s) {
    for (let p = 0; p < 81; p++) {
      if (s.v[p] || POP[s.c[p]] !== 2) continue;
      const [a, b] = DIGITS[s.c[p]];
      for (const [x1, x2] of [[a, b], [b, a]]) {
        for (const x of PEERS[p]) {
          if (POP[s.c[x]] !== 2 || !(s.c[x] & (1 << x1)) || s.c[x] & (1 << x2)) continue;
          const z = lowDigit(s.c[x] & ~(1 << x1));
          const want = (1 << x2) | (1 << z);
          for (const y of PEERS[p]) {
            if (y === x || s.c[y] !== want) continue;
            const elims = [];
            for (let j = 0; j < 81; j++) {
              if (j === p || j === x || j === y) continue;
              if (s.c[j] & (1 << z) && sees(j, x) && sees(j, y)) elims.push([j, z]);
            }
            if (elims.length) {
              return mk('XY-Wing', 4, {
                elims, cells: [p, x, y], hl: s.c[x] | s.c[y],
                text: `Pivot ${rc(p)} is ${a} or ${b}. Either way one of the wings ${rc(x)} or ${rc(y)} becomes ${z}, so ${z} can be removed from every cell that sees both wings.`,
              });
            }
          }
        }
      }
    }
    return null;
  }
  function xyzWing(s) {
    for (let p = 0; p < 81; p++) {
      if (s.v[p] || POP[s.c[p]] !== 3) continue;
      const P = PEERS[p].filter((x) => POP[s.c[x]] === 2 && (s.c[x] & ~s.c[p]) === 0);
      for (let i = 0; i < P.length; i++) for (let k = i + 1; k < P.length; k++) {
        const x = P[i], y = P[k];
        if (s.c[x] === s.c[y] || (s.c[x] | s.c[y]) !== s.c[p]) continue;
        const z = lowDigit(s.c[x] & s.c[y]);
        const elims = [];
        for (let j = 0; j < 81; j++) {
          if (j === p || j === x || j === y) continue;
          if (s.c[j] & (1 << z) && sees(j, p) && sees(j, x) && sees(j, y)) elims.push([j, z]);
        }
        if (elims.length) {
          return mk('XYZ-Wing', 4, {
            elims, cells: [p, x, y], hl: s.c[p],
            text: `${rc(p)} (${digitList(s.c[p])}) with wings ${rc(x)} and ${rc(y)}: one of the three must be ${z}, so ${z} can be removed from cells that see all three.`,
          });
        }
      }
    }
    return null;
  }
  function coloring(s) {
    for (let d = 1; d <= 9; d++) {
      const b = 1 << d;
      const adj = new Map();
      for (const u of UNITS) {
        const cs = u.filter((i) => s.c[i] & b);
        if (cs.length !== 2) continue;
        for (const [x, y] of [[cs[0], cs[1]], [cs[1], cs[0]]]) {
          if (!adj.has(x)) adj.set(x, new Set());
          adj.get(x).add(y);
        }
      }
      const color = new Map();
      for (const start of adj.keys()) {
        if (color.has(start)) continue;
        const comp = [[], []];
        color.set(start, 0);
        const q = [start];
        while (q.length) {
          const x = q.shift();
          comp[color.get(x)].push(x);
          for (const y of adj.get(x)) if (!color.has(y)) { color.set(y, 1 - color.get(x)); q.push(y); }
        }
        if (comp[0].length + comp[1].length < 4) continue;
        for (let k = 0; k < 2; k++) {
          const g = comp[k];
          let clash = false;
          for (let i = 0; i < g.length && !clash; i++) for (let j = i + 1; j < g.length; j++) if (sees(g[i], g[j])) { clash = true; break; }
          if (clash) {
            return mk('Simple coloring', 4, {
              elims: g.map((i) => [i, d]), cells: comp[0].concat(comp[1]), hl: b, colors: comp,
              text: `Following the strong links for ${d}, two cells of the same shade see each other, so that whole shade is false: remove ${d} from ${g.map(rc).join(', ')}.`,
            });
          }
        }
        const elims = [];
        for (let j = 0; j < 81; j++) {
          if (!(s.c[j] & b) || color.has(j)) continue;
          if (comp[0].some((x) => sees(j, x)) && comp[1].some((x) => sees(j, x))) elims.push([j, d]);
        }
        if (elims.length) {
          return mk('Simple coloring', 4, {
            elims, cells: comp[0].concat(comp[1]), hl: b, colors: comp,
            text: `Following the strong links for ${d}, one of the two shades must be true. A cell that sees both shades can't be ${d}.`,
          });
        }
      }
    }
    return null;
  }

  const TECHNIQUES = [
    hiddenSingle,
    nakedSingle,
    pointing,
    (s) => nakedSubset(s, 2, 2),
    (s) => hiddenSubset(s, 2, 2),
    (s) => nakedSubset(s, 3, 3),
    (s) => hiddenSubset(s, 3, 3),
    (s) => fish(s, 2, 'X-Wing', 3),
    (s) => nakedSubset(s, 4, 3),
    (s) => hiddenSubset(s, 4, 3),
    (s) => fish(s, 3, 'Swordfish', 4),
    xyWing,
    xyzWing,
    coloring,
  ];

  function findStep(s) {
    for (let i = 0; i < 81; i++) if (!s.v[i] && !s.c[i]) return null;
    for (const t of TECHNIQUES) {
      const step = t(s);
      if (step) return step;
    }
    return null;
  }

  /* Returns {level 1-4, or 0 if our techniques can't finish it; techniques: {name: count}} */
  function grade(puzzle) {
    const s = initState(puzzle);
    let level = 1;
    const used = {};
    for (;;) {
      if (s.v.every((x) => x)) return { level, techniques: used };
      const step = findStep(s);
      if (!step) return { level: 0, techniques: used };
      used[step.tech] = (used[step.tech] || 0) + 1;
      if (step.level > level) level = step.level;
      applyStep(s, step);
    }
  }

  /* Remove clues in 180°-symmetric pairs while the solution stays unique. */
  function generateRaw(targetClues = 0) {
    const solution = randomSolution();
    const puzzle = solution.slice();
    let clues = 81;
    for (const i of shuffle([...Array(41).keys()])) {
      if (targetClues && clues <= targetClues) break;
      const j = 80 - i;
      const a = puzzle[i], b = puzzle[j];
      puzzle[i] = 0; puzzle[j] = 0;
      if (solve(puzzle, 2).count !== 1) { puzzle[i] = a; puzzle[j] = b; }
      else clues -= i === j ? 1 : 2;
    }
    return { puzzle, solution, clues };
  }

  /* One attempt; returns {puzzle, solution, level} (level may not be the wanted one). */
  function generateAttempt(wantEasy) {
    const g = wantEasy ? generateRaw(34 + ((Math.random() * 5) | 0)) : generateRaw(0);
    const { level } = grade(g.puzzle);
    return { puzzle: g.puzzle, solution: g.solution, level };
  }

  function generate(level, maxTries = 5000) {
    for (let t = 0; t < maxTries; t++) {
      const g = generateAttempt(level === 1);
      if (g.level === level) return g;
    }
    return null;
  }

  const toString = (g) => g.join('');
  const fromString = (str) => Array.from(str, (ch) => +ch || 0);

  const api = {
    ALL, ROW, COL, BOX, UNITS, PEERS, POP, DIGITS, sees, rc, UNIT_NAME,
    solve, initState, findStep, applyStep, grade, generate, generateAttempt, toString, fromString,
    LEVELS: ['', 'Easy', 'Medium', 'Hard', 'Expert'],
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sudoku = api;
})(typeof self !== 'undefined' ? self : this);
