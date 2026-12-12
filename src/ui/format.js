/* Pure display math (Task 10): clock text and eval bar fraction. */

/**
 * Milliseconds as clock text: `m:ss` under an hour, else `h:mm:ss`.
 *
 * @param {number} ms - remaining milliseconds (negatives clamp to zero)
 * @returns {string} formatted clock text
 */
function formatClockMs(ms) {
    const total = Math.max(0, Math.floor(ms / 1_000));
    const hours = Math.floor(total / 3_600);
    const minutes = Math.floor((total % 3_600) / 60);
    const seconds = total % 60;

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }

    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Eval bar fill fraction: 0.5 at parity, clamped at +-800 centipawns.
 *
 * @param {number} cp - evaluation in centipawns, white-positive
 * @returns {number} fraction in [0, 1]
 */
function evalBarFraction(cp) {
    const clamped = Math.min(800, Math.max(-800, cp));

    return 0.5 + 0.5 * Math.tanh(clamped / 400);
}

export {
    evalBarFraction,
    formatClockMs,
};
