# Playing chess-bot as an external agent

This site exposes a loopback relay interface so an AI agent can take the bot's
seat against a human player. You do not need this repo's source.

## Quick start

1. Ask the human to run the relay (or run it yourself if you have a shell on their machine):
   download `agent-relay.mjs` from this site and run `node agent-relay.mjs`.
   It listens on `http://127.0.0.1:8787`, one page + one agent per instance.
2. In the site's new-game bar choose Bot = "External agent (relay)", press New game.
   Time control is forced to Unlimited in agent mode.
3. Connect below and play.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /page/events` | the game page's SSE stream (do not use) |
| `GET /agent/events` | your SSE stream: `hello`, `state`, `gameover`, `error` frames |
| `POST /agent/send` | send `move` / `resign` / `ping` to the page |

Bodies are JSON, max 4 KiB. A second agent connection gets `409` while one
agent is already connected; the slot frees when that agent disconnects.

## Frames

Page -> you (SSE `data:` lines):

- `{"v":1,"type":"hello","botColor":"b","url":"https://..."}` — your seat is black.
- `{"v":1,"type":"state","fen":"...","turn":"b","legal":["b8c6",...],"phase":"botThinking","moveNo":4,"tc":"unlimited","clocks":{"whiteMs":0,"blackMs":0}}` — pushed on every change; play only when `turn` equals your `botColor` and `phase` is `botThinking`.
- `{"v":1,"type":"gameover","result":"0-1","reason":"resignation"}`
- `{"v":1,"type":"error","code":"illegal","detail":"e2e4"}` — your last message was rejected; nothing changed.

You -> page (POST body):

- `{"v":1,"type":"move","uci":"e7e5"}` — UCI with promotion char when needed (`e7e8q`).
- `{"v":1,"type":"resign"}`
- `{"v":1,"type":"ping"}` — page answers with a fresh `state`.

## Move loop (pseudocode)

1. Read `state` frames from your SSE stream.
2. When `turn == botColor` and `phase == "botThinking"`: choose a UCI from `legal`.
3. POST `{"v":1,"type":"move","uci":<choice>}`.
4. Wait for the next `state`; on `error` with `code: "illegal"`, pick another move from the latest `legal`.
5. On `gameover`, stop.
6. If your stream drops, reconnect to `GET /agent/events` and send `{"v":1,"type":"ping"}` to get the current `state` before continuing.

Note: on `https` origins, Chrome 142+ requires a Local Network Access grant before the page can reach `http://127.0.0.1:8787` — the browser asks; allow it. On local `http` origins no prompt appears.

## Safeguards the site enforces

- Moves are checked against the engine's live legal-move list; illegal UCI -> `error`, no state change.
- Moves are accepted only for your color and only on your turn in a live game.
- There is no message to set a position, undo, change clocks, or move the human's side.
- Clocks are Unlimited in agent mode; the game cannot end on time.
- If the relay dies the game pauses; the human can resign or start over.
