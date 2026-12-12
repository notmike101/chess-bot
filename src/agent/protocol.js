/* Wire protocol v1 for the external-agent relay: constructors and validators. */

const PROTOCOL_VERSION = 1;

/* UCI move with optional promotion piece: e2e4, e7e8q. */
const UCI_RE = /^(?:[a-h][1-8]){2}[bnqr]?$/;

/**
 * Page -> agent hello announcing the bot's seat.
 *
 * @param {{botColor: 'w'|'b', url: string}} info - bot color and page url
 * @returns {object} protocol message
 */
function makeHello({ botColor, url }) {
    return { v: PROTOCOL_VERSION, type: 'hello', botColor, url };
}

/**
 * Page -> agent state push for the live game.
 *
 * @param {{fen: string, turn: 'w'|'b', legal: string[], phase: string, moveNo: number, tc: string, clocks: {whiteMs: number, blackMs: number}}} info - state fields
 * @returns {object} protocol message
 */
function makeState({ fen, turn, legal, phase, moveNo, tc, clocks }) {
    return { v: PROTOCOL_VERSION, type: 'state', fen, turn, legal, phase, moveNo, tc, clocks };
}

/**
 * Page -> agent terminal frame.
 *
 * @param {{result: string, reason: string}} info - share result token and reason
 * @returns {object} protocol message
 */
function makeGameover({ result, reason }) {
    return { v: PROTOCOL_VERSION, type: 'gameover', result, reason };
}

/**
 * Page -> agent rejection of one agent message.
 *
 * @param {{code: string, detail: string}} info - error code and detail
 * @returns {object} protocol message
 */
function makeError({ code, detail }) {
    return { v: PROTOCOL_VERSION, type: 'error', code, detail };
}

/**
 * Parse and shape-check one agent message from a relay frame body.
 *
 * @param {string} body - raw relay frame body
 * @returns {{ok: true, msg: object}|{ok: false, code: string}} parsed message or error code
 */
function parseAgentMessage(body) {
    let msg;

    try {
        msg = JSON.parse(body);
    } catch {
        return { ok: false, code: 'bad-json' };
    }

    if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
        return { ok: false, code: 'bad-json' };
    }

    if (msg.v !== PROTOCOL_VERSION) {
        return { ok: false, code: 'bad-version' };
    }

    if (msg.type !== 'move' && msg.type !== 'resign' && msg.type !== 'ping') {
        return { ok: false, code: 'unknown-type' };
    }

    if (msg.type === 'move' && (typeof msg.uci !== 'string' || !UCI_RE.test(msg.uci))) {
        return { ok: false, code: 'bad-uci' };
    }

    return { ok: true, msg };
}

/**
 * Gate one parsed agent message against live game context.
 *
 * @param {object} msg - message from parseAgentMessage
 * @param {{legal: string[], turn: 'w'|'b', phase: string, botColor: 'w'|'b'}} ctx - live game context
 * @returns {{ok: true}|{ok: false, code: string, detail: string}} verdict
 */
function validateAgentMessage(msg, ctx) {
    if (msg.type === 'ping') {
        return { ok: true };
    }

    if (ctx.phase === 'over' || ctx.phase === 'setup') {
        return { ok: false, code: 'not-live', detail: `phase is ${ctx.phase}` };
    }

    if (msg.type === 'resign') {
        return { ok: true };
    }

    if (ctx.phase !== 'botThinking' || ctx.turn !== ctx.botColor) {
        return { ok: false, code: 'not-your-turn', detail: `phase ${ctx.phase}, turn ${ctx.turn}` };
    }

    if (!ctx.legal.includes(msg.uci)) {
        return { ok: false, code: 'illegal', detail: msg.uci };
    }

    return { ok: true };
}

export {
    makeError,
    makeGameover,
    makeHello,
    makeState,
    parseAgentMessage,
    PROTOCOL_VERSION,
    UCI_RE,
    validateAgentMessage,
};
