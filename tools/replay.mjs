/* PGN replay helpers for calibration. The engine's own sanOf is the SAN
   parser: replaySan matches a SAN token against the legal moves of the
   current position, so no independent SAN grammar is duplicated. */
import { generateMoves, sanOf } from '../src/engine/board.js';

/**
 * Strip PGN decoration from a movetext: {...} comments (may span lines),
 * ;... line comments, [Tag "value"] headers, move numbers with optional
 * '...', and result tokens; return the remaining SAN tokens in order.
 *
 * @param {string} text - raw PGN movetext (headers tolerated)
 * @returns {string[]} SAN tokens in play order
 */
function tokenizeMovetext(text) {
    const cleaned = text
        .replaceAll(/{[^}]*}/gs, ' ')
        .replaceAll(/;[^\n]*/g, ' ')
        .replaceAll(/^\[[^\]]*]\s*$/gm, ' ')
        .replaceAll(/\d+\.(\.\.)?/g, ' ')
        .replaceAll(/\b(1-0|0-1|1\/2-1\/2)\b/g, ' ');

    return cleaned.split(/\s+/).filter((token) => token !== '' && token !== '*');
}

/**
 * Find the legal move whose SAN equals the given token.
 *
 * @param {import('../src/engine/board.js').State} state - position before the move
 * @param {string} san - SAN token such as 'Nf3' or 'exd6'
 * @returns {import('../src/engine/board.js').Move|null} matching move, or null
 */
function replaySan(state, san) {
    return generateMoves(state).find((m) => sanOf(state, m) === san) ?? null;
}

/**
 * Split a concatenated PGN file into games.
 *
 * @param {string} rawText - full PGN text, possibly many games
 * @returns {Array<{white: string, black: string, tokens: string[]}>} games with player names and SAN tokens
 */
function pgnGames(rawText) {
    const games = [];

    for (const chunk of rawText.split(/(?=^\[Event )/m)) {
        if (!chunk.includes('[White ')) {
            continue;
        }

        games.push({
            white: /\[White "([^"]*)"]/.exec(chunk)?.[1] ?? '',
            black: /\[Black "([^"]*)"]/.exec(chunk)?.[1] ?? '',
            tokens: tokenizeMovetext(chunk),
        });
    }

    return games;
}

export {
    tokenizeMovetext,
    replaySan,
    pgnGames,
};
