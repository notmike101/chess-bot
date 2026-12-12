/* npm run selfplay — bot vs random legal mover. Env: GAMES (default 10),
   BUDGET_MS (default 100), SEED (default 1). Exits 1 if wins < ceil(0.9*GAMES). */
import { BLACK, generateMoves, gameOver, makeMove, parseFen, WHITE } from '../src/engine/board.js';
import { pickMove } from '../src/engine/search.js';

const GAMES = Number(process.env.GAMES ?? 10);
const BUDGET_MS = Number(process.env.BUDGET_MS ?? 100);
let seed = Number(process.env.SEED ?? 1);

/**
 * Deterministic LCG in [0,1).
 *
 * @returns {number} pseudorandom float
 */
function rng() {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;

    return seed / 2 ** 32;
}

/**
 * Play one game; bot color alternates by game index.
 *
 * @param {number} gameIndex - even means the bot plays White
 * @returns {string} 'win' | 'loss' | 'draw' from the BOT's perspective
 */
function playGame(gameIndex) {
    const botColor = gameIndex % 2 === 0 ? WHITE : BLACK;
    const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const counts = new Map();

    for (let ply = 0; ply < 400; ply += 1) {
        const moves = generateMoves(state);

        counts.set(state.hash, (counts.get(state.hash) ?? 0) + 1);

        const end = gameOver(state, counts.get(state.hash));

        if (end.over) {
            if (end.result === 'draw') {
                return 'draw';
            }

            return end.result === (botColor === WHITE ? 'white' : 'black') ? 'win' : 'loss';
        }

        const move = state.turn === botColor
            ? pickMove(state, { budgetMs: BUDGET_MS, rng })
            : moves[Math.floor(rng() * moves.length)];

        makeMove(state, move);
    }

    return 'draw';
}

let wins = 0;

for (let i = 0; i < GAMES; i += 1) {
    const outcome = playGame(i);

    if (outcome === 'win') {
        wins += 1;
    }

    console.log(`game ${i + 1}/${GAMES}: ${outcome}`);
}

console.log(`bot wins ${wins}/${GAMES}`);
process.exitCode = wins >= Math.ceil(0.9 * GAMES) ? 0 : 1;
