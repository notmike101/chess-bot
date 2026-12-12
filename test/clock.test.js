import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
    applyIncrement,
    createClock,
    flagFall,
    tickClock,
    timeoutResult,
    TIME_CONTROLS,
} from '../src/clock.js';
import { BLACK, WHITE } from '../src/engine/board.js';

test('clock ticks the active side only', () => {
    const clock = createClock(TIME_CONTROLS['5+0']);

    clock.lastNow = 0;
    tickClock(clock, WHITE, 1_000);
    assert.equal(clock.whiteMs, 299_000);
    assert.equal(clock.blackMs, 300_000);
    tickClock(clock, BLACK, 2_500);
    assert.equal(clock.blackMs, 298_500);
    assert.equal(clock.whiteMs, 299_000);
});

test('increment applies after a move', () => {
    const clock = createClock(TIME_CONTROLS['3+2']);

    clock.lastNow = 0;
    tickClock(clock, WHITE, 5_000);
    applyIncrement(clock, WHITE);
    assert.equal(clock.whiteMs, 177_000);
});

test('unlimited clocks never tick', () => {
    const clock = createClock(TIME_CONTROLS.unlimited);

    clock.lastNow = 0;
    tickClock(clock, WHITE, 999_999);
    assert.equal(clock.whiteMs, 0);
    assert.equal(clock.blackMs, 0);
    assert.equal(flagFall(clock), null);
});

test('flag fall and timeout resolution', () => {
    const clock = createClock(TIME_CONTROLS['5+0']);

    clock.lastNow = 0;
    tickClock(clock, WHITE, 400_000);
    assert.equal(flagFall(clock), WHITE);
    assert.equal(timeoutResult(WHITE, true), 'win');
    assert.equal(timeoutResult(WHITE, false), 'draw');
});

test('sub-minute bullet controls start and tick', () => {
    const clock = createClock(TIME_CONTROLS['30s']);

    clock.lastNow = 0;
    tickClock(clock, WHITE, 1_000);
    assert.equal(clock.whiteMs, 29_000);
    assert.equal(clock.blackMs, 30_000);
});
