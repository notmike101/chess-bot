# chess-bot

A chess bot that runs entirely in your browser. A WebGPU-rendered board, an engine
with human-calibrated skill, and games you can share by link — no server, no
account.

Play it live: https://notmike101.github.io/chess-bot/

## What it does

- **Play the engine** at selectable skill and time controls: unlimited (default) plus chess.com-style bullet (30 sec–2 min), blitz (3–5 min) and rapid (10–60 min) presets.
- **Share any game by URL**: the whole state lives in a `#g=` hash fragment, so a
  link is the save file. Shared links open in review mode.
- **Human-like play**: the bot's blunder window and jitter are calibrated against
  real game corpora instead of playing at full strength.
- **Real board feel**: click-to-move or drag & drop with the piece visibly lifted,
  keyboard navigation, review navigation, promotion picker, clocks, eval bar.
- **External agents can take the bot's seat** over a loopback relay (`agents.md` shipped with the site).

## Quick start

```sh
npm install
npm run dev
```

Open http://localhost:8123 and press **New game**. The app needs a WebGPU-capable
browser; headless verification uses Chromium with `--enable-unsafe-swiftshader`.

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port 8123 (the only way to run the app) |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm test` | Vitest suite (engine, search, clock, formatting, PGN, replay) |
| `npm run selfplay` | Engine-vs-engine regression matches (`GAMES`, `BUDGET_MS`, `SEED`) |
| `npm run calibrate` | Grid-search the bot's skill parameters against a game corpus |
| `npm run fetch-games` | Download a game corpus into `data/games/` (gitignored) |

Gates before committing: `npm run lint`, `npm test`, `npm run selfplay` (≥ 9/10).
Conventions and architecture notes live in [AGENTS.md](AGENTS.md).

## Piece art

Pieces use the Cburnett set (CC-BY-SA 3.0) via
[lichess-org/lila](https://github.com/lichess-org/lila); attribution and licensing
are kept in the header of `src/render/piecePaths.js`. That artwork is a derivative
work and stays CC-BY-SA 3.0; the MIT license covers the code only.