import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const RELAY = fileURLToPath(new URL('../public/agent-relay.mjs', import.meta.url));

/**
 * Spawn a relay instance for the given loopback port.
 *
 * @param {number} port - port the relay should bind
 * @returns {import('node:child_process').ChildProcess} the relay process
 */
function startRelay(port) {
    const child = spawn(process.execPath, [RELAY, String(port)], { stdio: 'ignore' });

    return child;
}

/**
 * Poll the relay until it answers, giving up after 50 attempts.
 *
 * @param {number} port - port to poll
 * @returns {Promise<void>} resolves once the relay responds
 */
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

test('relay forwards agent frames to the page and enforces slots and caps', async (t) => {
    const port = 8_791;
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

    const big = await fetch(`http://127.0.0.1:${port}/agent/send`, { method: 'POST', body: 'x'.repeat(5_000) });

    assert.equal(big.status, 413);

    const pageFrame = pageFirst.then((res) => res.body.getReader().read()).then(({ value }) => new TextDecoder().decode(value));

    await delay(100);
    await fetch(`http://127.0.0.1:${port}/agent/send`, { method: 'POST', body: JSON.stringify({ v: 1, type: 'move', uci: 'e7e5' }) });
    assert.equal((await pageFrame).split('data: ')[1].trim(), JSON.stringify({ v: 1, type: 'move', uci: 'e7e5' }));

    const agentRes = await agentFirst;

    agentRes.body.getReader().cancel();
});

test('relay answers 404 for an unparseable request target and keeps serving', async (t) => {
    const port = 8_792;
    const relay = startRelay(port);

    t.onTestFinished(() => relay.kill());
    await waitForUp(port);

    const bad = await new Promise((resolve, reject) => {
        const socket = createConnection(port, '127.0.0.1', () => {
            socket.write('GET // HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
        });

        socket.once('data', (chunk) => {
            socket.destroy();
            resolve(chunk.toString());
        });
        socket.once('error', reject);
        socket.once('close', () => reject(new Error('relay closed without responding')));
    });

    assert.ok(bad.startsWith('HTTP/1.1 404'), `expected 404 status line, got: ${bad}`);

    const after = await fetch(`http://127.0.0.1:${port}/nope`);

    assert.equal(after.status, 404);
});

test('relay answers CORS preflights and carries CORS headers on every response', async (t) => {
    const port = 8_793;
    const relay = startRelay(port);

    t.onTestFinished(() => relay.kill());
    await waitForUp(port);

    const preflight = await fetch(`http://127.0.0.1:${port}/page/events`, { method: 'OPTIONS' });

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, POST');
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'Content-Type');
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');
    assert.equal(preflight.headers.get('access-control-max-age'), '86400');

    const pageStream = fetch(`http://127.0.0.1:${port}/page/events`);

    await delay(100);
    const pageRes = await pageStream;

    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(pageRes.headers.get('access-control-allow-private-network'), 'true');
    pageRes.body.getReader().cancel();

    const send = await fetch(`http://127.0.0.1:${port}/agent/send`, { method: 'POST', body: '{"v":1,"type":"ping"}' });

    assert.equal(send.status, 204);
    assert.equal(send.headers.get('access-control-allow-origin'), '*');

    const missing = await fetch(`http://127.0.0.1:${port}/nope`);

    assert.equal(missing.headers.get('access-control-allow-origin'), '*');
});
