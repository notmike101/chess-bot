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
