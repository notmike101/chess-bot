import assert from 'node:assert/strict';
import { test } from 'vitest';
import { generateMoves, makeMove, parseFen } from '../src/engine/board.js';
import { evaluateWhite, pickMove, searchBest, SKILL_DEFAULTS } from '../src/engine/search.js';

test('finds mate in one', () => {
    const state = parseFen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
    const result = searchBest(state, { budgetMs: 2_000 });

    assert.equal(result.best.from, 0); /* a1 */
    assert.equal(result.best.to, 56); /* a8 = 7 * 8 + 0 */
    assert.ok(result.scoreCp > 50_000, 'mate score');
});

test('captures a free queen', () => {
    const state = parseFen('4k3/8/8/3q4/8/8/8/2K4B w - - 0 1');
    const result = searchBest(state, { budgetMs: 2_000 });

    assert.equal(result.best.from, 7); /* h1 */
    assert.equal(result.best.to, 35); /* d5 = 4 * 8 + 3 */
    /* Plan threshold was > 700, unreachable: bishop takes queen and K+B vs K
     * evaluates near +350 (PIECE_VALUES bishop 330 + PST). */
    assert.ok(result.scoreCp > 300, 'wins the queen');
});

test('evaluateWhite is sane on the start position', () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

    assert.ok(Math.abs(evaluateWhite(state)) <= 60);
});

test('pickMove returns legal moves across random play (skill + fuzz)', { timeout: 30_000 }, () => {
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    let seed = 12_345;
    /**
     * Deterministic LCG in [0,1) for reproducible fuzz play.
     *
     * @returns {number} pseudorandom float
     */
    const rng = () => {
        seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;

        return seed / 2 ** 32;
    };

    for (let i = 0; i < 150; i += 1) {
        const moves = generateMoves(state);

        assert.ok(moves.length > 0, 'fuzz reached a terminal position');

        const chosen = pickMove(state, { skill: SKILL_DEFAULTS, rng, budgetMs: 30 });

        assert.ok(
            moves.some((m) => m.from === chosen.from && m.to === chosen.to && m.promo === chosen.promo),
            'chosen move must be legal',
        );

        makeMove(state, rng() < 0.5 ? moves[Math.floor(rng() * moves.length)] : chosen);

        if (generateMoves(state).length === 0) {
            break;
        }
    }
});
