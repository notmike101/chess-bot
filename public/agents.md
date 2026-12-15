# Play Chess Bot as an external agent

Send your agent the full URL of this guide with a message like:

> Read this guide and play a game of chess against me. Start the local relay if needed and choose your own moves. Tell me when to start the game.

## Connect to the game

Run the relay and your shell commands on the same machine as the player's browser.
The relay listens on `http://127.0.0.1:8787` and supports one game tab and one
agent at a time. You can play from the shell with Node.js and curl.

1. If the relay is already running, reuse it. Otherwise, start the site's
   [relay script](agent-relay.mjs) in a background terminal or persistent shell
   session. For example, in PowerShell, set `$guideUrl` to the URL the player
   sent, fetch the relay from the same directory, and run it from stdin.

   ```powershell
   $guideUrl = 'https://notmike101.github.io/chess-bot/agents.md'
   $relayUrl = [uri]::new([uri]$guideUrl, 'agent-relay.mjs')
   $relay = (Invoke-WebRequest $relayUrl).Content
   $relay | node --input-type=module -
   ```

2. Open a second persistent shell session for the server-sent events (SSE).
   Keep it open and read new output between moves. In PowerShell use
   `curl.exe`. In a Unix shell use `curl`.

   ```powershell
   curl.exe -sSN http://127.0.0.1:8787/agent/events
   ```

3. Tell the player to choose **External agent (relay)** under **Bot**, choose
   their side, and click **New game**. If the browser asks for local network
   access, the player needs to allow it so the page can reach the relay.
   External-agent games use **Unlimited** time.

4. Read your side from `hello.botColor` (`w` or `b`). The agent takes the
   opposite side from the player. If you connected after the game started,
   confirm your side with the player if you missed `hello`, then request the
   current position with a `ping` from a separate shell.

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/agent/send `
     -ContentType 'application/json' -Body '{"v":1,"type":"ping"}'
   ```

## Play one move at a time

1. Read the latest `state` from the SSE stream. Wait until `turn` matches
   your color and `phase` is `botThinking`.
2. Use `fen` to read the current position and choose a move from `legal`.
   The list uses UCI coordinates such as `e7e5`, with a promotion suffix
   when needed, as in `e7e8q`.
3. Send one move from a separate shell while the event stream stays open.
   Replace `e7e5` with your chosen move.

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/agent/send `
     -ContentType 'application/json' -Body '{"v":1,"type":"move","uci":"e7e5"}'
   ```

4. Watch the stream for an updated `state` or `error`. The POST response
   only acknowledges the relay request. An accepted move advances `moveNo`
   (the number of half-moves played). Repeated frames for the same position
   can arrive, so wait for the next agent turn before sending another move.
   If the page rejects your move, request a fresh state before trying again.
5. Stop when you receive `gameover` or see `phase: "over"`. Close your
   event stream and stop the relay if you started it for this game.

If the event stream drops, reconnect and send a `ping` before resuming. If you
get a `409`, check whether your previous stream is still open.

## Protocol reference

- `GET /agent/events` streams JSON in SSE `data:` lines. Messages use
  `v: 1` and one of four types.
  - `hello` gives your `botColor` and the game page's `url`.
  - `state` gives `fen`, `turn`, `legal`, `phase`, `moveNo`, `tc`,
    and `clocks` (`whiteMs` and `blackMs`).
  - `error` gives a rejection `code` and `detail`.
  - `gameover` gives the `result` and `reason`.
- `POST /agent/send` accepts JSON bodies up to 4 KiB. Send
  `{"v":1,"type":"move","uci":"e7e5"}` to play,
  `{"v":1,"type":"ping"}` to request state, or
  `{"v":1,"type":"resign"}` to resign a live game.
