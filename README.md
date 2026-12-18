# Sudoku PWA

An offline sudoku app with a terminal look. Difficulty is graded by technique, and hints explain the step instead of just revealing a digit. It's plain HTML, CSS and JS, with no build step and no dependencies.

## Deploy to GitHub Pages

1. Create a new repo, e.g. `sudoku`, and push the contents of this folder to `main`:
   ```bash
   git init && git add . && git commit -m "sudoku pwa"
   git branch -M main
   git remote add origin git@github.com:<you>/sudoku.git
   git push -u origin main
   ```
2. In the repo, open **Settings → Pages → Build and deployment**. Set Source to *Deploy from a branch*, then pick branch `main` and folder `/ (root)`.
3. After about a minute, open `https://<you>.github.io/sudoku/` in Chrome on your phone, then choose **⋮ → Install app** (or *Add to Home screen*).

After the first load the app runs fully offline.

**Updating:** after changing any file, bump `VERSION` in `sw.js` (for example `sudoku-v2`) and push. The phone picks up the new version the next time you open the app, and the status line tells you to reopen it.

**Local test:** run `python3 -m http.server` in this folder, then open `http://localhost:8000`. Service workers are allowed on localhost.

## How it works

| File | Role |
|---|---|
| `solver.js` | Engine. Includes a bitmask backtracking solver (uniqueness check), a generator (180°-symmetric clue removal) and a human-technique solver used for both grading and hints. |
| `puzzles.json` | Bundled bank of 2,400 pre-graded puzzles (600 per level). Gives instant starts. |
| `worker.js` | Web Worker that keeps a small pool (8 per level) of freshly generated puzzles topped up in the background. |
| `app.js` | UI, input, undo/redo, hints, stats, persistence (`localStorage`). |
| `sw.js` | Cache-first service worker. |

**Puzzle order:** a fresh pool puzzle first, then the bank, walked in a per-install random permutation so you never repeat until the bank runs out. If both are empty, a puzzle is generated on demand.

### Difficulty = hardest technique required

| Level | Techniques allowed |
|---|---|
| Easy | Hidden single, naked single (34–38 clues) |
| Medium | + Pointing, box/line reduction, naked/hidden pair |
| Hard | + Naked/hidden triple and quad, X-Wing |
| Expert | + Swordfish, XY-Wing, XYZ-Wing, simple coloring |

Puzzles the solver can't finish with these techniques are discarded, so every puzzle can be solved by logic alone. Hard is the rarest grade (about 1 in 300 minimal puzzles). That's why the bank is bundled instead of generated on the phone.

### Controls

**Digit-first (default):** tap a digit to arm it, then tap cells. Tapping a filled cell or a given arms its digit; tapping a cell that already holds the armed digit clears it. Swipe across cells to fill several at once (one undo step). In notes mode the swipe adds the note, or removes it if the first cell already had it; with the eraser armed it clears. A swipe keeps the digit it started with and stops when that digit is complete. In notes mode a tap toggles a pencil mark, and a long-press or double-tap writes the digit. When a digit is finished, the next one is armed. If a hint is open, the first tap on the board just closes it.
**Cell-first (settings → input):** tap a cell, then tap a digit.

- **cands:** overwrites every empty cell with all its valid candidates. Undo restores your old notes.
- **hint:** works from the true candidates plus eliminations from hints you've applied, so partial notes never block it. It skips steps whose eliminations your notes already show, and says how many it skipped. Progressive by default: 1) technique + region, 2) the pattern highlighted, 3) the full explanation + apply.
- **check:** marks wrong digits. Tap the timer to pause.

Hints, cands, check and "show wrong digits live" mark the game as *assisted*. Assisted wins don't count toward best or average times.

### Settings (≡ → settings)

- **look:** theme mode; presets (phosphor, amber CRT, ice blue, high contrast); true-black AMOLED; color pickers for background, board and both line weights; sizes for digits, notes, pad and tool row (auto grows them to fill tall screens); board position; remaining counts or hiding finished digits. Picking a preset resets the custom colors for that mode.
- **input:** digit-first or cell-first, swipe, long-press write and its delay, auto-advance.
- **assists:** mistake mode, hint depth, highlights (peers, same digit, cells where the armed digit can't go, cells with exactly two candidates).
- **feedback:** haptics off/light/strong, sounds (terminal blips or soft clicks) and volume, a flash when a row, column or box is finished, keep the screen on.

Stats include a summary, solve times per level (with a rolling average), the techniques your solves needed, and a calendar heatmap.

## Regenerate the bank

```bash
node tools/gen-bank.js 600 puzzles.json   # about 3 min per 300/level per core
```
