# External agent play over a local relay — design

Date: 2026-12-12
Status: approved in chat with one addition (agent mode is Unlimited-only)

## Problem

A user plays chess-bot in their browser against the baked-in engine bot. We want an
external AI agent — with no access to this repo's source — to be able to take the bot's
seat in a live game: read the position, receive its turns, and submit moves through an
interface the website exposes. The site is a static GitHub Pages app with no backend and
a no-runtime-dependencies rule, so the agent cannot reach a server API and the page
cannot listen for inbound connections on its own.

## Constraints

- Static site, zero runtime dependencies, no backend.
- The agent must not need repo or source access; everything it needs ships with the
  deployed site (`agents.md` plus the relay script).
- The website itself owns the interface and all validation; the relay is a dumb pipe.
- Agent mode permits only the Unlimited time control.

## Topology

```
user's browser tab (page)          relay (user-run, 127.0.0.1)          agent process
  src/agent/bridge.js  <--SSE/POST-->  node public/agent-relay.mjs  <--SSE/POST-->  any HTTP client
```

- The relay is a single-file Node script (`public/agent-relay.mjs`) deployed beside the
  site and runnable as `node agent-relay.mjs` from a downloaded copy. It binds
  `127.0.0.1` only and holds no chess knowledge.
- Wire protocol is SSE + POST over plain HTTP: each side subscribes to `GET /role/events`
  and sends with `POST /role/send`, where role is `page` or `agent`. Chosen over
  hand-rolled WebSocket because Node stdlib gives a correct HTTP server for free, the
  repo forbids runtime deps, and the agent side stays testable with `curl`.
- Mixed-content risk accepted and verified post-deploy: `http://127.0.0.1` and
  `ws://127.0.0.1` are "potentially trustworthy" origins, so an `https` Pages page may
  reach them. The live Pages probe in the test plan proves it before the feature is
  considered done; if a browser ever blocks it, the fallback is out of scope for this
  spec and needs a new decision.
- Single pair per relay instance: the first `page` connection and the first `agent`
  connection win; a second connection of either role gets `409`. Restarting the relay
  clears the pair. Request bodies over 4 KiB get `413`; unknown routes `404`.

## Protocol v1

JSON messages, one `v: 1` field on every message. Page → agent and agent → page ride
the same shape; the relay only routes.

Page → agent (over `GET /agent/events`, plus errors as page-sent messages):

| type | fields | meaning |
|---|---|---|
| `hello` | `botColor` (`w`/`b`), `url` | relay accepted the page; game not yet started |
| `state` | `fen`, `turn`, `legal` (UCI list), `phase`, `moveNo`, `tc`, `clocks` (`whiteMs`, `blackMs`) | pushed on every state change: new game, each move, review exit, gameover-adjacent changes |
| `gameover` | `result` (`1-0`, `0-1`, `1/2-1`, `*`), `reason` | game finished |
| `error` | `code`, `detail` | reply to a rejected agent message |

Agent → page (over `POST /agent/send`, relayed to the page):

| type | fields | meaning |
|---|---|---|
| `move` | `uci` (with promotion char, e.g. `e7e8q`) | submit the bot's move |
| `resign` | — | the agent resigns on its own behalf |
| `ping` | — | liveness probe; page acks with a `state` push |

There is no message that sets a FEN, undoes, changes clocks, or moves the user's side.
That absence is the interface's main safeguard.

## Page architecture

- `src/agent/protocol.js` — pure module: message constructors, validators
  (`validateAgentMessage(msg, context)` returns `{ok, error}`), and constants.
  Unit-testable without DOM or network.
- `src/agent/bridge.js` — the page-side client: `EventSource` subscription to
  `/page/events`, `POST /page/send`, auto-reconnect with backoff while agent mode is
  active, and translation between protocol messages and controller callbacks.
- `src/ui/app.js` — bot-provider seam at the existing `requestBotMove()` /
  `onWorkerMessage()` point. A `botProvider` object with mode `built-in` (worker, as
  today) or `agent` (bridge). Agent moves apply through the same `applyMove` path user
  moves use, so generation tagging, sounds, review, PGN and share links keep working.
  In agent mode the worker is never asked to think.

## Safeguards

- Every agent move is validated against the engine's live legal-move list for the
  current position; an illegal UCI produces an `error` reply and no state change.
- Moves are accepted only for the agent's bound color, only while it is that side's
  turn, and only while the game is live.
- The protocol exposes no state mutation beyond `move` and `resign`.
- Relay: loopback bind, single pair, 4 KiB body cap, unknown routes 404.
- Clocks in agent mode are Unlimited: the Time select locks to `unlimited` and is
  disabled while Bot = External agent, and `startGame` forces `tcKey = 'unlimited'`
  in agent mode regardless of the select's value. No flag fall is possible in agent
  games; shared links from agent games carry `tc: 'unlimited'`.
- If the relay or the agent disconnects mid-game, the game pauses and the status strip
  says so; there is no silent fallback to the built-in bot. The user can resign or
  start a new game. The bridge reconnects automatically and replays a `state` push.

## UI and deployed docs

- New-game bar gains a Bot select: `Built-in bot` (default) / `External agent (relay)`.
  Choosing External agent locks Time to Unlimited; choosing Built-in restores it.
- In agent mode a status strip shows connection state (waiting / connected /
  disconnected), the one-line relay command (`node agent-relay.mjs`), and a link to
  the deployed `agents.md`.
- `public/agents.md` ships with the site at `/chess-bot/agents.md`: how to obtain and
  run the relay, the endpoints, the full protocol with example frames, an unattended
  move-loop pseudocode, the safeguard list, and failure modes.
- `public/agent-relay.mjs` ships beside it so neither the user nor the agent needs
  repo access to run a match.

## Failure modes

- Relay not running: page shows disconnected status; agent `connect ECONNREFUSED`.
- Agent connects before page: relay holds the agent slot; page connects later; game
  proceeds on first `state` push after game start.
- Illegal or out-of-turn agent message: `error` reply, no state change.
- Relay killed mid-game: page pauses, status disconnected, bridge retries every 2 s.
- Two agents: second gets `409` until the relay restarts.

## Testing

- `test/protocol.test.js`: legal/illegal/side/phase gating, promotion UCI, unknown
  message types, oversized bodies rejected at the relay level.
- Relay integration test: spawn `agent-relay.mjs`, assert loopback-only bind is not
  checkable in-process but single-pair `409`, body cap `413`, unknown route `404`, and
  frame forwarding using a `fetch`-based client with an SSE reader.
- End-to-end CDP probe (headless Chrome as the page, Node client as the agent, human
  clicks as the user): a full legal game to completion, an illegal move rejected with
  `error`, resign ends the game, disconnect pauses and reconnect resumes.
- Live Pages probe after deploy proves `https` page → `http://127.0.0.1` relay works.
- Repo gates as usual: eslint `--max-warnings 0`, vitest, selfplay 10/10.

## Out of scope

- Auth tokens or encryption on the relay (loopback-only trust model).
- More than one game per relay instance; relay persistence or auto-start.
- Daily/custom or any timed control in agent mode.
- Falling back to the built-in bot when the agent disconnects.
- Agent-controlled review navigation or sharing.