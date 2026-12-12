import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    colorOf,
    fileOf,
    fenOf,
    gameOver,
    generateMoves,
    inCheck,
    makeMove,
    parseFen,
    rankOf,
    sanOf,
    typeOf,
    unmakeMove,
} from '../src/engine/board.js';

/**
 * Format a move as UCI (from, to, optional promo piece letter).
 *
 * @param {import('../src/engine/board.js').Move} move - move to format
 * @returns {string} UCI string
 */
function uciOf(move) {
    const files = 'abcdefgh';
    const names = { 0: '', 2: 'n', 3: 'b', 4: 'r', 5: 'q' };
    const promo = move.promo === 0 ? '' : (names[typeOf(move.promo)] ?? '');

    return `${files[fileOf(move.from)]}${rankOf(move.from) + 1}${files[fileOf(move.to)]}${rankOf(move.to) + 1}${promo}`;
}

/**
 * Find the legal move matching a UCI string like 'e2e4' or 'e7e8q'.
 *
 * @param {import('../src/engine/board.js').State} state - position to search
 * @param {string} uci - move in UCI notation
 * @returns {import('../src/engine/board.js').Move} the matching legal move
 */
function findMove(state, uci) {
    const move = generateMoves(state).find((m) => uciOf(m) === uci);

    assert.ok(move, `no legal move ${uci}`);

    return move;
}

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

test('fool\'s mate is checkmate, black wins', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const ucis = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
    let result = null;

    for (const uci of ucis) {
        const move = findMove(state, uci);

        result = gameOver(state, 1);
        makeMove(state, move);
    }

    const end = gameOver(state, 1);

    assert.equal(end.over, true);
    assert.equal(end.result, 'black');
    assert.equal(end.reason, 'checkmate');
    assert.equal(result.over, false);
});

test('stalemate is a draw', () => {
    const end = gameOver(parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), 1);

    assert.deepEqual(end, { over: true, result: 'draw', reason: 'stalemate' });
});

test('fifty-move rule fires at halfmove 100', () => {
    const state = parseFen('4k3/8/8/8/8/8/8/R3K3 w - - 99 80');

    makeMove(state, findMove(state, 'a1a8'));

    const end = gameOver(state, 1);

    assert.equal(end.reason, 'fifty');
    assert.equal(end.result, 'draw');
});

test('threefold repetition fires on the third occurrence', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const ucis = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
    /* Seed the count with the initial position: the game starts at count 1. */
    const counts = new Map([[state.hash, 1]]);
    let end = gameOver(state, 1);

    assert.equal(end.over, false);

    for (const uci of ucis) {
        makeMove(state, findMove(state, uci));

        const hash = state.hash;

        counts.set(hash, (counts.get(hash) ?? 0) + 1);
        end = gameOver(state, counts.get(hash));
    }

    assert.equal(end.over, true);
    assert.equal(end.reason, 'threefold');
    assert.equal(end.result, 'draw');
});

test('insufficient material cases', () => {
    const insufficient = [
        '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
        '4k3/8/8/8/8/8/8/4KN2 w - - 0 1',
        '4k3/8/8/8/8/8/8/4KB2 w - - 0 1',
    ];

    for (const fen of insufficient) {
        const end = gameOver(parseFen(fen), 1);

        assert.equal(end.over, true, fen);
        assert.equal(end.reason, 'insufficient', fen);
    }

    const sufficient = [
        '4k3/8/8/8/8/8/8/4KR2 w - - 0 1',
        '4k3/8/8/8/8/8/8/4KNN1 w - - 0 1',
    ];

    for (const fen of sufficient) {
        assert.equal(gameOver(parseFen(fen), 1).over, false, fen);
    }
});

test('en-passant capture that exposes the king is illegal', () => {
    /* Black just played d7-d5 (ep=d6). Black rook a5, white Kh5, Pe5:
     * exd6 e.p. vacates rank 5 and exposes the king to the rook -> illegal.
     * e5e6 stays legal (the black pawn on d5 still blocks the rank). */
    const state = parseFen('4k3/8/8/r2pP2K/8/8/8/8 w - d6 0 1');
    const ucis = generateMoves(state).map((m) => uciOf(m));

    assert.ok(!ucis.includes('e5d6'), 'ep capture must be filtered');
    assert.ok(ucis.includes('e5e6'), 'push remains legal');
});

test('castling through check is illegal, castling other side legal', () => {
    const state = parseFen('4kr2/8/8/8/8/8/8/R3K3 w KQ - 0 1');
    const ucis = generateMoves(state).map((m) => uciOf(m));

    assert.ok(!ucis.includes('e1g1'), 'f1 is attacked by the f8 rook -> O-O illegal');
    assert.ok(ucis.includes('e1c1'), 'O-O-O legal: b1/c1/d1 empty and safe');
});

test('no castling out of check', () => {
    const state = parseFen('4r3/8/8/8/8/8/8/R3K3 w KQ - 0 1');
    const ucis = generateMoves(state).map((m) => uciOf(m));

    assert.ok(!ucis.includes('e1c1') && !ucis.includes('e1g1'));
});

test('SAN basics: pushes, captures, disambiguation', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

    assert.equal(sanOf(state, findMove(state, 'e2e4')), 'e4');
    assert.equal(sanOf(state, findMove(state, 'g1f3')), 'Nf3');
});

test('SAN knight disambiguation by file', () => {
    const state = parseFen('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1');

    assert.equal(sanOf(state, findMove(state, 'b1d2')), 'Nbd2');
    assert.equal(sanOf(state, findMove(state, 'f3d2')), 'Nfd2');
});

test('SAN rook check suffix', () => {
    const state = parseFen('3k4/8/8/8/8/8/8/R3K3 w - - 0 1');

    /* Ra1-a8: check along rank 8 against the king on d8 (it escapes to d7). */
    assert.equal(sanOf(state, findMove(state, 'a1a8')), 'Ra8+');
});

test('SAN castling', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

    for (const uci of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1']) {
        makeMove(state, findMove(state, uci));
    }

    /* White just played O-O on the previous ply; assert from a fresh line instead. */
    const fresh = parseFen('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1');

    assert.equal(sanOf(fresh, findMove(fresh, 'e1g1')), 'O-O');
    assert.equal(sanOf(fresh, findMove(fresh, 'e1c1')), 'O-O-O');
});

test('SAN promotion with check', () => {
    const state = parseFen('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');

    assert.equal(sanOf(state, findMove(state, 'a7a8q')), 'a8=Q+');
});

test('SAN scripted game (Italian setup with castling)', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const script = [
        ['e2e4', 'e4'],
        ['e7e5', 'e5'],
        ['g1f3', 'Nf3'],
        ['b8c6', 'Nc6'],
        ['f1c4', 'Bc4'],
        ['g8f6', 'Nf6'],
        ['e1g1', 'O-O'],
        ['f8c5', 'Bc5'],
        ['c4b5', 'Bb5'],
    ];

    for (const [uci, san] of script) {
        assert.equal(sanOf(state, findMove(state, uci)), san, uci);
        makeMove(state, findMove(state, uci));
    }
});
