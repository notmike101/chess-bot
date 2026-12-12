/* Search and skill model: negamax with alpha-beta pruning, quiescence with
   check evasion, iterative deepening under a wall-clock budget, PST static
   evaluation, and the ~1000 ELO skill model (score jitter + blunder window).

   Documented simplifications: no castling-phased king safety (the king PST
   is the only king term), and board.js hashes the ep file whenever an ep
   square exists, so repetition counts can differ slightly from FIDE. */
import {
    BISHOP,
    KING,
    WHITE,
    colorOf,
    fileOf,
    generateMoves,
    inCheck,
    makeMove,
    rankOf,
    typeOf,
    unmakeMove,
} from './board.js';

/* Contract values (Engine API Contract). */
const PIECE_VALUES = { 1: 100, 2: 320, 3: 330, 4: 500, 5: 900 };
const SKILL_DEFAULTS = { blunderChance: 0.32, blunderWindowCp: 160, jitterCp: 10, budgetMs: 400 };

/* Search tuning: mate score scale, depth cap, quiescence cap, bishop pair. */
const MATE = 1_000_000;
const MAX_DEPTH = 8;
const QUIESCE_MAX = 32;
const BISHOP_PAIR = 30;

/* Piece-square tables (simplified evaluation, midgame), White's view,
   row 0 = rank 8. Index a white piece on sq as PST[type][7 - rankOf(sq)][fileOf(sq)]
   and a black piece as PST[type][rankOf(sq)][fileOf(sq)]; with this mirroring
   the start position evaluates to exactly 0. */
const PST = [
    [], /* 0: unused, empty-square placeholder */
    [ /* pawn */
        [0, 0, 0, 0, 0, 0, 0, 0],
        [50, 50, 50, 50, 50, 50, 50, 50],
        [10, 10, 20, 30, 30, 20, 10, 10],
        [5, 5, 10, 25, 25, 10, 5, 5],
        [0, 0, 0, 20, 20, 0, 0, 0],
        [5, -5, -10, 0, 0, -10, -5, 5],
        [5, 10, 10, -20, -20, 10, 10, 5],
        [0, 0, 0, 0, 0, 0, 0, 0],
    ],
    [ /* knight */
        [-50, -40, -30, -30, -30, -30, -40, -50],
        [-40, -20, 0, 0, 0, 0, -20, -40],
        [-30, 0, 10, 15, 15, 10, 0, -30],
        [-30, 5, 15, 20, 20, 15, 5, -30],
        [-30, 0, 15, 20, 20, 15, 0, -30],
        [-30, 5, 10, 15, 15, 10, 5, -30],
        [-40, -20, 0, 5, 5, 0, -20, -40],
        [-50, -40, -30, -30, -30, -30, -40, -50],
    ],
    [ /* bishop */
        [-20, -10, -10, -10, -10, -10, -10, -20],
        [-10, 0, 0, 0, 0, 0, 0, -10],
        [-10, 0, 5, 10, 10, 5, 0, -10],
        [-10, 5, 5, 10, 10, 5, 5, -10],
        [-10, 0, 10, 10, 10, 10, 0, -10],
        [-10, 10, 10, 10, 10, 10, 10, -10],
        [-10, 5, 0, 0, 0, 0, 5, -10],
        [-20, -10, -10, -10, -10, -10, -10, -20],
    ],
    [ /* rook */
        [0, 0, 0, 0, 0, 0, 0, 0],
        [5, 10, 10, 10, 10, 10, 10, 5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [0, 0, 0, 5, 5, 0, 0, 0],
    ],
    [ /* queen */
        [-20, -10, -10, -5, -5, -10, -10, -20],
        [-10, 0, 0, 0, 0, 0, 0, -10],
        [-10, 0, 5, 5, 5, 5, 0, -10],
        [-5, 0, 5, 5, 5, 5, 0, -5],
        [0, 0, 5, 5, 5, 5, 0, -5],
        [-10, 5, 5, 5, 5, 5, 0, -10],
        [-10, 0, 5, 0, 0, 0, 0, -10],
        [-20, -10, -10, -5, -5, -10, -10, -20],
    ],
    [ /* king (midgame; no phased endgame table in v1) */
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-20, -30, -30, -40, -40, -30, -30, -20],
        [-10, -20, -20, -20, -20, -20, -20, -10],
        [20, 20, 0, 0, 0, 0, 20, 20],
        [20, 30, 10, 0, 0, 10, 30, 20],
    ],
];

/**
 * @typedef {object} SearchCtx
 * @property {number} nodes - nodes visited so far in this search
 * @property {number} deadline - epoch milliseconds when the search must stop
 * @property {boolean} timedOut - true once the deadline has passed
 */

/**
 * Static evaluation in centipawns from White's perspective: material plus
 * piece-square tables, plus 30 per bishop pair. Kings carry no material
 * value and there is no castling-phased king safety in v1.
 *
 * @param {import('./board.js').State} state - position to evaluate
 * @returns {number} centipawns, positive when White is better
 */
function evaluateWhite(state) {
    let score = 0;
    let whiteBishops = 0;
    let blackBishops = 0;

    for (let sq = 0; sq < 64; sq += 1) {
        const piece = state.board[sq];

        if (piece === 0) {
            continue;
        }

        const type = typeOf(piece);
        const isWhite = colorOf(piece) === WHITE;
        const material = type === KING ? 0 : PIECE_VALUES[type];
        const row = isWhite ? 7 - rankOf(sq) : rankOf(sq);

        score += (material + PST[type][row][fileOf(sq)]) * (isWhite ? 1 : -1);

        if (type === BISHOP) {
            whiteBishops += isWhite ? 1 : 0;
            blackBishops += isWhite ? 0 : 1;
        }
    }

    return score + (whiteBishops >= 2 ? BISHOP_PAIR : 0) - (blackBishops >= 2 ? BISHOP_PAIR : 0);
}

/**
 * Evaluation from the side-to-move's perspective.
 *
 * @param {import('./board.js').State} state - position
 * @returns {number} centipawns, positive when the side to move is better
 */
function evaluateSide(state) {
    return state.turn === WHITE ? evaluateWhite(state) : -evaluateWhite(state);
}

/**
 * MVV-LVA ordering key: promotions first, then captures scored by victim
 * value minus attacker value.
 *
 * @param {import('./board.js').Move} move - move to score
 * @returns {number} key; higher moves are searched first
 */
function moveOrderScore(move) {
    if (move.promo !== 0) {
        return 10_000 + PIECE_VALUES[typeOf(move.promo)];
    }

    if (move.captured !== 0) {
        return 10 * PIECE_VALUES[typeOf(move.captured)] - PIECE_VALUES[typeOf(move.piece)];
    }

    return 0;
}

/**
 * Sort a move list in place, best first, for alpha-beta efficiency.
 *
 * @param {import('./board.js').Move[]} moves - move list to reorder
 * @returns {void}
 */
function orderMoves(moves) {
    moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
}

/**
 * Quiescence search: stand-pat plus captures and promotions, with check
 * extended to all evasion moves. Terminal positions score by mate distance
 * instead of material.
 *
 * @param {import('./board.js').State} state - position
 * @param {number} alpha - lower bound on the score
 * @param {number} beta - upper bound on the score
 * @param {number} ply - distance from the root, for mate scores
 * @param {number} qdepth - quiescence plies already searched
 * @param {SearchCtx} ctx - node counter and deadline context
 * @returns {number} score from the side-to-move perspective
 */
function quiescence(state, alpha, beta, ply, qdepth, ctx) {
    ctx.nodes += 1;

    if ((ctx.nodes & 2_047) === 0 && Date.now() > ctx.deadline) {
        ctx.timedOut = true;
    }

    if (ctx.timedOut) {
        return 0;
    }

    if (qdepth >= QUIESCE_MAX) {
        return evaluateSide(state);
    }

    const checked = inCheck(state, state.turn);
    const moves = generateMoves(state);

    if (moves.length === 0) {
        return checked ? -MATE + ply : 0;
    }

    if (!checked) {
        const standPat = evaluateSide(state);

        if (standPat >= beta) {
            return standPat;
        }

        if (standPat > alpha) {
            alpha = standPat;
        }
    }

    const ordered = checked ? moves : moves.filter((m) => m.captured !== 0 || m.promo !== 0);

    orderMoves(ordered);

    for (const move of ordered) {
        const undo = makeMove(state, move);
        const score = -quiescence(state, -beta, -alpha, ply + 1, qdepth + 1, ctx);

        unmakeMove(state, undo);

        if (score >= beta) {
            return score;
        }

        if (score > alpha) {
            alpha = score;
        }
    }

    return alpha;
}

/**
 * Negamax with alpha-beta pruning over the legal-move tree; at depth 0 it
 * falls into quiescence.
 *
 * @param {import('./board.js').State} state - position (mutated only through make/unmake)
 * @param {number} depth - remaining full-move depth
 * @param {number} alpha - lower bound on the score
 * @param {number} beta - upper bound on the score
 * @param {number} ply - distance from the root, for mate scores
 * @param {SearchCtx} ctx - node counter and deadline context
 * @returns {number} score from the side-to-move perspective
 */
function negamax(state, depth, alpha, beta, ply, ctx) {
    ctx.nodes += 1;

    if ((ctx.nodes & 2_047) === 0 && Date.now() > ctx.deadline) {
        ctx.timedOut = true;
    }

    if (ctx.timedOut) {
        return 0;
    }

    if (depth === 0) {
        return quiescence(state, alpha, beta, ply, 0, ctx);
    }

    const moves = generateMoves(state);

    if (moves.length === 0) {
        return inCheck(state, state.turn) ? -MATE + ply : 0;
    }

    orderMoves(moves);

    let best = -Infinity;

    for (const move of moves) {
        const undo = makeMove(state, move);
        const score = -negamax(state, depth - 1, -beta, -alpha, ply + 1, ctx);

        unmakeMove(state, undo);

        if (score > best) {
            best = score;
        }

        if (best > alpha) {
            alpha = best;
        }

        if (alpha >= beta) {
            break;
        }
    }

    return best;
}

/**
 * Iterative-deepening search (depths 1..8) scoring every root move with a
 * full window at each completed depth. Optional jitter adds variety so the
 * argmax is not always the same move. Stops at the deadline and keeps the
 * last completed iteration.
 *
 * @param {import('./board.js').State} state - position to search
 * @param {object} [opts] - options
 * @param {number} [opts.budgetMs] - wall-clock budget (default from SKILL_DEFAULTS)
 * @param {function(): number} [opts.rng] - random source in [0,1) for jitter (default Math.random)
 * @param {number} [opts.jitterCp] - jitter amplitude in centipawns (default 0)
 * @returns {object} {root, best, scoreCp, depth, ms}; root entries {move, scoreCp} sorted descending, side-to-move view
 */
function searchBest(state, opts = {}) {
    const budgetMs = opts.budgetMs ?? SKILL_DEFAULTS.budgetMs;
    const rng = opts.rng ?? Math.random;
    const jitterCp = opts.jitterCp ?? 0;
    const start = Date.now();
    const ctx = { nodes: 0, deadline: start + budgetMs, timedOut: false };
    const rootMoves = generateMoves(state);

    if (rootMoves.length === 0) {
        return { root: [], best: null, scoreCp: 0, depth: 0, ms: 0 };
    }

    orderMoves(rootMoves);

    let root = rootMoves.map((move) => ({ move, scoreCp: 0 }));
    let depth = 0;

    for (let d = 1; d <= MAX_DEPTH; d += 1) {
        const next = [];

        for (const entry of root) {
            const undo = makeMove(state, entry.move);
            const raw = -negamax(state, d - 1, -Infinity, Infinity, 1, ctx);

            unmakeMove(state, undo);
            next.push({ move: entry.move, scoreCp: raw });
        }

        if (ctx.timedOut) {
            break;
        }

        if (jitterCp !== 0) {
            for (const entry of next) {
                entry.scoreCp += (rng() * 2 - 1) * jitterCp;
            }
        }

        next.sort((a, b) => b.scoreCp - a.scoreCp);
        root = next;
        depth = d;
    }

    return {
        root,
        best: root[0].move,
        scoreCp: root[0].scoreCp,
        depth,
        ms: Date.now() - start,
    };
}

/**
 * Pure move selection over a scored root list: normally the best move, but
 * with blunderChance probability pick from within blunderWindowCp of the
 * best, biased toward worse moves (rng() ** 1.6 skews the index toward the
 * ascending-sorted weak end).
 *
 * @param {Array<{move: import('./board.js').Move, scoreCp: number}>} root - scored root list, best first
 * @param {object} skill - skill parameters (blunderChance, blunderWindowCp)
 * @param {function(): number} [rng] - random source in [0,1) (default Math.random)
 * @returns {import('./board.js').Move|null} chosen move, or null when the root list is empty
 */
function applySkill(root, skill, rng = Math.random) {
    if (root.length === 0) {
        return null;
    }

    if (rng() < skill.blunderChance && root.length > 1) {
        const threshold = root[0].scoreCp - skill.blunderWindowCp;
        const candidates = root.filter((entry) => entry.scoreCp >= threshold);

        candidates.sort((a, b) => a.scoreCp - b.scoreCp);

        const index = Math.floor(rng() ** 1.6 * candidates.length);

        return candidates[index].move;
    }

    return root[0].move;
}

/**
 * Search and then apply the skill model: the entry point for bot moves.
 *
 * @param {import('./board.js').State} state - position to play from
 * @param {object} [opts] - options
 * @param {object} [opts.skill] - skill parameters (default SKILL_DEFAULTS)
 * @param {function(): number} [opts.rng] - random source (default Math.random)
 * @param {number} [opts.budgetMs] - search budget (default from skill)
 * @returns {import('./board.js').Move|null} chosen legal move, or null when the position is terminal
 */
function pickMove(state, opts = {}) {
    const skill = opts.skill ?? SKILL_DEFAULTS;
    const rng = opts.rng ?? Math.random;
    const result = searchBest(state, {
        budgetMs: opts.budgetMs ?? skill.budgetMs,
        rng,
        jitterCp: skill.jitterCp,
    });

    return applySkill(result.root, skill, rng);
}

export {
    PIECE_VALUES,
    SKILL_DEFAULTS,
    evaluateWhite,
    searchBest,
    pickMove,
    applySkill,
};
