/* PGN export and share-link encoding (Task 11): pure module, no DOM. */

/* Wrap width for PGN movetext lines. */
const PGN_WRAP = 80;

/* Share hash prefix and move sanity pattern. */
const SHARE_PREFIX = '#g=';
const UCI_PATTERN = /^(?:[a-h][1-8]){2}[bnqr]?$/;

/**
 * Base64url-encode UTF-8 bytes (names may be non-ASCII).
 *
 * @param {Uint8Array} bytes - bytes to encode
 * @returns {string} unpadded base64url text
 */
function bytesToB64Url(bytes) {
    let binary = '';

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/**
 * Decode unpadded base64url text back to UTF-8 bytes.
 *
 * @param {string} text - base64url text
 * @returns {Uint8Array|null} decoded bytes, or null when invalid
 */
function b64UrlToBytes(text) {
    try {
        const pad = text.length % 4 === 0 ? '' : '='.repeat(4 - (text.length % 4));
        const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/') + pad);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }

        return bytes;
    } catch {
        return null;
    }
}

/**
 * Escape text from a share link for use in a PGN tag value.
 *
 * @param {string} value - tag value
 * @returns {string} escaped single-line value
 */
function escapePgnTag(value) {
    return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll(/[\n\r]+/g, ' ');
}

/**
 * Render a game as a PGN string.
 *
 * @param {object} game - game metadata
 * @param {string} game.dateIso - dotted date, e.g. '2026.12.12'
 * @param {string} game.whiteName - white player name
 * @param {string} game.blackName - black player name
 * @param {string} game.result - result token from the game or share link
 * @param {string[]} game.sanList - SAN tokens in order
 * @param {string} game.tcLabel - time control label for the tag
 * @returns {string} PGN document
 */
function toPgn(game) {
    const result = game.result === '0.5-0.5' ? '1/2-1/2' : game.result;
    const resultToken = ['1-0', '0-1', '1/2-1/2'].includes(result) ? result : '*';
    const tokens = [];

    for (let i = 0; i < game.sanList.length; i += 1) {
        if (i % 2 === 0) {
            tokens.push(`${i / 2 + 1}.`);
        }

        tokens.push(game.sanList[i]);
    }

    tokens.push(resultToken);

    const lines = [];
    let line = '';

    for (const token of tokens) {
        if (line.length > 0 && line.length + 1 + token.length > PGN_WRAP) {
            lines.push(line);
            line = token;
        } else {
            line = line.length === 0 ? token : `${line} ${token}`;
        }
    }

    if (line.length > 0) {
        lines.push(line);
    }

    return [
        '[Event "Casual game"]',
        '[Site "Local"]',
        `[Date "${game.dateIso}"]`,
        `[White "${escapePgnTag(game.whiteName)}"]`,
        `[Black "${escapePgnTag(game.blackName)}"]`,
        `[Result "${resultToken}"]`,
        `[TimeControl "${escapePgnTag(game.tcLabel)}"]`,
        '',
        ...lines,
        '',
    ].join('\n');
}

/**
 * Encode a share payload as a location hash.
 *
 * @param {object} payload - share payload {v, tc, result, white, black, moves}
 * @returns {string} hash starting with '#g='
 */
function encodeShare(payload) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));

    return SHARE_PREFIX + bytesToB64Url(bytes);
}

/**
 * Decode a share hash, rejecting anything malformed.
 *
 * @param {string} hash - location hash such as '#g=...'
 * @returns {object|null} payload, or null when malformed
 */
function decodeShare(hash) {
    if (!hash.startsWith(SHARE_PREFIX)) {
        return null;
    }

    const bytes = b64UrlToBytes(hash.slice(SHARE_PREFIX.length));

    if (bytes === null) {
        return null;
    }

    let payload;

    try {
        payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return null;
    }

    if (payload === null || typeof payload !== 'object') {
        return null;
    }

    if (payload.v !== 1 || !Array.isArray(payload.moves)) {
        return null;
    }

    if (typeof payload.tc !== 'string' || typeof payload.result !== 'string') {
        return null;
    }

    if (typeof payload.white !== 'string' || typeof payload.black !== 'string') {
        return null;
    }

    for (const move of payload.moves) {
        if (typeof move !== 'string' || !UCI_PATTERN.test(move)) {
            return null;
        }
    }

    return { v: 1, tc: payload.tc, result: payload.result, white: payload.white, black: payload.black, moves: payload.moves };
}

export {
    decodeShare,
    encodeShare,
    toPgn,
};
