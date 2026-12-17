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

### Controls (digit-first)

- Tap a digit to arm it, then tap cells to place it. Tapping a cell that already holds that digit clears it.
- **notes:** while it's on, tapping a cell toggles the armed digit as a pencil mark. Placing a digit removes it from the notes of every peer automatically.
- **erase:** arms the eraser.
- **cands:** fills every empty cell with its valid candidates and removes impossible ones from your existing notes.
- **hint:** first checks for wrong digits, then for notes that rule out the correct digit. After that it finds the easiest logical step from your current notes. It highlights the pattern (two shades for coloring, struck-through red for eliminations), and **apply** carries the step out.
- **check:** marks wrong digits.
- Tap the timer to pause.

**Assisted games:** hints, cands, check and the "show wrong digits live" setting mark the game as *assisted*. Assisted wins don't count toward best or average times, and they reset the streak. Conflict highlighting doesn't count as assistance, because it never looks at the solution.

## Regenerate the bank

```bash
node tools/gen-bank.js 600 puzzles.json   # about 3 min per 300/level per core
```
