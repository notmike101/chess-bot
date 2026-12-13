# Repository Guidelines

## Project Overview

Browser chess bot: play the engine in a WebGPU-rendered board UI, or replay shared
games carried entirely in the URL hash. The app runs from the Vite dev server;
`npm run build` produces the static bundle that the GitHub Pages workflow
publishes (`dist/` is gitignored). No backend, no persistence. Node-side `tools/`
scripts run the same engine headlessly for selfplay, calibration, and corpus fetching.

## Architecture & Data Flow

- `index.html` loads `src/main.js` (ESM). `main.js` async-creates the renderer
  (`createRenderer(canvas)`, throws without WebGPU) and hands `{canvas, renderer,
  onSound}` to `createApp` in `src/ui/app.js`.
- `src/ui/app.js` is the single source of truth: one closure holding game state,
  clock, and a phase machine (`setup` / `user` / `think` / `over` / `shared`), plus
  all intent handling (click-to-move, drag past `DRAG_THRESHOLD_PX`, promotion
  modal, keyboard cursor, review navigation, two-step resign). The app boots into
  `setup` with frozen clocks — **no auto-start, no undo** (deliberate decisions;
  do not reintroduce).
- Move flow: pointer/key → intent → `generateMoves`/`makeMove` (`src/engine/board.js`)
  → `src/ui/panels.js` DOM updates → `renderer.render(frame)`.
- Bot flow: app posts `{type:'think', gen, fen, skill?}` to the module worker
  (`src/engine/worker.js`) → `search.js` (negamax + alpha-beta + quiescence,
  iterative deepening to depth 8) → replies `{type:'move', gen, uci, scoreCp,
  depth, ms}`; the `gen` counter discards superseded replies. Skill (blunder
  window, jitter) is applied post-search in `applySkill`.
- The renderer is stateless: `render(frame)` takes a full immutable Frame each
  call — `{state, flipped, selected, legalMoves, lastMove, checkSq, cursorSq,
  drag}` (typedef in `src/render/gpu.js`). `drag` carries `{piece, from, x, y}`
  with canvas-pixel coords; the renderer lifts the held piece by skipping its
  origin square.
- Share state: `#g=<payload>` hash encoded/decoded in `src/pgn.js`
  (`encodeShare`/`decodeShare`, payload `{v:1, tc, result, white, black, moves}`).
  Shared links boot straight into review phase. No router or history API anywhere —
  keep state in the hash.

## Key Directories

- `src/engine/` — rules (`board.js`), search (`search.js`), worker host (`worker.js`).
- `src/ui/` — `app.js` (state machine), `panels.js` (pure DOM render fns),
  `format.js` (clock/eval-bar pure helpers), `audio.js` (WebAudio blips).
- `src/render/` — `gpu.js` (WebGPU), `pieces.js` (atlas builder),
  `piecePaths.js` (**generated** Cburnett art, CC-BY-SA; never hand-edit).
- `src/agent/` — `protocol.js` (wire protocol v1 + validators), `bridge.js` (relay
  client for the external-agent bot mode).
- `public/` — `agent-relay.mjs` (dumb loopback relay, Node stdlib only),
  `agents.md` (deployed agent guide served with the site).
- `src/` top level — `main.js` (boot), `clock.js` (`TIME_CONTROLS`), `pgn.js`
  (PGN + share hash), `audio.js` lives under `ui/`.
- `test/` — vitest suites (singular `test/`, not `tests/`).
- `tools/` — Node ESM operational scripts, importable as modules.
- `docs/` — plan + design spec; both contain stale claims (see Testing & QA).
- `data/` — gitignored, generated output of `fetch-games`/selfplay; empty is normal.

## Development Commands

- `npm install` — **keep `.npmrc`** (`legacy-peer-deps=true`); peer ranges of
  eslint-plugin-import and @notmike101 configs do not overlap, install fails without it.
- `npm run dev` (or `start`) — Vite dev server, port 8123, `strictPort`, `host: true`.
- `npm run build` — `vite build` → `dist/` (gitignored; never committed). The GitHub
  Pages workflow (`.github/workflows/pages.yml`) runs it on pushes to `master` and
  publishes the site.
- `npm run lint` — `eslint . --max-warnings 0`; warnings fail.
- `npm test` — `vitest run` (49 tests across 8 files).
- `npm run selfplay` — engine-vs-engine regression; env `GAMES` (10), `BUDGET_MS` (100), `SEED` (1).
- `npm run fetch-games` — corpus download into `data/games/`; env `MONTHS` (12), `PLAYER`.
- `npm run calibrate` — skill-parameter grid search; env `GAME_LIMIT`, `PLIES`,
  `BUDGET_MS`, `SAMPLE_STRIDE`, `PLAYER`.

## Code Conventions & Common Patterns

- Pure ESM (`"type": "module"`); each module ends with a trailing `export { ... }` block.
- **JSDoc is mandatory on every function** (declaration, expression, arrow, class,
  method): description, typed params with hyphen-before-description, `@returns`.
  With the zero-warning gate this is the biggest code-shaping rule.
- Style (generated @notmike101 configs): 4-space indent, single quotes, semicolons,
  1tbs, trailing commas multiline, blank line before `return` and after statement
  blocks (`padding-line-between-statements`).
- Errors, not warnings, in `src/`: `unicorn/no-array-for-each`, `no-array-reduce`,
  `no-for-loop`, `no-new-array`, `no-await-in-loop` (sequential awaits only in
  `tools/` and `test/`). Warn-level rules (numeric separators `8_123`,
  `prefer-node-protocol`, import ordering alphabetized + `exports-last`,
  `eqeqeq`, `max-depth`) also fail the gate at zero warnings.
- Board indexing: `sq = rank * 8 + file`, a1 = 0. Piece codes are `color | type`
  (WHITE = 8, BLACK = 16); always use `colorOf`/`typeOf`, never raw arithmetic.
- `unmakeMove` exists only for search internals; the UI must not undo moves.
- The en-passant Zobrist simplification documented at `src/engine/board.js:5-8` is
  deliberate; do not "fix" it.
- After `eslint --fix`, re-read touched regions: it has previously spliced malformed
  JSDoc into object-literal argument lists in this repo.
- New helper functions in tests and tools need JSDoc too (lint applies everywhere).

## Important Files

- `src/main.js` — boot, hash routing, ResizeObserver, `globalThis.__chessbot`
  frozen test hook (`{playUci, snapshot, loadGame, loadShared}`).
- `src/ui/app.js` — the whole app state machine; read before changing any interaction.
- `src/engine/board.js` — rules core (movegen, legality, FEN, SAN); hardcoded perft
  counts in `test/board.test.js` guard it.
- `src/engine/search.js` — `SKILL_DEFAULTS` (blunderChance 0.32, blunderWindowCp 160)
  are calibrated values; the plan doc's 0.12/80 is stale, do not "restore" it.
- `src/render/gpu.js` — Frame typedef and sprite batching contract.
- `src/render/piecePaths.js` — generated art; art swaps touch `drawPiece` only.
- `vite.config.js` — dev server **and** vitest config (`test.environment: 'node'`,
  `include: ['test/**/*.test.js']`); the file is eslint-ignored.
- `eslint.config.js` — flat config; scope overrides for `tools/`, `test/`, `src/`.

## Runtime/Tooling Preferences

- Node ≥ 22.12 in practice (vite 8 / vitest 5 engine ranges; no `engines` field).
- npm only (package-lock v3 is the sole lockfile); do not switch to pnpm/yarn.
- No TypeScript, no coverage tooling; the gates are the manual commands above. The
  only CI is the GitHub Pages workflow, which builds and publishes the site.
- The UI hard-requires WebGPU (`navigator.gpu`); headless verification needs
  Chromium with `--enable-unsafe-swiftshader`.

## Testing & QA

- Vitest 5, configured inside `vite.config.js` (do not create `vitest.config.*`);
  environment is `node` — there is no DOM, WebGPU, or worker mocking anywhere.
- Test conventions: `import assert from 'node:assert/strict'` + explicit
  `import { test } from 'vitest'` (no globals, no `describe`, no `expect`);
  deterministic seeded RNG for fuzz (see `test/search.test.js`); slow tests declare
  `{ timeout: ... }` per test (perft 60 s, search fuzz 30 s); tests import from
  `tools/` as well as `src/`, so tool exports are API surface.
- Uncovered by tests: DOM wiring, renderer, worker, `main.js`. UI changes need
  headless-Chrome/CDP verification (skill `chess-bot-headless-verification`):
  dev server on 8123, board center math `x = rect.left + (file + 0.5) * cell`,
  `y = rect.top + (8 - rank1 + 0.5) * cell`, cache-busting URLs for fresh documents.
- Gates before any commit, run after the last edit: `npm run lint` (0 warnings),
  `npm test` (49/49), `npm run selfplay` (≥ 9/10).
- `docs/superpowers/` plan and spec claim `node --test` — stale; the runner is vitest.