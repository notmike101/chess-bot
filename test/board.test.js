import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    colorOf,
    fenOf,
    generateMoves,
    inCheck,
    makeMove,
    parseFen,
    unmakeMove,
} from '../src/engine/board.js';

/**
 * Count leaf nodes of the legal-move tree to the given depth.
 *
 * @param {import('../src/engine/board.js').State} state - position to expand
 * @param {number} depth - remaining depth
 * @returns {number} leaf node count
 */
function perft(state, depth) {
    if (depth === 0) {
        return 1;
    }

    let nodes = 0;

    for (const move of generateMoves(state)) {
        const undo = makeMove(state, move);

        nodes += perft(state, depth - 1);
        unmakeMove(state, undo);
    }

    return nodes;
}

const POSITIONS = [
    {
        name: 'startpos',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        counts: [20, 400, 8_902, 197_281],
    },
    {
        name: 'kiwipete',
        fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
        counts: [48, 2_039, 97_862],
    },
    {
        name: 'position3',
        fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
        counts: [14, 191, 2_812],
    },
    {
        name: 'position4',
        fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
        counts: [6, 264, 9_467],
    },
];

for (const pos of POSITIONS) {
    test(`perft ${pos.name}`, { timeout: 60_000 }, () => {
        const state = parseFen(pos.fen);

        for (let depth = 1; depth <= pos.counts.length; depth += 1) {
            assert.equal(perft(state, depth), pos.counts[depth - 1], `depth ${depth}`);
        }
    });
}

test('FEN round-trip preserves the start position', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

    assert.equal(fenOf(parseFen(fen)), fen);
});

test('generateMoves returns exactly 20 moves on the start position', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

    assert.equal(generateMoves(parseFen(fen)).length, 20);
});

test('every generated move leaves the mover king safe', () => {
    const fens = [
        'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
        '4k3/8/8/8/8/8/8/R3K3 w - - 0 1',
        '4k3/8/8/r2pP2K/8/8/8/8 w - d6 0 1',
    ];

    for (const fen of fens) {
        const state = parseFen(fen);

        for (const move of generateMoves(state)) {
            const moverColor = colorOf(move.piece);
            const undo = makeMove(state, move);

            assert.equal(inCheck(state, moverColor), false, `${fen}: ${move.from}->${move.to}`);
            unmakeMove(state, undo);
        }
    }
});
