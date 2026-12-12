import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateMoves, parseFen, sanOf } from '../src/engine/board.js';
import { replaySan, tokenizeMovetext } from '../tools/replay.mjs';

test('tokenizeMovetext strips numbers, results, comments', () => {
    const tokens = tokenizeMovetext('1. f3 e5 2. g4 {bad move} Qh4# 1-0');

    assert.deepEqual(tokens, ['f3', 'e5', 'g4', 'Qh4#']);
});

test('replaySan finds the legal move whose SAN matches', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const move = replaySan(state, 'e4');

    assert.ok(move);
    assert.equal(move.from, 12); /* e2 */
    assert.equal(move.to, 28); /* e4 */
});

test('SAN replay round-trips every legal move of two positions', () => {
    const fens = [
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    ];

    for (const fen of fens) {
        const state = parseFen(fen);

        for (const move of generateMoves(state)) {
            const san = sanOf(state, move);
            const found = replaySan(state, san);

            assert.ok(found, `no match for ${san} in ${fen}`);
            assert.equal(found.from, move.from);
            assert.equal(found.to, move.to);
            assert.equal(found.promo, move.promo);
        }
    }
});
