import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evalBarFraction, formatClockMs } from '../src/ui/format.js';
import { navPly } from '../src/ui/panels.js';

test('eval bar fraction is monotonic and clamped', () => {
    assert.equal(evalBarFraction(0), 0.5);
    assert.ok(evalBarFraction(200) > 0.5);
    assert.ok(evalBarFraction(-200) < 0.5);
    assert.equal(evalBarFraction(100_000), evalBarFraction(800));
    assert.equal(evalBarFraction(-100_000), evalBarFraction(-800));
});

test('clock formatting', () => {
    assert.equal(formatClockMs(0), '0:00');
    assert.equal(formatClockMs(65_000), '1:05');
    assert.equal(formatClockMs(599_000), '9:59');
    assert.equal(formatClockMs(3_600_000), '1:00:00');
    assert.equal(formatClockMs(-5), '0:00');
});

test('navPly clamps at both ends', () => {
    assert.equal(navPly(0, 10, 'prev'), 0);
    assert.equal(navPly(0, 10, 'next'), 1);
    assert.equal(navPly(10, 10, 'next'), 10);
    assert.equal(navPly(5, 10, 'first'), 0);
    assert.equal(navPly(5, 10, 'last'), 10);
});
