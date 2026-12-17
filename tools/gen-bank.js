// Pre-generates the bundled puzzle bank.
// Usage: node tools/gen-bank.js [perLevel=500] [out=puzzles.json]
// Takes ~3 min for 500/level on a laptop; "hard" (level 3) is the rarest grade and dominates the time.
const path = require('path');
const fs = require('fs');
const S = require(path.join(__dirname, '..', 'solver.js'));

const per = +process.argv[2] || 500;
const out = process.argv[3] || path.join(__dirname, '..', 'puzzles.json');
const bank = { 1: new Set(), 2: new Set(), 3: new Set(), 4: new Set() };
const full = () => [1, 2, 3, 4].every((l) => bank[l].size >= per);
let attempts = 0;
const t0 = Date.now();
while (!full()) {
  const easy = bank[1].size < per && attempts % 3 === 0;
  const g = S.generateAttempt(easy);
  attempts++;
  if (g.level && bank[g.level].size < per) bank[g.level].add(S.toString(g.puzzle));
  if (attempts % 20000 === 0) {
    console.error(`${attempts} attempts, ${((Date.now() - t0) / 1000) | 0}s:`, [1, 2, 3, 4].map((l) => bank[l].size).join(' / '));
  }
}
const json = {};
for (const l of [1, 2, 3, 4]) json[l] = [...bank[l]];
fs.writeFileSync(out, JSON.stringify(json));
console.error(`done: ${attempts} attempts in ${((Date.now() - t0) / 1000) | 0}s -> ${out}`);
