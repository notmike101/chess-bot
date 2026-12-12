/* npm run calibrate — measure human move quality from data/games/recent.pgn
   (fetched by tools/fetch-games.mjs) and compare the bot's skill-model
   metrics on the SAME cached search roots (selection measured on identical
   information, no second search). Env: GAME_LIMIT (200), PLIES (60),
   BUDGET_MS (50), SAMPLE_STRIDE (5), PLAYER (notmike101). Prints a report;
   SKILL_DEFAULTS is only edited by hand when the verdict is out of band. */
import { readFileSync } from 'node:fs';
import { BLACK, makeMove, parseFen, WHITE } from '../src/engine/board.js';
import { applySkill, searchBest, SKILL_DEFAULTS } from '../src/engine/search.js';
import { pgnGames, replaySan } from './replay.mjs';

const GAME_LIMIT = Number(process.env.GAME_LIMIT ?? 200);
const PLIES = Number(process.env.PLIES ?? 60);
const BUDGET_MS = Number(process.env.BUDGET_MS ?? 50);
const SAMPLE_STRIDE = Number(process.env.SAMPLE_STRIDE ?? 5);
const PLAYER = (process.env.PLAYER ?? 'notmike101').toLowerCase();
const PGN_PATH = 'data/games/recent.pgn';
const CP_CAP = 1_000; /* mate scores are ±1e6; the cap keeps one missed or allowed mate from dominating the ACPL mean */

/**
 * Deterministic LCG factory in [0,1), same generator as tools/selfplay.mjs.
 *
 * @param {number} initial - seed value
 * @returns {function(): number} fresh pseudorandom source
 */
function makeRng(initial) {
    let seed = initial;

    return () => {
        seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;

        return seed / 2 ** 32;
    };
}

/**
 * Whether two moves are the same square move, promotion included.
 *
 * @param {object} a - first move
 * @param {object} b - second move
 * @returns {boolean} true when from, to and promo all match
 */
function sameMove(a, b) {
    return a.from === b.from && a.to === b.to && a.promo === b.promo;
}

/**
 * Loss of a move on a scored root: best score minus this move's score,
 * capped at CP_CAP so mate scores cannot dominate the ACPL mean. A missed
 * or allowed mate still counts as a blunder, since the cap exceeds the
 * 100cp blunder threshold.
 *
 * @param {Array<{move: object, scoreCp: number}>} root - scored root list, best first
 * @param {object} move - move to look up
 * @returns {number} centipawns lost versus the best move, capped at CP_CAP
 */
function scoreLoss(root, move) {
    const entry = root.find((r) => sameMove(r.move, move));

    return Math.min(root[0].scoreCp - (entry ? entry.scoreCp : 0), CP_CAP);
}

/**
 * Relative error of a metric versus the human baseline, guarded against a
 * zero baseline (any nonzero bot metric counts as 10 there).
 *
 * @param {number} value - bot metric
 * @param {number} baseline - human metric
 * @returns {number} relative error
 */
function relErr(value, baseline) {
    if (baseline === 0) {
        return value === 0 ? 0 : 10;
    }

    return Math.abs(value - baseline) / baseline;
}

/**
 * Whether the bot metric sits within [0.75x, 1.33x] of the human baseline.
 *
 * @param {number} value - bot metric
 * @param {number} baseline - human metric
 * @returns {boolean} true when within the band
 */
function withinBand(value, baseline) {
    return baseline === 0 ? value === 0 : value >= 0.75 * baseline && value <= 1.33 * baseline;
}

/**
 * Metrics of a skill parameter set over cached roots, using a fresh seeded rng.
 *
 * @param {Array<Array<{move: object, scoreCp: number}>>} cachedRoots - scored roots, best first
 * @param {object} skill - parameters with blunderChance and blunderWindowCp
 * @returns {{blunderRate: number, acpl: number}} share of losses >= 100cp and mean loss in cp
 */
function skillMetrics(cachedRoots, skill) {
    const rng = makeRng(42);
    let blunders = 0;
    let total = 0;

    for (const root of cachedRoots) {
        const chosen = applySkill(root, skill, rng);
        const loss = scoreLoss(root, chosen);

        blunders += loss >= 100 ? 1 : 0;
        total += loss;
    }

    return {
        blunderRate: blunders / cachedRoots.length,
        acpl: total / cachedRoots.length,
    };
}

/**
 * Load games, replay them, measure human versus bot move quality, report,
 * and grid-search a suggested SKILL_DEFAULTS override when out of band.
 *
 * @returns {void}
 */
function main() {
    let raw;

    try {
        raw = readFileSync(PGN_PATH, 'utf8');
    } catch {
        console.error('data/games/recent.pgn missing — run npm run fetch-games first');
        process.exit(1);
    }

    const humanLosses = [];
    const cachedRoots = [];
    let gamesUsed = 0;
    let corrupt = 0;

    for (const game of pgnGames(raw)) {
        if (gamesUsed >= GAME_LIMIT) {
            break;
        }

        const isWhite = game.white.toLowerCase() === PLAYER;
        const isBlack = game.black.toLowerCase() === PLAYER;

        if (!isWhite && !isBlack) {
            continue;
        }

        const userColor = isWhite ? WHITE : BLACK;
        const state = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
        const gameLosses = [];
        const gameRoots = [];
        let corruptGame = false;
        let ply = 0;

        for (const token of game.tokens) {
            const move = replaySan(state, token);

            if (move === null) {
                corruptGame = true;
                break;
            }

            if (state.turn === userColor && ply < PLIES) {
                const res = searchBest(state, { budgetMs: BUDGET_MS });

                gameLosses.push(scoreLoss(res.root, move));

                if (ply % SAMPLE_STRIDE === 0) {
                    gameRoots.push(res.root);
                }
            }

            makeMove(state, move);
            ply += 1;
        }

        if (corruptGame) {
            corrupt += 1;
            continue;
        }

        gamesUsed += 1;
        humanLosses.push(...gameLosses);
        cachedRoots.push(...gameRoots);
    }

    if (humanLosses.length === 0) {
        console.log('no user games with repliable moves — keeping SKILL_DEFAULTS');

        return;
    }

    const humanBlunderRate = humanLosses.filter((loss) => loss >= 100).length / humanLosses.length;
    const humanAcpl = humanLosses.reduce((sum, loss) => sum + loss, 0) / humanLosses.length;
    const bot = cachedRoots.length > 0
        ? skillMetrics(cachedRoots, SKILL_DEFAULTS)
        : { blunderRate: 0, acpl: 0 };

    console.log(`games used: ${gamesUsed} (corrupt skipped: ${corrupt})`);
    console.log(`human moves: ${humanLosses.length}, bot cached samples: ${cachedRoots.length}`);
    console.log(`human: blunderRate ${(humanBlunderRate * 100).toFixed(1)}%  acpl ${humanAcpl.toFixed(1)}cp`);
    console.log(`bot:   blunderRate ${(bot.blunderRate * 100).toFixed(1)}%  acpl ${bot.acpl.toFixed(1)}cp`);

    if (withinBand(bot.blunderRate, humanBlunderRate) && withinBand(bot.acpl, humanAcpl)) {
        console.log('verdict: KEEP DEFAULTS (bot within [0.75x, 1.33x] of human on both metrics)');

        return;
    }

    let best = null;
    let bestErr = Infinity;

    for (let i = 1; i <= 16; i += 1) {
        const chance = Number((i * 0.02).toFixed(2));

        for (let window = 40; window <= 160; window += 20) {
            const skill = { ...SKILL_DEFAULTS, blunderChance: chance, blunderWindowCp: window };
            const metrics = skillMetrics(cachedRoots, skill);
            const err = relErr(metrics.blunderRate, humanBlunderRate) + relErr(metrics.acpl, humanAcpl);

            if (err < bestErr) {
                bestErr = err;
                best = { chance, window, metrics };
            }
        }
    }

    console.log('verdict: OUT OF BAND');
    console.log(`suggested SKILL_DEFAULTS: blunderChance ${best.chance}, blunderWindowCp ${best.window}`);
    console.log(`suggested metrics: blunderRate ${(best.metrics.blunderRate * 100).toFixed(1)}%  acpl ${best.metrics.acpl.toFixed(1)}cp`);
}

main();
