/* Task 12 sound: WebAudio synth recipes. No assets, no libraries. */

const STORAGE_KEY = 'chessbot:muted';

/* Step recipes, timed in seconds from the call instant. */
const MOVE_STEPS = [
    { kind: 'thock', t: 0, dur: 0.05, gain: 0.25, cutoff: 600 },
    { kind: 'blip', type: 'sine', f0: 160, f1: 120, t: 0, dur: 0.07, gain: 0.2 },
];

/* Named sound recipes as flat step lists. */
const RECIPES = {
    move: MOVE_STEPS,
    capture: [
        { kind: 'thock', t: 0, dur: 0.05, gain: 0.35, cutoff: 500 },
        { kind: 'thock', t: 0.09, dur: 0.05, gain: 0.3, cutoff: 500 },
        { kind: 'blip', type: 'sine', f0: 130, f1: 90, t: 0, dur: 0.08, gain: 0.2 },
    ],
    castle: [
        ...MOVE_STEPS,
        { kind: 'thock', t: 0.08, dur: 0.05, gain: 0.2, cutoff: 600 },
    ],
    check: [
        { kind: 'blip', type: 'sine', f0: 1_175, f1: 1_175, t: 0, dur: 0.06, gain: 0.22 },
        { kind: 'blip', type: 'sine', f0: 1_175, f1: 1_175, t: 0.09, dur: 0.06, gain: 0.22 },
    ],
    promote: [
        { kind: 'blip', type: 'sine', f0: 400, f1: 900, t: 0, dur: 0.18, gain: 0.2 },
    ],
    win: [
        { kind: 'blip', type: 'sine', f0: 523, f1: 523, t: 0, dur: 0.1, gain: 0.22 },
        { kind: 'blip', type: 'sine', f0: 659, f1: 659, t: 0.11, dur: 0.1, gain: 0.22 },
        { kind: 'blip', type: 'sine', f0: 784, f1: 784, t: 0.22, dur: 0.1, gain: 0.22 },
    ],
    lose: [
        { kind: 'blip', type: 'sine', f0: 392, f1: 392, t: 0, dur: 0.1, gain: 0.22 },
        { kind: 'blip', type: 'sine', f0: 330, f1: 330, t: 0.11, dur: 0.1, gain: 0.22 },
        { kind: 'blip', type: 'sine', f0: 262, f1: 262, t: 0.22, dur: 0.1, gain: 0.22 },
    ],
    draw: [
        { kind: 'blip', type: 'sine', f0: 440, f1: 440, t: 0, dur: 0.12, gain: 0.18 },
        { kind: 'blip', type: 'sine', f0: 440, f1: 440, t: 0.15, dur: 0.12, gain: 0.18 },
    ],
    lowtime: [
        { kind: 'blip', type: 'sine', f0: 1_000, f1: 1_000, t: 0, dur: 0.04, gain: 0.15 },
    ],
};

/**
 * Read the persisted mute flag.
 *
 * @returns {boolean} true when sound was muted last session
 */
function readMuted() {
    try {
        return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
        return false;
    }
}

/**
 * Persist the mute flag, ignoring storage failures (private mode).
 *
 * @param {boolean} muted - new mute state
 * @returns {void}
 */
function writeMuted(muted) {
    try {
        localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
        /* storage unavailable; mute stays session-only */
    }
}

/**
 * One oscillator voice: frequency slide plus fast attack/decay envelope.
 *
 * @param {AudioContext} ctx - live audio context
 * @param {AudioNode} out - destination node
 * @param {object} opts - voice recipe
 * @param {string} opts.type - oscillator type
 * @param {number} opts.f0 - start frequency in Hz
 * @param {number} opts.f1 - end frequency in Hz
 * @param {number} opts.t0 - start time in seconds
 * @param {number} opts.dur - duration in seconds
 * @param {number} opts.gain - peak gain
 * @returns {void}
 */
function blip(ctx, out, opts) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.f0, opts.t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(opts.f1, 1), opts.t0 + opts.dur);

    env.gain.setValueAtTime(0, opts.t0);
    env.gain.linearRampToValueAtTime(opts.gain, opts.t0 + 0.005);
    env.gain.exponentialRampToValueAtTime(0.000_1, opts.t0 + opts.dur);

    osc.connect(env).connect(out);
    osc.start(opts.t0);
    osc.stop(opts.t0 + opts.dur + 0.02);
}

/**
 * Board-contact thock: white noise through a lowpass with a fast decay.
 *
 * @param {AudioContext} ctx - live audio context
 * @param {AudioNode} out - destination node
 * @param {object} opts - thock recipe
 * @param {number} opts.t0 - start time in seconds
 * @param {number} opts.dur - duration in seconds
 * @param {number} opts.gain - peak gain
 * @param {number} opts.cutoff - lowpass cutoff in Hz
 * @returns {void}
 */
function thock(ctx, out, opts) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * opts.dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);

    for (let i = 0; i < len; i += 1) {
        data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    src.buffer = buf;
    filter.type = 'lowpass';
    filter.frequency.value = opts.cutoff;

    env.gain.setValueAtTime(opts.gain, opts.t0);
    env.gain.exponentialRampToValueAtTime(0.000_1, opts.t0 + opts.dur);

    src.connect(filter).connect(env).connect(out);
    src.start(opts.t0);
}

/**
 * Run one recipe's step list against the context.
 *
 * @param {AudioContext} ctx - live audio context
 * @param {AudioNode} out - destination node
 * @param {object[]} steps - flat voice steps
 * @param {number} t - recipe start time in seconds
 * @returns {void}
 */
function playSteps(ctx, out, steps, t) {
    for (const step of steps) {
        if (step.kind === 'thock') {
            thock(ctx, out, { t0: t + step.t, dur: step.dur, gain: step.gain, cutoff: step.cutoff });
        } else {
            blip(ctx, out, { type: step.type, f0: step.f0, f1: step.f1, t0: t + step.t, dur: step.dur, gain: step.gain });
        }
    }
}

/**
 * Create the synth: lazy AudioContext, persisted mute, named recipes.
 *
 * @returns {object} audio controller with play, setMuted, isMuted, unlock
 */
export function createAudio() {
    let ctx = null;
    let muted = readMuted();

    /**
     * Build the AudioContext on first use; null when the browser lacks it.
     *
     * @returns {AudioContext|null} live context or null
     */
    function ensureCtx() {
        if (ctx !== null) {
            return ctx;
        }

        const Ctor = globalThis.AudioContext;

        if (Ctor === undefined) {
            return null;
        }

        try {
            ctx = new Ctor();
        } catch {
            ctx = null;
        }

        return ctx;
    }

    /**
     * Play one named sound if unmuted and the context is running.
     *
     * @param {string} name - recipe name
     * @returns {void}
     */
    function play(name) {
        const steps = RECIPES[name];

        if (muted || steps === undefined) {
            return;
        }

        const live = ensureCtx();

        if (live === null || live.state === 'suspended') {
            return;
        }

        playSteps(live, live.destination, steps, live.currentTime + 0.01);
    }

    /**
     * Set and persist the mute flag.
     *
     * @param {boolean} next - new mute state
     * @returns {void}
     */
    function setMuted(next) {
        muted = next;
        writeMuted(muted);
    }

    /**
     * Current mute flag.
     *
     * @returns {boolean} true when muted
     */
    function isMuted() {
        return muted;
    }

    /**
     * Resume a suspended context after a user gesture.
     *
     * @returns {void}
     */
    function unlock() {
        const live = ensureCtx();

        if (live !== null && live.state === 'suspended') {
            live.resume();
        }
    }

    return { play, setMuted, isMuted, unlock };
}
