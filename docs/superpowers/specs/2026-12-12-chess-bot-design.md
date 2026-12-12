# Chess Bot — Design Spec

Date: 2026-12-12
Status: design approved in chat (with feature additions); written spec pending review
Classification: architectural (greenfield project in `D:/chess-bot`)

## 1. Goal

A fully client-side chess game where the user (~1000 ELO) plays against a built-in bot
that feels like a ~1000 ELO opponent, through a chess.com-like web interface with strong
accessibility. The board is rendered with WebGPU. Everything runs in the browser; there is
no backend.

Requested feature set (user-approved):

- Board with full legal chess rules, played by click or drag-and-drop
- Bot opponent at roughly 1000 ELO (no external engine, no libraries)
- Move list in SAN, click-to-review any position, post-game game review
- Game clock with selectable time controls
- Eval bar
- Synthesized sound effects (no audio assets)
- Promotion picker, undo, resign, side choice (White/Black/Random)
- Captured pieces + material advantage per player
- Share games after conclusion: PGN copy/download and a self-contained share link
  (encoding lives in the URL fragment; no backend)
- Keyboard-only play and screen-reader support (chess.com-grade accessibility goals)

## 2. Constraints

- No external runtime libraries; no existing chess engines — all chess logic hand-written.
- No TypeScript; vanilla ES modules.
- No backend architecture; static files plus an optional tiny local static server
  (`npm start`, Node stdlib only — ES modules do not load over `file://`).
- ESLint gate with `@notmike101/eslint-config-js` and `@notmike101/eslint-config-jsdoc`
  (both public on npm, v4.1.0 / v1.0.1), run with `--max-warnings 0`.
- No binary assets of any kind: piece graphics are drawn procedurally at startup; sounds
  are synthesized with WebAudio.

## 3. Non-goals

Accounts, online multiplayer, puzzle database, deep engine analysis, calibrated ELO
ladders, light/dark theme toggle, board skins, move animations, drag ghost trails.

## 4. Architecture

Static site. Vanilla ES modules, zero runtime dependencies.

```
index.html                         App shell, landmarks, live regions
styles.css                         chess.com-like dark theme, layout, responsive
server.mjs                         Node stdlib static file server (npm start)
eslint.config.js                   Flat config: @notmike101 js + jsdoc configs
package.json                       type=module; scripts: start, lint, test, selfplay
src/
  engine/
    board.js                       State, movegen, make/unmake, attacks, FEN, SAN,
                                   Zobrist, game-over classification
    search.js                      Eval (material + PST), negamax + alpha-beta +
                                   quiescence, iterative deepening, skill model
    worker.js                      Worker host: think() protocol, cancellation
  render/
    pieces.js                      Procedural piece atlas (offscreen 2D canvas paths)
    gpu.js                         WebGPU device/swapchain, board quad shader,
                                   piece instancing, highlights, drag lift
  ui/
    app.js                         Game controller state machine, event wiring
    panels.js                      Move list, clocks, captured, eval bar, dialogs
  audio.js                         WebAudio synth SFX + mute toggle
  clock.js                         Clock model (remaining ms, increments, flags)
  pgn.js                           PGN export, share-link encode/decode
  main.js                          Boot: WebGPU init, controller start
test/
  engine.test.js                   perft, rules, SAN, share round-trips (node --test)
docs/superpowers/specs/            This spec
```

Data flow: the controller (`ui/app.js`) owns the game state (board state + history).
The engine is pure JS with no DOM access, so it runs both on the main thread (instant
eval for the eval bar, tests) and inside a worker (bot thinking, off the UI thread).
The renderer is a pure function of (position, UI state) and redraws each frame. Panels
are DOM — required for the accessibility goal (ARIA live regions and focus do not work
on a GPU canvas); chess.com's own panels are DOM as well. The board surface itself is
100% WebGPU.

## 5. Engine (`src/engine/`)

### board.js

- Representation: 8x8 mailbox (`Uint8Array(64)`), piece code = color bit + type
  (P N B R Q K). Move = `{from, to, piece, captured, promo, flag}` where flag encodes
  castling / en-passant capture / promotion / double push.
- Full state: `{board, turn, castlingRights, epSquare, halfmoveClock, fullmoveNumber}`
  with make/unmake on an undo stack and Zobrist hashing (pieces + side + castling +
  ep file) for repetition detection.
- Move generation: pseudo-legal generation (knight/king/pawn offsets with file-delta
  bounds checks, sliding rays), legality by make + king-attack test. Special cases:
  castling (rights, empty squares, not castling through/out of check, rook capture
  rights loss), en passant (including the pinned-ep edge case), promotion to all four
  pieces (search prefers queen; human gets a picker).
- Game-over classification: checkmate, stalemate, fifty-move rule (halfmove >= 100,
  applied automatically), threefold repetition (applied automatically), insufficient
  material (bare kings; king + single minor vs bare king).
- FEN import/export (position snapshots for review/share) and SAN generation with
  disambiguation (file, rank, or both), `x` captures, `+`/`#`, `O-O`/`O-O-O`, promotion
  suffix. SAN parsing is not needed (the app never ingests external games; share links
  carry UCI moves).

### search.js

- Eval: material (P=100, N=320, B=330, R=500, Q=900) + piece-square tables (midgame
  tables, mirrored for Black) + bishop pair bonus (+30). Side-to-move sign handled by
  negamax.
- Search: negamax with alpha-beta, MVV-LVA move ordering, captures-first quiescence,
  iterative deepening with a wall-clock budget (default 400 ms) and mate scores.
- Skill model (the ~1000 ELO knob), all constants in one exported object:
  - Most of the time: play the root-best move.
  - With probability `blunderChance` (default 0.12): choose among root moves within
    `blunderWindowCp` (default 80) of best, weighted toward the worse ones.
  - Small eval jitter (+/-10 cp) at the root so identical positions do not always
    produce identical play.
  - No artificial depth cap below what the budget yields; the imperfection comes from
    the selection model, which mirrors how ~1000s actually err (hanging pieces, missing
    one-move tactics) rather than from raw weakness.

### worker.js

- Protocol: main posts `{type:'think', fen, skill}`; worker replies
  `{type:'move', uci, scoreCp, depth, ms}`. A generation counter cancels stale
  searches on new game/undo. Worker failure has no fallback path (module workers are
  baseline in all target browsers); a console error is the honest failure signal.

## 6. ~1000 ELO calibration (honest scope)

True ELO cannot be measured without an opponent ladder; calibration is structural plus
sanity checks:

- perft proves move-generation correctness (the #1 source of "bot plays weird").
- `npm run selfplay`: bot vs random mover, 10 games, must win >= 9/10 (a broken engine
  fails this loudly).
- Bot vs a depth-2 reference using the same eval should win the majority (skill knobs
  at defaults still outplay a shallower search).
- Knobs (`blunderChance`, `blunderWindowCp`, jitter, time budget) are exposed in one
  place for tuning; default values target the ~1000 profile: sound fundamentals,
  occasional one- to two-move blunders, never engine-clean.

## 7. WebGPU rendering (`src/render/`)

- Canvas sized to its container times `devicePixelRatio`; swapchain configured on a
  `<canvas>` inside the board frame. If `navigator.gpu` or adapter/device acquisition
  fails: the board frame shows an explicit message ("WebGPU is required / unavailable")
  and nothing else pretends to work. No 2D fallback.
- Board = one full-board quad; the fragment shader draws: checker squares (chess.com
  green palette: light `#EBECD0`, dark `#739552`), coordinate strips (files a-h, ranks
  1-8, flip-aware, drawn inside the board edge), and overlays from a per-square flag
  buffer (64 entries, updated on state change): selected square, last-move from/to,
  check (red tint on king square), hover, keyboard cursor ring, legal-move dots
  (SDF circles), drag-target tint.
- Pieces = texture atlas generated once at startup: 12 tiles (6 piece types x 2 colors)
  drawn as vector paths on an offscreen 2D canvas (silhouette + outline + simple
  gradient shading), uploaded as a GPU texture; pieces drawn as instanced quads with
  per-instance tile offset. No external images.
- Drag lift: while dragging, the piece renders under the cursor slightly enlarged with
  a shadow tile; legal destinations show dots.
- No move animations (non-goal); positions update instantly.

## 8. UI and interaction (`src/ui/`, `index.html`, `styles.css`)

Layout (desktop): eval bar (thin, left of board) | board (center) | side panel (~320px)
with: bot player card (name "Chess Bot (~1000)", clock, captured pieces + material
diff), move list (SAN pairs, auto-scroll), user player card, controls row. Narrow
viewports stack the panel under the board.

Controls: New Game (the always-visible new-game bar below), Undo, Resign (two-step confirm
on the button itself), mute toggle. After game end or in review mode: Copy link,
Copy PGN, Download PGN, and review navigation (first / prev / next / last).

New game bar: side (White / Black / Random) and time control (Unlimited / 3+2 / 5+0 /
10+0) selects + Start button. Choosing Black flips the board and the bot moves first.

Input model:

- Click-to-move: click piece (selects, shows legal dots) -> click target (moves).
  Clicking another own piece reselects; clicking empty/illegal clears selection.
- Drag-and-drop: pointer events with `setPointerCapture`; drag threshold (~5 px)
  distinguishes drag from click. Drop on a legal square plays the move (promotion
  opens the picker); illegal drop snaps back instantly. Touch works through the same
  pointer path.
- Keyboard: board container is focusable (`tabindex=0`,
  `aria-roledescription="chess board"`); arrow keys move a visible cursor, Enter/Space
  selects and moves, Escape cancels selection. In review mode Left/Right/Home/End
  navigate positions. All panel controls are native buttons with visible focus.

Accessibility:

- Landmarks: header / main / complementary (panel). A polite `aria-live` region
  announces: moves in SAN with checker context ("Bot plays Nf3, check"), game phases
  ("Bot is thinking"), results ("Checkmate — you win", draws with reason), clock flags.
- Move list items are real buttons ("e4 — move 3, White"), so screen readers and
  keyboard users get click-to-review for free.
- Eval bar is `aria-hidden` (decorative; the move list + status carry the information).
- Promotion picker is a modal (`role="dialog"`, focus trap, Escape cancels the move and
  restores selection state).
- High-contrast chess.com palette; all interactive elements have `:focus-visible`
  outlines; `prefers-reduced-motion` is moot (no animations exist).

## 9. Clock (`src/clock.js`)

- Per-side remaining milliseconds; real-time deltas from `performance.now()` (hidden
  tabs keep real time, not throttled slow-motion).
- Increment applied after each move (3+2 etc.). Flag fall = loss on time; if the
  opponent has insufficient material to win, it is a draw instead (standard rule,
  reuses the engine's material check).
- Display: `m:ss` (or `h:mm:ss` over an hour) in each player card; active clock styled;
  below 20 s turns red; one low-time sound at 10 s. Unlimited mode hides clock faces.
- Undo restores clocks exactly (history stores both sides' remaining ms per ply).
- Clocks are frozen while reviewing (review never consumes live time) and stop at game
  end.

## 10. Review, history, and sharing

History: one entry per ply — `{fen, san, uci, whiteMs, blackMs}` — plus the start FEN.
This single store powers move list rendering, click-to-review, post-game review, undo,
clock restore, PGN, and share links.

Review mode:

- Clicking any move (or pressing Left/Right/Home/End while the board is focused in
  review) shows that position from the stored FEN; a banner offers "Return to game"
  (also Escape / clicking the latest move). After game end, review navigation is the
  primary way to study the game (this is the "review games" feature).
- Reviewing never blocks the live game: if a bot move arrives while reviewing, the live
  position advances and the banner reflects it; the user stays put until they choose.

PGN (`src/pgn.js`):

- Tags: Event "Casual game", Site "Local", Date, White/Black ("You" / "Chess Bot
  (~1000)"), Result, TimeControl. Movetext from stored SAN with move numbers, result
  token at the end.
- Actions (post-game and in review): Copy PGN (clipboard), Download `.pgn` file.

Share link (no backend):

- Encode `{v:1, tc, result, white, black, moves:[uci,...]}` as JSON -> base64url ->
  `location.hash` (`#g=...`). The fragment is never sent to any server.
- On load with a `#g=` hash: validate, replay the moves from the start position, open
  in review mode with a banner ("Viewing a shared game — press New Game to play").
  Invalid/unknown payload: ignore the hash, start a normal game, log a console warning.

## 11. Sound (`src/audio.js`)

- WebAudio synthesized only (oscillator + noise + gain envelopes); no assets.
- Catalog: move (soft thock), capture (harder double thock), castle, check (alert
  blip), promotion (rising blip), game end (win/lose/draw motif), low-time tick.
- `AudioContext` created lazily on first user gesture (browser autoplay policy).
- Mute toggle button persisted in `localStorage` (`chessbot:muted`); storage failures
  degrade to unmuted-without-persistence. No AudioContext support: all sound calls
  no-op silently.

## 12. Eval bar

- Source: static eval (material + PST + bishop pair) computed synchronously on the main
  thread from the engine module after every ply and for every review position. Static
  eval is instant and deterministic; a search-based bar would add worker traffic for
  little UX gain (documented simplification).
- Mapping: score clamped to +/-800 cp, passed through a squashing curve, white share
  from the bottom; thin vertical bar beside the board; `aria-hidden="true"`.

## 13. Error handling

- WebGPU unavailable: explicit message in the board frame; no silent degradation.
- Worker construction failure: console error (no fallback by design).
- `localStorage` unavailable: mute state not persisted; game unaffected.
- Share hash malformed: ignored with a console warning; normal game starts.
- Clipboard API unavailable: PGN copy falls back to selecting text in a prompt-free
  textarea; download path always works.

## 14. Testing

`npm test` (node --test, fast, deterministic, < ~15 s):

- perft: startpos d1-d5 (1 / 20 / 400 / 8902 / 197281), Kiwipete d1-d3 (48 / 2039 /
  97862), standard position 3 d1-d3 (14 / 191 / 2812 — en-passant pin complexity),
  standard position 4 d1-d3 (6 / 264 / 9467 — castling and promotion complexity).
- Rules units: castling blocked by check / through check / with rights lost; ep pin
  legality; promotion to each piece; fool's mate; stalemate; fifty-move; threefold;
  each insufficient-material case; flag-fall draw with insufficient material.
- SAN: scripted game asserting disambiguation cases (Nbd2/Nfd2 pattern), captures,
  castling, promotion with check, mate suffix.
- Share/PGN: encode -> decode round-trip yields the identical move sequence and result;
  PGN contains correct tags and movetext.
- Search probes: mate-in-1 found from a known position; free queen captured at depth
  >= 2; skill model returns legal moves only across many random positions.

`npm run selfplay` (manual gate, not in `npm test`): bot vs random mover, 10 games,
report win rate; threshold >= 9/10.

Browser verification (final gate): serve via `server.mjs`, open in a headless browser,
assert clean console, screenshot the board, exercise one human move + bot reply,
promotion-free smoke of move list/clock/eval bar presence, share-link load in review
mode.

## 15. Tooling

- `package.json`: `type: module`; scripts `start` (node server.mjs), `lint`
  (eslint . --max-warnings 0), `test` (node --test test/), `selfplay`.
- ESLint flat config importing both `@notmike101` packages. Known integration facts
  (from the consumer-integration skill): npm may ERESOLVE on eslint-plugin-import
  peer ranges -> `.npmrc` with `legacy-peer-deps=true` if needed; if the generated
  config references `unicorn/no-array-for-each`, pin `eslint-plugin-unicorn@64.0.0`
  exactly. JSDoc conventions enforced by the -jsdoc package: full `@param {type} name -
  desc` and `@returns {type}` on every function, no `*` types (typedefs for structural
  types), bare-block multiline comments, no trailing comments, `curly-newline: always`.
- Git repo initialized with the spec commit; `.gitignore` for `node_modules/`.

## 16. Milestones (implementation plan follows)

1. Scaffold: package.json, ESLint config, server, hello-world page; lint green.
2. Engine board.js + perft green (movegen correctness).
3. Rules, FEN, SAN + rules/SAN tests green.
4. search.js + skill model + worker; selfplay sanity passes.
5. WebGPU renderer: board shader, piece atlas, highlights; click-to-move.
6. Drag-and-drop + keyboard play + promotion modal.
7. Panels: move list, clocks, captured, eval bar, controls, new-game bar.
8. Review mode + PGN + share links.
9. Sound + accessibility pass (live regions, focus, ARIA).
10. Full verification: lint, tests, selfplay, headless browser pass.

## 17. Open decisions

None — all resolved above.