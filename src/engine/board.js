/**
 * Chess engine core: board representation, FEN I/O, legal move generation,
 * make/unmake with incremental Zobrist hashing, and attack detection.
 *
 * Documented simplification: the ep file is hashed whenever an ep square
 * exists, even if no ep capture is actually legal. Two positions differing
 * only in the rank of an ep square on the same file therefore hash equal,
 * and repetition detection treats them as identical.
 */

const WHITE = 8;
const BLACK = 16;
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;
const CASTLE_WK = 1;
const CASTLE_WQ = 2;
const CASTLE_BK = 4;
const CASTLE_BQ = 8;
const FLAG_NONE = 0;
const FLAG_DOUBLE = 1;
const FLAG_EP = 2;
const FLAG_CASTLE_K = 3;
const FLAG_CASTLE_Q = 4;

/**
 * @typedef {object} Move
 * @property {number} from - origin square index
 * @property {number} to - destination square index
 * @property {number} piece - full piece code (color|type)
 * @property {number} captured - captured piece code, or 0
 * @property {number} promo - full promoted piece code, or 0
 * @property {number} flag - one of the FLAG_* constants
 */

/**
 * @typedef {object} State
 * @property {Uint8Array} board - 64 entries, sq = rank*8+file, rank 0 = rank 1
 * @property {number} turn - side to move, WHITE or BLACK
 * @property {number} castling - CASTLE_* bitmask
 * @property {number} ep - en-passant square index, or -1
 * @property {number} halfmove - halfmove clock for the fifty-move rule
 * @property {number} fullmove - fullmove number
 * @property {number} hash - incremental Zobrist hash
 */

/**
 * @typedef {object} Undo
 * @property {Move} move - the move that was made
 * @property {number} captured - captured piece code, or 0
 * @property {number} capturedSq - square the captured piece occupied, or -1
 * @property {number} castling - castling mask before the move
 * @property {number} ep - ep square before the move
 * @property {number} halfmove - halfmove clock before the move
 * @property {number} fullmove - fullmove number before the move
 * @property {number} hash - Zobrist hash before the move
 */

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CHAR_BY_TYPE = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
const TYPE_BY_CHAR = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };
const KNIGHT_DELTAS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_DELTAS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL_DIRS = [...ROOK_DIRS, ...BISHOP_DIRS];
const PROMO_TYPES = [QUEEN, KNIGHT, ROOK, BISHOP];

/**
 * Deterministic 32-bit PRNG (mulberry32) seeding the Zobrist tables.
 *
 * @param {number} seed - initial state
 * @returns {() => number} generator yielding uint32 values
 */
function mulberry32(seed) {
    let a = seed >>> 0;

    return () => {
        a = (a + 0x6D_2B_79_F5) >>> 0;
        let t = a;

        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

        return (t ^ (t >>> 14)) >>> 0;
    };
}

/**
 * Build the Zobrist tables in a fixed generation order.
 *
 * @returns {{zPiece: Uint32Array[], zSide: number, zCastle: Uint32Array, zEpFile: Uint32Array}} seeded tables
 */
function buildZobrist() {
    const rand = mulberry32(0x9E_37_79_B9);

    const zPiece = [];

    for (let row = 0; row < 12; row += 1) {
        const squares = new Uint32Array(64);

        for (let sq = 0; sq < 64; sq += 1) {
            squares[sq] = rand();
        }

        zPiece.push(squares);
    }

    const zSide = rand();

    const zCastle = new Uint32Array(16);

    for (let i = 0; i < 16; i += 1) {
        zCastle[i] = rand();
    }

    const zEpFile = new Uint32Array(8);

    for (let i = 0; i < 8; i += 1) {
        zEpFile[i] = rand();
    }

    return { zPiece, zSide, zCastle, zEpFile };
}

const { zPiece, zSide, zCastle, zEpFile } = buildZobrist();

/**
 * Row index into the zPiece table: white pieces 0-5, black pieces 6-11.
 *
 * @param {number} piece - full piece code
 * @returns {number} table row index
 */
function pieceZIndex(piece) {
    return colorOf(piece) === BLACK ? 6 + typeOf(piece) - 1 : typeOf(piece) - 1;
}

/**
 * FEN character for a piece code.
 *
 * @param {number} piece - full piece code
 * @returns {string} lowercase (black) or uppercase (white) letter
 */
function pieceChar(piece) {
    const ch = CHAR_BY_TYPE[typeOf(piece)];

    return colorOf(piece) === WHITE ? ch.toUpperCase() : ch;
}

/**
 * File index (0 = a-file) of a square.
 *
 * @param {number} sq - square index
 * @returns {number} file index 0..7
 */
function fileOf(sq) {
    return sq & 7;
}

/**
 * Rank index (0 = rank 1) of a square.
 *
 * @param {number} sq - square index
 * @returns {number} rank index 0..7
 */
function rankOf(sq) {
    return sq >> 3;
}

/**
 * Square index from file and rank indices.
 *
 * @param {number} file - file index 0..7
 * @param {number} rank - rank index 0..7
 * @returns {number} square index
 */
function sqOf(file, rank) {
    return rank * 8 + file;
}

/**
 * Algebraic square name such as 'e4'.
 *
 * @param {number} sq - square index
 * @returns {string} square name
 */
function squareName(sq) {
    return `${String.fromCharCode(97 + fileOf(sq))}${rankOf(sq) + 1}`;
}

/**
 * Color bits of a piece code.
 *
 * @param {number} piece - full piece code
 * @returns {number} WHITE or BLACK
 */
function colorOf(piece) {
    return piece & 24;
}

/**
 * Piece type of a piece code.
 *
 * @param {number} piece - full piece code
 * @returns {number} type constant PAWN..KING
 */
function typeOf(piece) {
    return piece & 7;
}

/**
 * The other color.
 *
 * @param {number} color - WHITE or BLACK
 * @returns {number} the opposite color
 */
function opposite(color) {
    return color === WHITE ? BLACK : WHITE;
}

/**
 * Compute the full Zobrist hash of a position from scratch.
 *
 * @param {Uint8Array} board - 64-entry board
 * @param {number} turn - side to move
 * @param {number} castling - castling mask
 * @param {number} ep - ep square or -1
 * @returns {number} uint32 hash
 */
function computeHash(board, turn, castling, ep) {
    let hash = 0;

    for (let sq = 0; sq < 64; sq += 1) {
        const piece = board[sq];

        if (piece !== 0) {
            hash ^= zPiece[pieceZIndex(piece)][sq];
        }
    }

    if (turn === BLACK) {
        hash ^= zSide;
    }

    hash ^= zCastle[castling];

    if (ep >= 0) {
        hash ^= zEpFile[fileOf(ep)];
    }

    return hash >>> 0;
}

/**
 * Parse a FEN string into a State, throwing on malformed input.
 *
 * @param {string} fen - position in standard FEN form
 * @returns {State} parsed position
 */
function parseFen(fen) {
    const parts = fen.trim().split(/\s+/);

    if (parts.length !== 6) {
        throw new Error(`malformed FEN (expected 6 fields): ${fen}`);
    }

    const [placement, turnChar, castleChar, epChar, halfChar, fullChar] = parts;
    const ranks = placement.split('/');

    if (ranks.length !== 8) {
        throw new Error(`malformed FEN (expected 8 ranks): ${fen}`);
    }

    const board = new Uint8Array(64);

    for (let i = 0; i < 8; i += 1) {
        let file = 0;

        for (const ch of ranks[7 - i]) {
            if (ch >= '1' && ch <= '8') {
                file += Number(ch);
                continue;
            }

            const type = TYPE_BY_CHAR[ch.toLowerCase()];

            if (type === undefined) {
                throw new Error(`malformed FEN (bad piece char '${ch}'): ${fen}`);
            }

            const color = ch === ch.toUpperCase() ? WHITE : BLACK;

            board[sqOf(file, i)] = color | type;
            file += 1;
        }

        if (file !== 8) {
            throw new Error(`malformed FEN (rank has ${file} squares): ${fen}`);
        }
    }

    let turn;

    if (turnChar === 'w') {
        turn = WHITE;
    } else if (turnChar === 'b') {
        turn = BLACK;
    } else {
        throw new Error(`malformed FEN (bad side char '${turnChar}'): ${fen}`);
    }

    let castling = 0;

    if (castleChar !== '-') {
        for (const ch of castleChar) {
            switch (ch) {
                case 'K': {
                    castling |= CASTLE_WK;

                    break;
                }
                case 'Q': {
                    castling |= CASTLE_WQ;

                    break;
                }
                case 'k': {
                    castling |= CASTLE_BK;

                    break;
                }
                case 'q': {
                    castling |= CASTLE_BQ;

                    break;
                }

                default: {
                    throw new Error(`malformed FEN (bad castling char '${ch}'): ${fen}`);
                }
            }
        }
    }

    let ep = -1;

    if (epChar !== '-') {
        const epFile = epChar.charCodeAt(0) - 97;
        const epDigit = epChar[1];

        if (epChar.length !== 2 || epFile < 0 || epFile > 7 || (epDigit !== '3' && epDigit !== '6')) {
            throw new Error(`malformed FEN (bad ep square '${epChar}'): ${fen}`);
        }

        ep = sqOf(epFile, epDigit === '3' ? 2 : 5);
    }

    if (!/^\d+$/.test(halfChar) || !/^\d+$/.test(fullChar)) {
        throw new Error(`malformed FEN (bad move counters): ${fen}`);
    }

    const state = {
        board,
        turn,
        castling,
        ep,
        halfmove: Number(halfChar),
        fullmove: Number(fullChar),
        hash: 0,
    };

    state.hash = computeHash(board, turn, castling, ep);

    return state;
}

/**
 * Emit a position as FEN including the halfmove and fullmove counters.
 *
 * @param {State} state - position
 * @returns {string} FEN text
 */
function fenOf(state) {
    const rows = [];

    for (let rank = 7; rank >= 0; rank -= 1) {
        let row = '';
        let empties = 0;

        for (let file = 0; file < 8; file += 1) {
            const piece = state.board[sqOf(file, rank)];

            if (piece === 0) {
                empties += 1;
                continue;
            }

            if (empties > 0) {
                row += String(empties);
                empties = 0;
            }

            row += pieceChar(piece);
        }

        if (empties > 0) {
            row += String(empties);
        }

        rows.push(row);
    }

    const castling
        = (state.castling & CASTLE_WK ? 'K' : '')
            + (state.castling & CASTLE_WQ ? 'Q' : '')
            + (state.castling & CASTLE_BK ? 'k' : '')
            + (state.castling & CASTLE_BQ ? 'q' : '');

    return [
        rows.join('/'),
        state.turn === WHITE ? 'w' : 'b',
        castling === '' ? '-' : castling,
        state.ep >= 0 ? squareName(state.ep) : '-',
        String(state.halfmove),
        String(state.fullmove),
    ].join(' ');
}

/**
 * The standard starting position.
 *
 * @returns {State} initial position
 */
function initialState() {
    return parseFen(START_FEN);
}

/**
 * Whether square `sq` is attacked by `byColor` (knights, king, pawns, sliders).
 *
 * @param {Uint8Array} board - 64-entry board
 * @param {number} sq - target square
 * @param {number} byColor - attacking color
 * @returns {boolean} true when attacked
 */
function isAttacked(board, sq, byColor) {
    const file = fileOf(sq);
    const rank = rankOf(sq);

    for (const [dr, dc] of KNIGHT_DELTAS) {
        const nr = rank + dr;
        const nf = file + dc;

        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) {
            continue;
        }

        if (board[sqOf(nf, nr)] === (byColor | KNIGHT)) {
            return true;
        }
    }

    for (const [dr, dc] of KING_DELTAS) {
        const nr = rank + dr;
        const nf = file + dc;

        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) {
            continue;
        }

        if (board[sqOf(nf, nr)] === (byColor | KING)) {
            return true;
        }
    }

    /* Pawns: a white pawn at (pf, pr) attacks (pf±1, pr+1); a black pawn
       attacks (pf±1, pr-1). So `sq` is attacked by a white pawn iff a white
       pawn sits at (file±1, rank-1), and by a black pawn at (file±1, rank+1).
       sq-7 = (file+1, rank-1), sq-9 = (file-1, rank-1), sq+7 = (file-1,
       rank+1), sq+9 = (file+1, rank+1). File bounds prevent wraparound. */
    const pawn = byColor | PAWN;

    if (byColor === WHITE) {
        if (rank >= 1 && file <= 6 && board[sq - 7] === pawn) {
            return true;
        }

        if (rank >= 1 && file >= 1 && board[sq - 9] === pawn) {
            return true;
        }
    } else {
        if (rank <= 6 && file >= 1 && board[sq + 7] === pawn) {
            return true;
        }

        if (rank <= 6 && file <= 6 && board[sq + 9] === pawn) {
            return true;
        }
    }

    for (const [dr, dc] of ROOK_DIRS) {
        let nr = rank + dr;
        let nf = file + dc;

        while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
            const occupant = board[sqOf(nf, nr)];

            if (occupant !== 0) {
                const type = typeOf(occupant);

                if (colorOf(occupant) === byColor && (type === ROOK || type === QUEEN)) {
                    return true;
                }

                break;
            }

            nr += dr;
            nf += dc;
        }
    }

    for (const [dr, dc] of BISHOP_DIRS) {
        let nr = rank + dr;
        let nf = file + dc;

        while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
            const occupant = board[sqOf(nf, nr)];

            if (occupant !== 0) {
                const type = typeOf(occupant);

                if (colorOf(occupant) === byColor && (type === BISHOP || type === QUEEN)) {
                    return true;
                }

                break;
            }

            nr += dr;
            nf += dc;
        }
    }

    return false;
}

/**
 * Locate a color's king square by scanning the board.
 *
 * @param {State} state - position
 * @param {number} color - WHITE or BLACK
 * @returns {number} king square, or -1 when absent
 */
function kingSquare(state, color) {
    const king = color | KING;

    for (let sq = 0; sq < 64; sq += 1) {
        if (state.board[sq] === king) {
            return sq;
        }
    }

    return -1;
}

/**
 * Whether a color's king is currently attacked.
 *
 * @param {State} state - position
 * @param {number} color - WHITE or BLACK
 * @returns {boolean} true when in check
 */
function inCheck(state, color) {
    return isAttacked(state.board, kingSquare(state, color), opposite(color));
}

/**
 * Append knight/king step moves from one square.
 *
 * @param {Uint8Array} board - 64-entry board
 * @param {Move[]} out - array to append moves to
 * @param {number} sq - origin square
 * @param {number} piece - moving piece code
 * @param {number[][]} deltas - (dr, dc) step pairs
 * @returns {void}
 */
function collectStepMoves(board, out, sq, piece, deltas) {
    const color = colorOf(piece);
    const file = fileOf(sq);
    const rank = rankOf(sq);

    for (const [dr, dc] of deltas) {
        const nr = rank + dr;
        const nf = file + dc;

        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) {
            continue;
        }

        const target = sqOf(nf, nr);
        const occupant = board[target];

        if (occupant !== 0 && colorOf(occupant) === color) {
            continue;
        }

        out.push({ from: sq, to: target, piece, captured: occupant, promo: 0, flag: FLAG_NONE });
    }
}

/**
 * Append sliding-piece moves from one square along the given directions.
 *
 * @param {Uint8Array} board - 64-entry board
 * @param {Move[]} out - array to append moves to
 * @param {number} sq - origin square
 * @param {number} piece - moving piece code
 * @param {number[][]} dirs - (dr, dc) ray directions
 * @returns {void}
 */
function collectSliderMoves(board, out, sq, piece, dirs) {
    const color = colorOf(piece);
    const file = fileOf(sq);
    const rank = rankOf(sq);

    for (const [dr, dc] of dirs) {
        let nr = rank + dr;
        let nf = file + dc;

        while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
            const target = sqOf(nf, nr);
            const occupant = board[target];

            if (occupant === 0) {
                out.push({ from: sq, to: target, piece, captured: 0, promo: 0, flag: FLAG_NONE });
            } else {
                if (colorOf(occupant) !== color) {
                    out.push({ from: sq, to: target, piece, captured: occupant, promo: 0, flag: FLAG_NONE });
                }

                break;
            }

            nr += dr;
            nf += dc;
        }
    }
}

/**
 * Append the four promotion moves for a pawn reaching the last rank,
 * queen first.
 *
 * @param {Move[]} out - array to append moves to
 * @param {number} from - origin square
 * @param {number} to - destination square
 * @param {number} piece - pawn piece code
 * @param {number} captured - captured piece code, or 0
 * @param {number} flag - FLAG_NONE or FLAG_EP
 * @returns {void}
 */
function pushPromotions(out, from, to, piece, captured, flag) {
    const color = colorOf(piece);

    for (const type of PROMO_TYPES) {
        out.push({ from, to, piece, captured, promo: color | type, flag });
    }
}

/**
 * Append pawn pushes, double pushes, captures, en passant, promotions.
 *
 * @param {State} state - position (pre-move)
 * @param {Move[]} out - array to append moves to
 * @param {number} sq - pawn square
 * @param {number} piece - pawn piece code
 * @returns {void}
 */
function collectPawnMoves(state, out, sq, piece) {
    const board = state.board;
    const color = colorOf(piece);
    const enemy = opposite(color);
    const dir = color === WHITE ? 1 : -1;
    const startRank = color === WHITE ? 1 : 6;
    const promoRank = color === WHITE ? 7 : 0;
    const file = fileOf(sq);
    const rank = rankOf(sq);
    const nr = rank + dir;

    if (nr >= 0 && nr <= 7) {
        const one = sqOf(file, nr);

        if (board[one] === 0) {
            if (nr === promoRank) {
                pushPromotions(out, sq, one, piece, 0, FLAG_NONE);
            } else {
                out.push({ from: sq, to: one, piece, captured: 0, promo: 0, flag: FLAG_NONE });

                const two = sqOf(file, rank + dir * 2);

                if (rank === startRank && board[two] === 0) {
                    out.push({ from: sq, to: two, piece, captured: 0, promo: 0, flag: FLAG_DOUBLE });
                }
            }
        }
    }

    for (const dc of [-1, 1]) {
        const nf = file + dc;

        if (nf < 0 || nf > 7 || nr < 0 || nr > 7) {
            continue;
        }

        const target = sqOf(nf, nr);
        const occupant = board[target];
        const isEp = occupant === 0 && target === state.ep;

        if (occupant === 0 && !isEp) {
            continue;
        }

        if (occupant !== 0 && colorOf(occupant) === color) {
            continue;
        }

        const captured = isEp ? enemy | PAWN : occupant;
        const flag = isEp ? FLAG_EP : FLAG_NONE;

        if (nr === promoRank) {
            pushPromotions(out, sq, target, piece, captured, flag);
        } else {
            out.push({ from: sq, to: target, piece, captured, promo: 0, flag });
        }
    }
}

/**
 * Append castling moves for one color when rights, pieces, and safety allow.
 *
 * @param {State} state - position (pre-move)
 * @param {Move[]} out - array to append moves to
 * @param {number} color - WHITE or BLACK
 * @returns {void}
 */
function collectCastlingMoves(state, out, color) {
    const board = state.board;
    const king = color | KING;
    const rook = color | ROOK;
    const enemy = opposite(color);
    const back = color === WHITE ? 0 : 56;

    if (state.castling & (color === WHITE ? CASTLE_WK : CASTLE_BK)) {
        if (
            board[back + 4] === king
            && board[back + 7] === rook
            && board[back + 5] === 0
            && board[back + 6] === 0
            && !isAttacked(board, back + 4, enemy)
            && !isAttacked(board, back + 5, enemy)
            && !isAttacked(board, back + 6, enemy)
        ) {
            out.push({ from: back + 4, to: back + 6, piece: king, captured: 0, promo: 0, flag: FLAG_CASTLE_K });
        }
    }

    if (state.castling & (color === WHITE ? CASTLE_WQ : CASTLE_BQ)) {
        if (
            board[back + 4] === king
            && board[back] === rook
            && board[back + 1] === 0
            && board[back + 2] === 0
            && board[back + 3] === 0
            && !isAttacked(board, back + 4, enemy)
            && !isAttacked(board, back + 3, enemy)
            && !isAttacked(board, back + 2, enemy)
        ) {
            out.push({ from: back + 4, to: back + 2, piece: king, captured: 0, promo: 0, flag: FLAG_CASTLE_Q });
        }
    }
}

/**
 * Collect pseudo-legal moves for the side to move.
 *
 * @param {State} state - position (pre-move)
 * @param {Move[]} out - array to append candidate moves to
 * @returns {void}
 */
function collectPseudoMoves(state, out) {
    const board = state.board;
    const color = state.turn;

    for (let sq = 0; sq < 64; sq += 1) {
        const piece = board[sq];

        if (piece === 0 || colorOf(piece) !== color) {
            continue;
        }

        switch (typeOf(piece)) {
            case PAWN:
                collectPawnMoves(state, out, sq, piece);
                break;
            case KNIGHT:
                collectStepMoves(board, out, sq, piece, KNIGHT_DELTAS);
                break;
            case KING:
                collectStepMoves(board, out, sq, piece, KING_DELTAS);
                break;
            case BISHOP:
                collectSliderMoves(board, out, sq, piece, BISHOP_DIRS);
                break;
            case ROOK:
                collectSliderMoves(board, out, sq, piece, ROOK_DIRS);
                break;
            case QUEEN:
                collectSliderMoves(board, out, sq, piece, ALL_DIRS);
                break;
            default:
                break;
        }
    }

    collectCastlingMoves(state, out, color);
}

/**
 * Generate every legal move for the side to move.
 *
 * @param {State} state - position (pre-move)
 * @returns {Move[]} legal moves, promotions listed queen-first
 */
function generateMoves(state) {
    const pseudo = [];

    collectPseudoMoves(state, pseudo);

    const mover = state.turn;
    const legal = [];

    for (const move of pseudo) {
        const undo = makeMove(state, move);
        const ks = kingSquare(state, mover);

        if (!isAttacked(state.board, ks, opposite(mover))) {
            legal.push(move);
        }

        unmakeMove(state, undo);
    }

    return legal;
}

/**
 * Apply a move to the state, updating board, counters, and hash.
 *
 * @param {State} state - position mutated in place
 * @param {Move} move - legal move to apply
 * @returns {Undo} record restoring the position when given to unmakeMove
 */
function makeMove(state, move) {
    const board = state.board;
    const from = move.from;
    const to = move.to;
    const moverColor = colorOf(move.piece);
    let capturedSq = -1;

    if (move.flag === FLAG_EP) {
        capturedSq = moverColor === WHITE ? to - 8 : to + 8;
    } else if (move.captured !== 0) {
        capturedSq = to;
    }

    const undo = {
        move,
        captured: move.captured,
        capturedSq,
        castling: state.castling,
        ep: state.ep,
        halfmove: state.halfmove,
        fullmove: state.fullmove,
        hash: state.hash,
    };

    let hash = state.hash;

    hash ^= zPiece[pieceZIndex(move.piece)][from];
    board[from] = 0;

    if (move.captured !== 0) {
        hash ^= zPiece[pieceZIndex(move.captured)][capturedSq];
        board[capturedSq] = 0;
    }

    const placed = move.promo !== 0 ? move.promo : move.piece;

    hash ^= zPiece[pieceZIndex(placed)][to];
    board[to] = placed;

    if (move.flag === FLAG_CASTLE_K) {
        const rook = moverColor | ROOK;
        const rookIdx = pieceZIndex(rook);

        hash ^= zPiece[rookIdx][to + 1];
        hash ^= zPiece[rookIdx][to - 1];
        board[to - 1] = rook;
        board[to + 1] = 0;
    } else if (move.flag === FLAG_CASTLE_Q) {
        const rook = moverColor | ROOK;
        const rookIdx = pieceZIndex(rook);

        hash ^= zPiece[rookIdx][to - 2];
        hash ^= zPiece[rookIdx][to + 1];
        board[to + 1] = rook;
        board[to - 2] = 0;
    }

    hash ^= zSide;

    let castling = state.castling;

    if (typeOf(move.piece) === KING) {
        castling &= moverColor === WHITE ? ~(CASTLE_WK | CASTLE_WQ) : ~(CASTLE_BK | CASTLE_BQ);
    }

    if (from === 0 || to === 0) {
        castling &= ~CASTLE_WQ;
    }

    if (from === 7 || to === 7) {
        castling &= ~CASTLE_WK;
    }

    if (from === 56 || to === 56) {
        castling &= ~CASTLE_BQ;
    }

    if (from === 63 || to === 63) {
        castling &= ~CASTLE_BK;
    }

    hash ^= zCastle[state.castling] ^ zCastle[castling];

    const ep = move.flag === FLAG_DOUBLE ? from + (moverColor === WHITE ? 8 : -8) : -1;

    if (state.ep >= 0) {
        hash ^= zEpFile[fileOf(state.ep)];
    }

    if (ep >= 0) {
        hash ^= zEpFile[fileOf(ep)];
    }

    const halfmove = typeOf(move.piece) === PAWN || move.captured !== 0 ? 0 : state.halfmove + 1;
    const fullmove = moverColor === BLACK ? state.fullmove + 1 : state.fullmove;

    state.castling = castling;
    state.ep = ep;
    state.halfmove = halfmove;
    state.fullmove = fullmove;
    state.turn = opposite(moverColor);
    state.hash = hash >>> 0;

    return undo;
}

/**
 * Restore the position captured by a makeMove undo record.
 *
 * @param {State} state - position mutated in place
 * @param {Undo} undo - record returned by makeMove
 * @returns {void}
 */
function unmakeMove(state, undo) {
    const board = state.board;
    const move = undo.move;
    const from = move.from;
    const to = move.to;
    const moverColor = colorOf(move.piece);

    board[from] = move.piece;
    board[to] = 0;

    if (undo.captured !== 0) {
        board[undo.capturedSq] = undo.captured;
    }

    if (move.flag === FLAG_CASTLE_K) {
        board[to + 1] = moverColor | ROOK;
        board[to - 1] = 0;
    } else if (move.flag === FLAG_CASTLE_Q) {
        board[to - 2] = moverColor | ROOK;
        board[to + 1] = 0;
    }

    state.castling = undo.castling;
    state.ep = undo.ep;
    state.halfmove = undo.halfmove;
    state.fullmove = undo.fullmove;
    state.hash = undo.hash;
    state.turn = moverColor;
}

/**
 * True when neither side has enough material to force a checkmate: bare
 * kings, or a king plus exactly one bishop or knight against a bare king.
 * Pairs of minors, rooks, pawns and queens all count as sufficient.
 *
 * @param {State} state - position to inspect
 * @returns {boolean} true when the position is a dead draw by material
 */
function insufficientMaterial(state) {
    let minors = 0;

    for (const piece of state.board) {
        if (piece === 0 || typeOf(piece) === KING) {
            continue;
        }

        const type = typeOf(piece);

        if (type !== BISHOP && type !== KNIGHT) {
            return false;
        }

        minors += 1;
    }

    return minors <= 1;
}

/**
 * Whether one side still has winning material for a timeout: a pawn, rook or
 * queen; two or more minors; or exactly one minor while the opponent holds
 * two or more non-king pieces.
 *
 * @param {State} state - position to inspect
 * @param {number} color - side to check
 * @returns {boolean} true when the side can still win on points
 */
function hasWinningMaterial(state, color) {
    let majors = 0;
    let minors = 0;
    let opponentPieces = 0;

    for (const piece of state.board) {
        if (piece === 0) {
            continue;
        }

        const type = typeOf(piece);

        if (colorOf(piece) === color) {
            if (type === PAWN || type === ROOK || type === QUEEN) {
                majors += 1;
            } else if (type === BISHOP || type === KNIGHT) {
                minors += 1;
            }
        } else if (type !== KING) {
            opponentPieces += 1;
        }
    }

    return majors > 0 || minors >= 2 || (minors === 1 && opponentPieces >= 2);
}

/**
 * Classify a position for game-over purposes. Checks mate and stalemate
 * first, then the fifty-move rule, threefold repetition and insufficient
 * material, in that order.
 *
 * @param {State} state - position to classify
 * @param {number} repetitionCount - times the current position hash occurred in this game, including now (1 = first occurrence)
 * @returns {{over: boolean, result: ('white'|'black'|'draw'|null), reason: ('checkmate'|'stalemate'|'fifty'|'threefold'|'insufficient'|null)}} classification of the position
 */
function gameOver(state, repetitionCount) {
    if (generateMoves(state).length === 0) {
        if (inCheck(state, state.turn)) {
            return {
                over: true,
                result: opposite(state.turn) === WHITE ? 'white' : 'black',
                reason: 'checkmate',
            };
        }

        return { over: true, result: 'draw', reason: 'stalemate' };
    }

    if (state.halfmove >= 100) {
        return { over: true, result: 'draw', reason: 'fifty' };
    }

    if (repetitionCount >= 3) {
        return { over: true, result: 'draw', reason: 'threefold' };
    }

    if (insufficientMaterial(state)) {
        return { over: true, result: 'draw', reason: 'insufficient' };
    }

    return { over: false, result: null, reason: null };
}

const PIECE_LETTERS = ['', '', 'N', 'B', 'R', 'Q', 'K'];

/**
 * Disambiguation prefix for a non-pawn move: the file letter when it is
 * unique among same-type movers to the square, else the rank digit when
 * that is unique, else both.
 *
 * @param {State} state - position before the move
 * @param {Move} move - legal move being notated
 * @returns {string} prefix such as 'f' or '1', or '' when unambiguous
 */
function disambiguation(state, move) {
    if (typeOf(move.piece) === PAWN) {
        return '';
    }

    const type = typeOf(move.piece);
    const others = generateMoves(state).filter((o) =>
        o.from !== move.from && typeOf(o.piece) === type && o.to === move.to);

    if (others.length === 0) {
        return '';
    }

    const file = fileOf(move.from);
    const rank = rankOf(move.from);
    const fileLetter = String.fromCharCode(97 + file);
    const rankDigit = String(rank + 1);

    if (others.every((o) => fileOf(o.from) !== file)) {
        return fileLetter;
    }

    if (others.every((o) => rankOf(o.from) !== rank)) {
        return rankDigit;
    }

    return `${fileLetter}${rankDigit}`;
}

/**
 * Render a legal move in standard algebraic notation (SAN), e.g. 'Nf3',
 * 'exd5', 'O-O', 'a8=Q+', 'Rxa8#'.
 *
 * @param {State} state - position BEFORE the move is applied
 * @param {Move} move - legal move in state
 * @returns {string} SAN string with disambiguation, promotion and check/mate suffix
 */
function sanOf(state, move) {
    if (move.flag === FLAG_CASTLE_K) {
        return 'O-O';
    }

    if (move.flag === FLAG_CASTLE_Q) {
        return 'O-O-O';
    }

    const type = typeOf(move.piece);
    const isCapture = move.captured !== 0 || move.flag === FLAG_EP;
    let san = '';

    if (type !== PAWN) {
        san += PIECE_LETTERS[type] + disambiguation(state, move);
    } else if (isCapture) {
        san += String.fromCharCode(97 + fileOf(move.from));
    }

    if (isCapture) {
        san += 'x';
    }

    san += squareName(move.to);

    if (move.promo !== 0) {
        san += `=${PIECE_LETTERS[typeOf(move.promo)]}`;
    }

    const undo = makeMove(state, move);
    const givesCheck = inCheck(state, state.turn);
    const isMate = givesCheck && generateMoves(state).length === 0;

    unmakeMove(state, undo);

    if (isMate) {
        san += '#';
    } else if (givesCheck) {
        san += '+';
    }

    return san;
}

/**
 * Find the legal move matching a UCI string like 'e2e4' or 'e7e8q'.
 *
 * @param {State} state - position to search
 * @param {string} uci - move in UCI notation
 * @returns {Move|null} the matching legal move, or null when not legal
 */
function moveByUci(state, uci) {
    const promoLetter = uci.length === 5 ? uci[4] : '';
    const from = sqOf(uci.charCodeAt(0) - 97, uci.charCodeAt(1) - 49);
    const to = sqOf(uci.charCodeAt(2) - 97, uci.charCodeAt(3) - 49);

    return generateMoves(state).find(
        (move) => move.from === from
            && move.to === to
            && (promoLetter === ''
                ? move.promo === 0
                : 'nbrq'.indexOf(promoLetter) + 2 === typeOf(move.promo)),
    ) ?? null;
}

export {
    WHITE,
    BLACK,
    PAWN,
    KNIGHT,
    BISHOP,
    ROOK,
    QUEEN,
    KING,
    CASTLE_WK,
    CASTLE_WQ,
    CASTLE_BK,
    CASTLE_BQ,
    FLAG_NONE,
    FLAG_DOUBLE,
    FLAG_EP,
    FLAG_CASTLE_K,
    FLAG_CASTLE_Q,
    fileOf,
    rankOf,
    sqOf,
    squareName,
    colorOf,
    typeOf,
    opposite,
    parseFen,
    fenOf,
    initialState,
    isAttacked,
    kingSquare,
    inCheck,
    generateMoves,
    makeMove,
    unmakeMove,
    gameOver,
    insufficientMaterial,
    hasWinningMaterial,
    sanOf,
    moveByUci,
};
