# External Agent Relay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an external AI agent with no repo access take the bot's seat in a live game through a loopback relay the user runs, with the website owning the interface, validation, and safeguards.

**Architecture:** A dumb Node `http` relay (`public/agent-relay.mjs`) binds one page ↔ one agent pair on `127.0.0.1` and forwards JSON frames over SSE (down) + POST (up). The page side (`src/agent/bridge.js` + `src/agent/protocol.js`) connects to the relay, pushes state, and validates agent moves against the engine's live legal-move list. `src/ui/app.js` gains a bot-provider seam at `requestBotMove()` so agent mode replaces worker think requests.

**Tech Stack:** Vanilla ES modules (no runtime deps), Node 24 stdlib (`node:http`) for the relay, Vitest for unit/integration tests, headless Chrome over CDP for e2e probes.

**Spec:** `docs/superpowers/specs/2026-12-12-agent-relay-design.md`

## Global Constraints

- No runtime dependencies; Node stdlib only. Dev deps unchanged (vitest, eslint).
- eslint must stay at zero warnings (`npx eslint . --max-warnings 0`); repo style is JSDoc on every exported function, 4-space indent, single quotes.
- Vitest suite currently 39 tests; selfplay must stay 10/10 bot wins.
- Relay binds `127.0.0.1` only; one page slot + one agent slot per instance; request bodies capped at 4096 bytes; unknown routes 404.
- Agent mode permits only the Unlimited time control (spec "Safeguards").
- Protocol messages always carry `v: 1`.
- Line anchors below are from HEAD `cf20e4e`; locate functions by name, anchors drift.

## File Structure

| File | Responsibility |
|---|---|
| `src/agent/protocol.js` (create) | Pure protocol v1: message constructors, agent-message parser, game-context validator. No DOM, no network. |
| `public/agent-relay.mjs` (create) | Dumb loopback relay: SSE down, POST up, single pair, body cap. Deployed with the site. |
| `public/agents.md` (create) | Deployed agent-facing docs: relay usage, protocol, move loop, safeguards. |
| `src/agent/bridge.js` (create) | Page-side relay client: EventSource down, fetch POST up, 2 s reconnect, status callback. |
| `src/ui/app.js` (modify) | Bot-provider seam (`requestBotMove`, `commitMove`, resign extraction), agent message intake, state pushes, Bot select wiring, Unlimited-only enforcement. |
| `index.html` (modify) | Bot select in new-game bar; agent status strip. |
| `styles.css` (modify) | Status strip layout. |
| `test/protocol.test.js` (create) | Protocol unit tests. |
| `test/relay.test.js` (create) | Relay integration tests (spawns the real relay). |
| `README.md`, `AGENTS.md` (modify) | Feature bullet and module map. |

---

### Task 1: Protocol module

**Files:**
- Create: `src/agent/protocol.js`
- Test: `test/protocol.test.js`

**Interfaces:**
- Consumes: nothing (pure module).
- Produces: `PROTOCOL_VERSION` (1), `UCI_RE`, `makeHello({botColor, url})`, `makeState({fen, turn, legal, phase, moveNo, tc, clocks})`, `makeGameover({result, reason})`, `makeError({code, detail})`, `parseAgentMessage(bodyString) -> {ok:true, msg} | {ok:false, code}`, `validateAgentMessage(msg, ctx) -> {ok:true} | {ok:false, code, detail}` where `ctx = {legal: string[], turn: 'w'|'b', phase: string, botColor: 'w'|'b'}`.

- [ ] **Step 1: Write the failing test**

Create `test/protocol.test.js`:

```js
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
    makeError,
    makeState,
    parseAgentMessage,
    PROTOCOL_VERSION,
    validateAgentMessage,
} from '../src/agent/protocol.js';

const ctx = { legal: ['e7e5'], turn: 'b', phase: 'botThinking', botColor: 'b' };

test('parseAgentMessage accepts a move frame', () => {
    const parsed = parseAgentMessage(JSON.stringify({ v: 1, type: 'move', uci: 'e7e5' }));

    assert.equal(parsed.ok, true);
    assert.equal(parsed.msg.uci, 'e7e5');
});

test('parseAgentMessage rejects bad json, version, type and uci', () => {
    assert.equal(parseAgentMessage('nope').code, 'bad-json');
    assert.equal(parseAgentMessage(JSON.stringify({ v: 2, type: 'ping' })).code, 'bad-version');
    assert.equal(parseAgentMessage(JSON.stringify({ v: 1, type: 'setFen' })).code, 'unknown-type');
    assert.equal(parseAgentMessage(JSON.stringify({ v: 1, type: 'move', uci: 'e9e9' })).code, 'bad-uci');
});

test('parseAgentMessage accepts promotion uci', () => {
    assert.equal(parseAgentMessage(JSON.stringify({ v: 1, type: 'move', uci: 'e7e8q' })).ok, true);
});

test('validateAgentMessage accepts a legal in-turn move', () => {
    assert.deepEqual(validateAgentMessage({ v: 1, type: 'move', uci: 'e7e5' }, ctx), { ok: true });
});

test('validateAgentMessage rejects illegal, wrong-turn and dead-game moves', () => {
    assert.equal(validateAgentMessage({ v: 1, type: 'move', uci: 'e2e4' }, ctx).code, 'illegal');
    assert.equal(validateAgentMessage({ v: 1, type: 'move', uci: 'e7e5' }, { ...ctx, turn: 'w' }).code, 'not-your-turn');
    assert.equal(validateAgentMessage({ v: 1, type: 'move', uci: 'e7e5' }, { ...ctx, phase: 'user' }).code, 'not-your-turn');
    assert.equal(validateAgentMessage({ v: 1, type: 'move', uci: 'e7e5' }, { ...ctx, phase: 'over' }).code, 'not-live');
});

test('validateAgentMessage allows resign while live but not after game over', () => {
    assert.deepEqual(validateAgentMessage({ v: 1, type: 'resign' }, ctx), { ok: true });
    assert.equal(validateAgentMessage({ v: 1, type: 'resign' }, { ...ctx, phase: 'over' }).code, 'not-live');
});

test('ping always passes and constructors stamp the version', () => {
    assert.deepEqual(validateAgentMessage({ v: 1, type: 'ping' }, { ...ctx, phase: 'over' }), { ok: true });
    assert.equal(makeState({ fen: 'f', turn: 'w', legal: [], phase: 'user', moveNo: 0, tc: 'unlimited', clocks: { whiteMs: 0, blackMs: 0 } }).v, PROTOCOL_VERSION);
    assert.equal(makeError({ code: 'x', detail: 'y' }).v, PROTOCOL_VERSION);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/protocol.test.js`
Expected: FAIL — cannot import `../src/agent/protocol.js`.

- [ ] **Step 3: Write minimal implementation**

Create `src/agent/protocol.js`:

```js
/* Wire protocol v1 for the external-agent relay: constructors and validators. */

const PROTOCOL_VERSION = 1;

/* UCI move with optional promotion piece: e2e4, e7e8q. */
const UCI_RE = /^(?:[a-h][1-8]){2}[bnqr]?$/;

/**
 * Page -> agent hello announcing the bot's seat.
 *
 * @param {{botColor: 'w'|'b', url: string}} info - bot color and page url
 * @returns {object} protocol message
 */
function makeHello({ botColor, url }) {
    return { v: PROTOCOL_VERSION, type: 'hello', botColor, url };
}

/**
 * Page -> agent state push for the live game.
 *
 * @param {{fen: string, turn: 'w'|'b', legal: string[], phase: string, moveNo: number, tc: string, clocks: {whiteMs: number, blackMs: number}}} info - state fields
 * @returns {object} protocol message
 */
function makeState({ fen, turn, legal, phase, moveNo, tc, clocks }) {
    return { v: PROTOCOL_VERSION, type: 'state', fen, turn, legal, phase, moveNo, tc, clocks };
}

/**
 * Page -> agent terminal frame.
 *
 * @param {{result: string, reason: string}} info - share result token and reason
 * @returns {object} protocol message
 */
function makeGameover({ result, reason }) {
    return { v: PROTOCOL_VERSION, type: 'gameover', result, reason };
}

/**
 * Page -> agent rejection of one agent message.
 *
 * @param {{code: string, detail: string}} info - error code and detail
 * @returns {object} protocol message
 */
function makeError({ code, detail }) {
    return { v: PROTOCOL_VERSION, type: 'error', code, detail };
}

/**
 * Parse and shape-check one agent message from a relay frame body.
 *
 * @param {string} body - raw relay frame body
 * @returns {{ok: true, msg: object}|{ok: false, code: string}} parsed message or error code
 */
function parseAgentMessage(body) {
    let msg;

    try {
        msg = JSON.parse(body);
    } catch {
        return { ok: false, code: 'bad-json' };
    }

    if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
        return { ok: false, code: 'bad-json' };
    }

    if (msg.v !== PROTOCOL_VERSION) {
        return { ok: false, code: 'bad-version' };
    }

    if (msg.type !== 'move' && msg.type !== 'resign' && msg.type !== 'ping') {
        return { ok: false, code: 'unknown-type' };
    }

    if (msg.type === 'move' && (typeof msg.uci !== 'string' || !UCI_RE.test(msg.uci))) {
        return { ok: false, code: 'bad-uci' };
    }

    return { ok: true, msg };
}

/**
 * Gate one parsed agent message against live game context.
 *
 * @param {object} msg - message from parseAgentMessage
 * @param {{legal: string[], turn: 'w'|'b', phase: string, botColor: 'w'|'b'}} ctx - live game context
 * @returns {{ok: true}|{ok: false, code: string, detail: string}} verdict
 */
function validateAgentMessage(msg, ctx) {
    if (msg.type === 'ping') {
        return { ok: true };
    }

    if (ctx.phase === 'over' || ctx.phase === 'setup') {
        return { ok: false, code: 'not-live', detail: `phase is ${ctx.phase}` };
    }

    if (msg.type === 'resign') {
        return { ok: true };
    }

    if (ctx.phase !== 'botThinking' || ctx.turn !== ctx.botColor) {
        return { ok: false, code: 'not-your-turn', detail: `phase ${ctx.phase}, turn ${ctx.turn}` };
    }

    if (!ctx.legal.includes(msg.uci)) {
        return { ok: false, code: 'illegal', detail: msg.uci };
    }

    return { ok: true };
}

export {
    makeError,
    makeGameover,
    makeHello,
    makeState,
    parseAgentMessage,
    PROTOCOL_VERSION,
    UCI_RE,
    validateAgentMessage,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/protocol.test.js`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/agent/protocol.js test/protocol.test.js
git commit -m "Add protocol v1 module for agent relay"
```

---

### Task 2: Loopback relay

**Files:**
- Create: `public/agent-relay.mjs`
- Test: `test/relay.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: running relay on `http://127.0.0.1:<port>` with routes `GET /page/events`, `GET /agent/events` (SSE), `POST /page/send`, `POST /agent/send` (JSON forwarded verbatim to the other side), 409 on second slot, 413 over 4096 bytes, 404 elsewhere. Port from `process.env.AGENT_RELAY_PORT` or first argv, default 8787.

- [ ] **Step 1: Write the failing test**

Create `test/relay.test.js`:

```js
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const RELAY = fileURLToPath(new URL('../public/agent-relay.mjs', import.meta.url));

function startRelay(port) {
    const child = spawn(process.execPath, [RELAY, String(port)], { stdio: 'ignore' });
    return child;
}

async function waitForUp(port) {
    for (let i = 0; i < 50; i += 1) {
        try {
            await fetch(`http://127.0.0.1:${port}/nope`);
            return;
        } catch {
            await delay(100);
        }
    }

    throw new Error('relay did not start');
}

/* First SSE frame body delivered on a subscription, resolved as soon as it arrives. */
async function firstFrame(port, role) {
    const res = await fetch(`http://127.0.0.1:${port}/${role}/events`);
    const reader = res.body.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    reader.cancel();

    return text.split('data: ')[1].trim();
}

test('relay forwards agent frames to the page and enforces slots and caps', async (t) => {
    const port = 8791;
    const relay = startRelay(port);
    t.onTestFinished(() => relay.kill());
    await waitForUp(port);

    const pageFirst = fetch(`http://127.0.0.1:${port}/page/events`);
    await delay(100);
    const pageSecond = await fetch(`http://127.0.0.1:${port}/page/events`);
    assert.equal(pageSecond.status, 409);

    const agentFirst = fetch(`http://127.0.0.1:${port}/agent/events`);
    await delay(100);
    const agentSecond = await fetch(`http://127.0.0.1:${port}/agent/events`);
    assert.equal(agentSecond.status, 409);

    const missing = await fetch(`http://127.0.0.1:${port}/nope`, { method: 'POST', body: '{}' });
    assert.equal(missing.status, 404);

    const big = await fetch(`http://127.0.0.1:${port}/agent/send`, { method: 'POST', body: 'x'.repeat(5000) });
    assert.equal(big.status, 413);

    const pageFrame = pageFirst.then((res) => res.body.getReader().read()).then(({ value }) => new TextDecoder().decode(value));
    await delay(100);
    await fetch(`http://127.0.0.1:${port}/agent/send`, { method: 'POST', body: JSON.stringify({ v: 1, type: 'move', uci: 'e7e5' }) });
    assert.equal((await pageFrame).split('data: ')[1].trim(), JSON.stringify({ v: 1, type: 'move', uci: 'e7e5' }));

    const agentRes = await agentFirst;
    agentRes.body.getReader().cancel();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/relay.test.js`
Expected: FAIL — relay module missing: the spawned process dies and `waitForUp` never connects.

- [ ] **Step 3: Write minimal implementation**

Create `public/agent-relay.mjs`:

```js
#!/usr/bin/env node
/* Dumb relay between the game page and an external agent: SSE down, POST up,
   one page slot and one agent slot per instance, loopback bind only. */
import { createServer } from 'node:http';

const PORT = Number(process.env.AGENT_RELAY_PORT ?? process.argv[2] ?? 8787);
const MAX_BODY = 4096;

let pageRes = null;
let agentRes = null;

/**
 * Reply with a plain-text status.
 *
 * @param {import('node:http').ServerResponse} res - response to finish
 * @param {number} code - status code
 * @param {string} text - body
 * @returns {void}
 */
function respond(res, code, text) {
    res.writeHead(code, { 'Content-Type': 'text/plain' });
    res.end(text);
}

/**
 * Attach an SSE stream to a role slot.
 *
 * @param {'page'|'agent'} role - slot to claim
 * @param {import('node:http').ServerResponse} res - response to stream
 * @returns {void}
 */
function stream(role, res) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
    });
    res.flushHeaders();

    if (role === 'page') {
        pageRes = res;
    } else {
        agentRes = res;
    }

    res.on('close', () => {
        if (role === 'page') {
            pageRes = null;
        } else {
            agentRes = null;
        }
    });
}

const server = createServer((req, res) => {
    let pathname;
    try {
        pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    } catch {
        return respond(res, 404, 'unknown route');
    }
    const route = `${req.method} ${pathname}`;

    if (route === 'GET /page/events') {
        if (pageRes) {
            return respond(res, 409, 'page slot taken');
        }

        return stream('page', res);
    }

    if (route === 'GET /agent/events') {
        if (agentRes) {
            return respond(res, 409, 'agent slot taken');
        }

        return stream('agent', res);
    }

    if (route === 'POST /page/send' || route === 'POST /agent/send') {
        const target = route === 'POST /page/send' ? agentRes : pageRes;
        const chunks = [];
        let size = 0;

        req.on('data', (chunk) => {
            size += chunk.length;

            if (size > MAX_BODY) {
                req.destroy();
                respond(res, 413, 'body too large');
            }

            chunks.push(chunk);
        });
        req.on('end', () => {
            if (size > MAX_BODY) {
                return;
            }

            const body = Buffer.concat(chunks).toString('utf8');

            if (target) {
                target.write(`data: ${body}\n\n`);
            }

            respond(res, 204, '');
        });
        return;
    }

    respond(res, 404, 'unknown route');
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`agent relay listening on http://127.0.0.1:${PORT}`);
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/relay.test.js`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add public/agent-relay.mjs test/relay.test.js
git commit -m "Add loopback SSE/POST relay for external agents"
```

---

### Task 3: Page bridge, controller seam and UI

**Files:**
- Create: `src/agent/bridge.js`
- Modify: `src/ui/app.js` (seams: `requestBotMove` ~465, `onWorkerMessage` ~476, `commitMove` ~600, `onResignClick` ~1025, `startGame` ~1056, element consts ~98-105, UI wiring ~1320-1345)
- Modify: `index.html` (new-game bar ~43-60)
- Modify: `styles.css` (status strip)
- Test: none new (behavior proven by the CDP probe in step 6; unit logic lives in Task 1)

**Interfaces:**
- Consumes: `makeError, makeGameover, makeHello, makeState, validateAgentMessage` from Task 1; relay routes from Task 2.
- Produces: `createAgentBridge({baseUrl, onMessage, onStatus, onConnect}) -> {connect(), close(), send(msg)}`; `#bot-select` element; `#agent-status` / `#agent-status-text` elements; `botMode` in controller; `pushAgentState()`.

- [ ] **Step 1: Write the bridge client**

Create `src/agent/bridge.js`:

```js
/* Page-side client for the agent relay: SSE down, POST up, reconnecting. */

/**
 * Connect to the local relay and keep the subscription alive.
 *
 * @param {object} opts - bridge options
 * @param {string} opts.baseUrl - relay origin, e.g. http://127.0.0.1:8787
 * @param {(msg: object) => void} opts.onMessage - parsed agent message callback
 * @param {(state: string) => void} opts.onStatus - 'connected' | 'disconnected' callback
 * @param {() => void} opts.onConnect - fired on every successful open
 * @returns {{connect: () => void, close: () => void, send: (msg: object) => Promise<void>}} bridge handle
 */
function createAgentBridge({ baseUrl = 'http://127.0.0.1:8787', onMessage, onStatus, onConnect }) {
    let source = null;
    let active = false;
    let retryTimer = 0;

    /**
     * Open the event stream, retrying every 2 s while the bridge is active.
     *
     * @returns {void}
     */
    function connect() {
        active = true;
        source = new EventSource(`${baseUrl}/page/events`);
        source.onopen = () => {
            onStatus('connected');
            onConnect();
        };
        source.onmessage = (event) => onMessage(event.data);
        source.onerror = () => {
            source.close();
            source = null;
            onStatus('disconnected');

            if (active) {
                retryTimer = setTimeout(connect, 2_000);
            }
        };
    }

    /**
     * Stop reconnecting and drop the stream.
     *
     * @returns {void}
     */
    function close() {
        active = false;
        clearTimeout(retryTimer);
        source?.close();
        source = null;
    }

    /**
     * Post one message to the relay.
     *
     * @param {object} msg - protocol message
     * @returns {Promise<void>} resolves when the relay answers or the call fails
     */
    async function send(msg) {
        try {
            await fetch(`${baseUrl}/page/send`, { method: 'POST', body: JSON.stringify(msg) });
        } catch {
            onStatus('disconnected');
        }
    }

    return { connect, close, send };
}

export { createAgentBridge };
```

Note: `onMessage` receives the raw frame string here; the controller parses with `parseAgentMessage` (Task 1) so bad frames never reach game logic.

- [ ] **Step 2: Add UI markup and styles**

In `index.html`, inside `#new-game-bar` before the Time label, add:

```html
        <label>Bot
          <select id="bot-select">
            <option value="built-in" selected>Built-in bot</option>
            <option value="agent">External agent (relay)</option>
          </select>
        </label>
```

After the closing `</div>` of `#new-game-bar`, add:

```html
      <div id="agent-status" hidden>
        <span id="agent-status-text">Waiting for agent...</span>
        <code>node agent-relay.mjs</code>
        <a href="agents.md">agents.md</a>
      </div>
```

In `styles.css`, after the `#new-game-bar` rules, add:

```css
#agent-status {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--panel);
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 14px;
}

#agent-status code {
  color: var(--muted);
}
```

- [ ] **Step 3: Wire the controller seam in `src/ui/app.js`**

Add imports at the top:

```js
import { createAgentBridge } from '../agent/bridge.js';
import { makeError, makeGameover, makeHello, makeState, parseAgentMessage, validateAgentMessage } from '../agent/protocol.js';
```

Next to the other element consts (~98-105) add:

```js
    const botSelect = document.getElementById('bot-select');
    const agentStatus = document.getElementById('agent-status');
    const agentStatusText = document.getElementById('agent-status-text');
```

Next to the other `let` state (~137-147) add:

```js
    let botMode = 'built-in';
```

Replace the body of `requestBotMove` (~465) so agent mode waits instead of asking the worker:

```js
    function requestBotMove() {
        if (botMode === 'agent') {
            phase = 'botThinking';
            setStatus('Waiting for agent...');
            announce('Waiting for agent.');
            pushAgentState();

            return;
        }

        gen += 1;
        worker.postMessage({ type: 'think', gen, fen: fenOf(state) });
    }
```

Add the agent-side functions next to `requestBotMove`:

```js
    /**
     * Share token for the current result variable.
     *
     * @returns {string} '1-0', '0-1' or '1/2-1'
     */
    function resultToken() {
        return result === 'white' ? '1-0' : result === 'black' ? '0-1' : '1/2-1';
    }

    /**
     * Push the live game state to the connected agent.
     *
     * @returns {void}
     */
    function pushAgentState() {
        bridge.send(makeState({
            fen: fenOf(state),
            turn: state.turn === WHITE ? 'w' : 'b',
            legal: generateMoves(state).map(uciOf),
            phase,
            moveNo: history.length,
            tc: tcKey,
            clocks: { whiteMs: clock.whiteMs, blackMs: clock.blackMs },
        }));
    }

    /**
     * Handle one agent message from the relay.
     *
     * @param {string} body - raw relay frame body
     * @returns {void}
     */
    function onAgentMessage(body) {
        const parsed = parseAgentMessage(body);

        if (!parsed.ok) {
            bridge.send(makeError({ code: parsed.code, detail: 'malformed message' }));

            return;
        }

        const ctx = {
            legal: generateMoves(state).map(uciOf),
            turn: state.turn === WHITE ? 'w' : 'b',
            phase,
            botColor: userColor === WHITE ? 'b' : 'w',
        };
        const verdict = validateAgentMessage(parsed.msg, ctx);

        if (parsed.msg.type === 'ping') {
            pushAgentState();

            return;
        }

        if (!verdict.ok) {
            bridge.send(makeError({ code: verdict.code, detail: verdict.detail }));

            return;
        }

        if (parsed.msg.type === 'resign') {
            finishResign(userColor === WHITE ? BLACK : WHITE);

            return;
        }

        const move = moveByUci(state, parsed.msg.uci);

        if (move !== null) {
            commitMove(move);
        }
    }
```

Extract the resign ending from `onResignClick` (~1038-1045) into a shared function and call it from both paths:

```js
    /**
     * End the game by resignation for the given color.
     *
     * @param {number} faller - color that resigned
     * @returns {void}
     */
    function finishResign(faller) {
        disarmResign();
        gen += 1;
        phase = 'over';
        result = faller === WHITE ? 'black' : 'white';
        const yours = faller === userColor;

        setStatus(yours
            ? `You resigned. ${result === 'white' ? 'White' : 'Black'} wins.`
            : `Agent resigned. ${result === 'white' ? 'White' : 'Black'} wins.`);
        announce('Game over by resignation.');
        updatePanels();
        render();

        if (botMode === 'agent') {
            bridge.send(makeGameover({ result: resultToken(), reason: 'resignation' }));
        }
    }
```

`onResignClick` keeps its arming logic and ends with `finishResign(userColor);` instead of the inlined block.

Inside the `over` branch of `commitMove` (~604-614), before its `return;`, add:

```js
            if (botMode === 'agent') {
                bridge.send(makeGameover({ result: resultToken(), reason: over.reason ?? 'game-over' }));
            }
```

At the very end of `commitMove`, after the final `render()` (~627), add:

```js
        if (botMode === 'agent') {
            pushAgentState();
        }
```

In `updateReviewUI` (~339), where reviewing exits back to the live game, add so a
reconnecting or idle agent never acts on stale state:

```js
        if (botMode === 'agent' && phase !== 'over') {
            pushAgentState();
        }
```

In `startGame` (~1056), force Unlimited in agent mode right after the signature line:

```js
        if (botMode === 'agent') {
            key = 'unlimited';
        }
```

and at the end of `startGame`, after the game is live:

```js
        if (botMode === 'agent') {
            bridge.send(makeHello({ botColor: userColor === WHITE ? 'w' : 'b', url: location.href }));
            pushAgentState();
        }
```

Create the bridge next to the worker (~149):

```js
    const bridge = createAgentBridge({
        onMessage: onAgentMessage,
        onStatus: (state) => {
            if (!agentStatus.hidden) {
                agentStatusText.textContent = state === 'connected'
                    ? (phase === 'botThinking' ? 'Waiting for agent...' : 'Agent connected')
                    : 'Relay disconnected';
            }
        },
        onConnect: () => {
            if (botMode === 'agent') {
                bridge.send(makeHello({ botColor: userColor === WHITE ? 'w' : 'b', url: location.href }));
                pushAgentState();
            }
        },
    });
```

Add the mode wiring next to the other listeners (~1320-1345):

```js
    botSelect.addEventListener('change', () => {
        botMode = botSelect.value;

        if (botMode === 'agent') {
            tcSelect.value = 'unlimited';
            tcSelect.disabled = true;
            agentStatus.hidden = false;
            bridge.connect();
        } else {
            tcSelect.disabled = false;
            agentStatus.hidden = true;
            bridge.close();
        }
    });
```

- [ ] **Step 4: Run lint and unit gates**

Run: `npx eslint . --max-warnings 0 && npx vitest run`
Expected: lint clean; all tests pass (protocol + relay included).

- [ ] **Step 5: Manual smoke in headless Chrome**

Follow the repo probe skill (`skill://chess-bot-cdp-ui-probe`): vite on 8123, headless Chrome on 9333. In-page: set `#bot-select` to `agent`, dispatch `change`; assert `#tc-select` is `disabled` with value `unlimited` and `#agent-status` visible. Switch back to `built-in`; assert select re-enabled and strip hidden.

- [ ] **Step 6: Commit**

```bash
git add src/agent/bridge.js src/ui/app.js index.html styles.css
git commit -m "Wire external agent mode into controller and UI"
```

---

### Task 4: End-to-end agent game probe

**Files:**
- Create (throwaway, deleted after): `%TEMP%/chess-probe/tmp-agent-e2e.mjs`
- Test: live behavior of Tasks 1-3

**Interfaces:**
- Consumes: relay (Task 2), bridge + controller (Task 3), protocol (Task 1).
- Produces: proof that a full agent game plays, illegal moves are rejected, resign ends it, and disconnect/reconnect works.

- [ ] **Step 1: Start services and the relay**

Start vite (`npm run dev -- --port 8123`) and headless Chrome on 9333 per the probe
skill. In a separate shell run the relay on the bridge's default port:
`node public/agent-relay.mjs` (listens on 8787).

- [ ] **Step 2: Write the e2e probe**

Write `%TEMP%/chess-probe/tmp-agent-e2e.mjs` (whole file, per probe skill). It must, in order:

1. Navigate to `http://localhost:8123/`, click `#new-game-btn` to start a built-in game, then switch `#bot-select` to `agent` and click `#new-game-btn` again (agent game, Unlimited).
2. As the agent: `fetch('http://127.0.0.1:8787/agent/events')` SSE reader collecting frames; helper `agentSend(msg)` = `fetch('http://127.0.0.1:8787/agent/send', {method:'POST', body: JSON.stringify(msg)})`.
3. Assert the first page frame is a `state` with `turn: 'w'` and `tc: 'unlimited'` and `legal` containing `e2e4`.
4. User move via CDP mouse: click e2 then e4 on the canvas (square math per probe skill). Sleep 500 ms.
5. Assert a second `state` frame arrived with `turn: 'b'`. Agent sends illegal `{v:1,type:'move',uci:'e2e4'}`; assert an `error` frame with `code: 'illegal'` arrives and `uciList` is still `["e2e4"]`.
6. Agent sends `{v:1,type:'move',uci:'e7e5'}`. Sleep 500 ms. Assert a third `state` frame with `turn: 'w'` arrives and `window.__chessbot.snapshot().uciList` starts `["e2e4","e7e5"]` via `Runtime.evaluate`.
7. Agent sends `{v:1,type:'resign'}`; assert `snapshot().phase === 'over'` and a `gameover` frame with `result: '1-0'` (the human, on white, wins by agent resignation).
8. Disconnect: kill the relay; assert `#agent-status-text` reads `Relay disconnected` within 3 s. Restart relay; assert text returns to a connected/waiting state within 5 s (reconnect).
9. Print one JSON line per step; exit non-zero on any assertion failure.

- [ ] **Step 3: Run the probe**

Run: `node "%TEMP%/chess-probe/tmp-agent-e2e.mjs"`
Expected: all steps pass, exit 0.

- [ ] **Step 4: Clean up and commit nothing**

Delete the probe file and stop the relay. No repo change unless the probe found a bug — then fix in Task 3's files with a failing assertion added to `test/protocol.test.js` or `test/relay.test.js` first.

---

### Task 5: Deployed agent docs

**Files:**
- Create: `public/agents.md`
- Modify: `README.md` (feature bullet), `AGENTS.md` (module map)

**Interfaces:**
- Consumes: protocol (Task 1) and relay (Task 2) as shipped.
- Produces: the deployed guide agents read at `/chess-bot/agents.md`.

- [ ] **Step 1: Write `public/agents.md`**

Content (markdown), covering exactly:

```markdown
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

Bodies are JSON, max 4 KiB. A second agent connection gets `409` until the relay restarts.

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

## Safeguards the site enforces

- Moves are checked against the engine's live legal-move list; illegal UCI -> `error`, no state change.
- Moves are accepted only for your color and only on your turn in a live game.
- There is no message to set a position, undo, change clocks, or move the human's side.
- Clocks are Unlimited in agent mode; the game cannot end on time.
- If the relay dies the game pauses; the human can resign or start over.
```

- [ ] **Step 2: Update README and AGENTS.md**

README: extend the feature bullet list with "External agents can take the bot's seat over a loopback relay (`agents.md` shipped with the site)."
AGENTS.md module map: add `src/agent/protocol.js` (protocol v1 + validators), `src/agent/bridge.js` (relay client), `public/agent-relay.mjs` (dumb loopback relay), `public/agents.md` (deployed agent guide).

- [ ] **Step 3: Build check**

Run: `npx vite build`
Expected: succeeds; `dist/agents.md` and `dist/agent-relay.mjs` exist (public dir copy).

- [ ] **Step 4: Commit**

```bash
git add public/agents.md README.md AGENTS.md
git commit -m "Add deployed agent guide and docs for relay mode"
```

---

### Task 6: Deploy, live proof, full gates

**Files:** none new; verification only.

- [ ] **Step 1: Run full gates**

Run: `npx eslint . --max-warnings 0 && npx vitest run && npm run selfplay`
Expected: lint clean, all tests pass, selfplay 10/10.

- [ ] **Step 2: Push and watch Pages**

Push master; wait for the Pages workflow (gh run watch or poll). Then fetch `https://notmike101.github.io/chess-bot/agents.md` and confirm 200 with the guide content, and `https://notmike101.github.io/chess-bot/agent-relay.mjs` 200.

- [ ] **Step 3: Live mixed-content proof**

Per the probe skill, launch headless Chrome against the LIVE https URL with the relay running locally on 8787. Switch to agent mode, start a game, connect as agent, play one move each way via the relay, and confirm frames flow over `https` page → `http://127.0.0.1`. This proves the mixed-content assumption in the spec. If the browser blocks it, stop and report — the fallback is a spec change, not a silent workaround.

- [ ] **Step 4: Clean up**

Stop services, delete probe dirs and relay processes per the probe skill's cleanup list.