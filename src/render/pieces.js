/* Piece + coordinate + decoration atlas. Piece outlines come from
   piecePaths.js (the Cburnett set, drawn in a 45x45 art space); coordinate
   glyphs and decorations use a 100x100 design space. No DOM globals at
   module scope: Path2D and OffscreenCanvas are touched only inside
   functions, so the module imports cleanly anywhere for pure index math. */
import { BLACK, WHITE } from '../engine/board.js';
import { PIECE_ART } from './piecePaths.js';

const DESIGN = 100;
const ART_SIZE = 45;
const COLS = 8;
const ROWS = 8;
const DEFAULT_TILE_PX = 128;

const WHITE_FILL = '#ffffff';
const OUTLINE_DARK = '#2b2b2b';

/* Piece letters by engine type index (PAWN..KING). */
const PIECE_LETTERS = ['P', 'N', 'B', 'R', 'Q', 'K'];

/* Tile slots (57 used): white P..K 0..5, black P..K 6..11, white file
   glyphs 'a'..'h' 12..19, white rank glyphs '1'..'8' 20..27, black file
   glyphs 28..35, black rank glyphs 36..43. */

/* Decoration tile slots (Task 9): flat overlays drawn as sprites so square
   highlights ride the proven sprite path instead of shader flag reads. */
const DECO_BASE = { tint: 44, sel: 46, dot: 48, check: 50, drag: 53, ring: 55 };
const DECO_CURSOR = 52;
const DECO_COLORS = {
    tint: ['rgb(236,227,166)', 'rgb(158,171,84)'],
    sel: ['rgb(240,231,180)', 'rgb(168,179,92)'],
    dot: ['rgb(153,153,135)', 'rgb(75,97,53)'],
    check: ['rgb(224,117,106)', 'rgb(176,83,56)'],
    drag: ['rgb(195,222,176)', 'rgb(111,162,88)'],
    ring: ['rgb(153,153,135)', 'rgb(75,97,53)'],
};
const CURSOR_COLOR = 'rgb(255,255,255)';

/**
 * Atlas tile of a piece: white P..K 0..5, black P..K 6..11 (same mapping as
 * the engine's Zobrist piece rows).
 *
 * @param {number} color - WHITE or BLACK
 * @param {number} type - PAWN..KING
 * @returns {number} tile index
 */
function pieceTile(color, type) {
    return (color === BLACK ? 6 : 0) + type - 1;
}

/**
 * Atlas tile of a coordinate glyph. Letters map to the file tiles, digits to
 * the rank tiles; `dark` selects the near-black variant (used on light
 * squares), otherwise the white variant.
 *
 * @param {string} ch - one of 'a'..'h' or '1'..'8'
 * @param {boolean} dark - true for the dark glyph variant
 * @returns {number} tile index, or -1 for any other character
 */
function glyphTile(ch, dark) {
    const code = ch.charCodeAt(0);

    if (code >= 97 && code <= 104) {
        return 12 + (code - 97) + (dark ? 16 : 0);
    }

    if (code >= 49 && code <= 56) {
        return 20 + (code - 49) + (dark ? 16 : 0);
    }

    return -1;
}

/**
 * Draw a single piece into a 2D context, scaled so the 45x45 Cburnett art
 * space maps onto `size` pixels. Used for atlas tiles and promotion-modal
 * buttons.
 *
 * @param {object} ctx - 2D canvas context (OffscreenCanvas or on-screen)
 * @param {number} color - WHITE or BLACK
 * @param {number} type - PAWN..KING
 * @param {number} size - tile edge in pixels
 * @returns {void}
 */
function drawPiece(ctx, color, type, size) {
    const paths = PIECE_ART[(color === BLACK ? 'b' : 'w') + PIECE_LETTERS[type - 1]];

    ctx.save();
    ctx.scale(size / ART_SIZE, size / ART_SIZE);

    for (const p of paths) {
        const path = new Path2D(p.d);

        ctx.lineWidth = p.sw;
        ctx.lineCap = p.cap;
        ctx.lineJoin = p.join;

        if (p.fill !== 'none') {
            ctx.fillStyle = p.fill;
            ctx.fill(path, p.rule);
        }

        if (p.stroke !== 'none') {
            ctx.strokeStyle = p.stroke;
            ctx.stroke(path);
        }
    }

    ctx.restore();
}

/**
 * Bake one coordinate glyph into its atlas tile.
 *
 * @param {object} ctx - atlas 2D context
 * @param {string} ch - glyph character
 * @param {boolean} dark - true for the near-black variant
 * @param {number} tile - atlas tile index
 * @param {number} tilePx - tile edge in pixels
 * @returns {void}
 */
function drawGlyphTile(ctx, ch, dark, tile, tilePx) {
    ctx.save();
    ctx.translate((tile % COLS) * tilePx, Math.floor(tile / COLS) * tilePx);
    ctx.scale(tilePx / DESIGN, tilePx / DESIGN);
    ctx.font = 'bold 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = dark ? OUTLINE_DARK : WHITE_FILL;
    ctx.fillText(ch, 50, 54);
    ctx.restore();
}

/**
 * Atlas tile of a square decoration overlay.
 *
 * @param {string} kind - 'tint', 'sel', 'dot', 'check', 'drag', 'ring' or 'cursor'
 * @param {boolean} dark - true for the variant meant on dark squares
 * @returns {number} tile index
 */
function decoTile(kind, dark) {
    if (kind === 'cursor') {
        return DECO_CURSOR;
    }

    return DECO_BASE[kind] + (dark ? 1 : 0);
}

/**
 * Bake one decoration overlay into its atlas tile.
 *
 * @param {object} ctx - atlas 2D context
 * @param {string} kind - overlay kind
 * @param {boolean} dark - true for the dark-square variant
 * @param {number} tile - atlas tile index
 * @param {number} tilePx - tile edge in pixels
 * @returns {void}
 */
function drawDecoTile(ctx, kind, dark, tile, tilePx) {
    ctx.save();
    ctx.translate((tile % COLS) * tilePx, Math.floor(tile / COLS) * tilePx);
    ctx.scale(tilePx / DESIGN, tilePx / DESIGN);
    ctx.fillStyle = kind === 'cursor' ? CURSOR_COLOR : DECO_COLORS[kind][dark ? 1 : 0];
    ctx.strokeStyle = ctx.fillStyle;

    if (kind === 'dot') {
        ctx.beginPath();
        ctx.arc(50, 50, 13, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === 'ring' || kind === 'cursor') {
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(50, 50, 47, 0, Math.PI * 2);
        ctx.stroke();
    } else {
        ctx.fillRect(0, 0, DESIGN, DESIGN);
    }

    ctx.restore();
}

/**
 * Build the 8x8 piece, coordinate and decoration atlas on an OffscreenCanvas.
 *
 * @param {number} [tilePx=128] - tile edge in pixels
 * @returns {{canvas: object, cols: number, rows: number, pieceTile: function(number, number): number, glyphTile: function(string, boolean): number, decoTile: function(string, boolean): number}} atlas with the baked canvas and tile-index functions
 */
function buildAtlas(tilePx = DEFAULT_TILE_PX) {
    const canvas = new OffscreenCanvas(COLS * tilePx, ROWS * tilePx);
    const ctx = canvas.getContext('2d');

    for (let tile = 0; tile < 12; tile += 1) {
        ctx.save();
        ctx.translate((tile % COLS) * tilePx, Math.floor(tile / COLS) * tilePx);
        drawPiece(ctx, tile < 6 ? WHITE : BLACK, (tile % 6) + 1, tilePx);
        ctx.restore();
    }

    for (let i = 0; i < 8; i += 1) {
        const file = String.fromCharCode(97 + i);
        const rank = String.fromCharCode(49 + i);

        drawGlyphTile(ctx, file, false, 12 + i, tilePx);
        drawGlyphTile(ctx, rank, false, 20 + i, tilePx);
        drawGlyphTile(ctx, file, true, 28 + i, tilePx);
        drawGlyphTile(ctx, rank, true, 36 + i, tilePx);
    }

    for (const kind of Object.keys(DECO_BASE)) {
        for (let dark = 0; dark < 2; dark += 1) {
            drawDecoTile(ctx, kind, dark === 1, decoTile(kind, dark === 1), tilePx);
        }
    }

    drawDecoTile(ctx, 'cursor', false, DECO_CURSOR, tilePx);

    return { canvas, cols: COLS, rows: ROWS, pieceTile, glyphTile, decoTile };
}

export {
    buildAtlas,
    drawPiece,
    glyphTile,
    pieceTile,
    decoTile,
};
