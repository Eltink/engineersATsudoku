/* Background puzzle generator. Receives {need: {level: count}, priority}, posts {level, puzzle}. */
importScripts('solver.js');
const S = self.Sudoku;
let need = { 1: 0, 2: 0, 3: 0, 4: 0 };
let priority = null;
let running = false;

self.onmessage = (e) => {
  need = e.data.need || need;
  priority = e.data.priority || null;
  if (!running) { running = true; setTimeout(loop, 0); }
};

function loop() {
  const wanted = [1, 2, 3, 4].filter((l) => need[l] > 0);
  if (!wanted.length) { running = false; return; }
  // Easy puzzles use a different (clue-target) path; only take it when easy is wanted.
  const tryEasy = priority ? priority === 1 : wanted.includes(1) && (wanted.length === 1 || Math.random() < 0.3);
  // Batch ~30 attempts per tick so new messages are still picked up promptly.
  for (let k = 0; k < 30; k++) {
    const g = S.generateAttempt(tryEasy);
    if (g.level && need[g.level] > 0) {
      need[g.level]--;
      if (priority === g.level) priority = null;
      self.postMessage({ level: g.level, puzzle: S.toString(g.puzzle) });
      break;
    }
  }
  setTimeout(loop, 0);
}
