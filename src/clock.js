/* Clock arithmetic for timed games (Task 10): pure module, no DOM, no engine. */
import { BLACK, WHITE } from './engine/board.js';

/**
 * Time controls keyed by the select option value; `unlimited` is null so the
 * clock object never runs.
 */
const TIME_CONTROLS = {
    unlimited: null,
    '3+2': { initialMs: 180_000, incrementMs: 2_000 },
    '5+0': { initialMs: 300_000, incrementMs: 0 },
    '10+0': { initialMs: 600_000, incrementMs: 0 },
};

/**
 * Fresh clock for a time control.
 *
 * @param {{initialMs: number, incrementMs: number}|null} tc - time control or null
 * @returns {{tc: {initialMs: number, incrementMs: number}|null, whiteMs: number, blackMs: number, lastNow: number}} clock state
 */
function createClock(tc) {
    const initialMs = tc?.initialMs ?? 0;

    return { tc, whiteMs: initialMs, blackMs: initialMs, lastNow: 0 };
}

/**
 * Deduct elapsed time from the side to move (no-op when unlimited).
 *
 * @param {object} clock - clock state, mutated in place
 * @param {number} color - side to move
 * @param {number} nowMs - current timestamp in ms
 * @returns {void}
 */
function tickClock(clock, color, nowMs) {
    if (!clock.tc) {
        return;
    }

    const elapsed = Math.max(0, nowMs - clock.lastNow);

    clock.lastNow = nowMs;

    if (color === WHITE) {
        clock.whiteMs = Math.max(0, clock.whiteMs - elapsed);
    } else {
        clock.blackMs = Math.max(0, clock.blackMs - elapsed);
    }
}

/**
 * Add the time control's increment to the side that just moved.
 *
 * @param {object} clock - clock state, mutated in place
 * @param {number} color - side that played the move
 * @returns {void}
 */
function applyIncrement(clock, color) {
    if (!clock.tc) {
        return;
    }

    if (color === WHITE) {
        clock.whiteMs += clock.tc.incrementMs;
    } else {
        clock.blackMs += clock.tc.incrementMs;
    }
}

/**
 * The color whose flag fell, or null while both sides still have time.
 *
 * @param {object} clock - clock state
 * @returns {number|null} WHITE, BLACK, or null
 */
function flagFall(clock) {
    if (!clock.tc) {
        return null;
    }

    if (clock.whiteMs <= 0) {
        return WHITE;
    }

    if (clock.blackMs <= 0) {
        return BLACK;
    }

    return null;
}

/**
 * Classify a flag fall: the faller's opponent only wins with winning material.
 *
 * @param {number} fallerColor - color whose flag fell
 * @param {boolean} opponentHasWinningMaterial - whether the opponent can still win
 * @returns {'win'|'draw'} 'win' when the game resolves to a win, else 'draw'
 */
function timeoutResult(fallerColor, opponentHasWinningMaterial) {
    void fallerColor;

    return opponentHasWinningMaterial ? 'win' : 'draw';
}

export {
    applyIncrement,
    createClock,
    flagFall,
    tickClock,
    timeoutResult,
    TIME_CONTROLS,
};
