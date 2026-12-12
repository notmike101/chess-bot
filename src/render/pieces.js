/* Procedural piece + coordinate atlas (Task 6). Every shape is authored in
   a 100x100 design space (y down, pedestal baseline near y=88) and scaled
   to the tile size. No DOM globals at module scope: Path2D and
   OffscreenCanvas are touched only inside functions, so the module imports
   cleanly anywhere for the pure index math. */
import { BISHOP, BLACK, KING, KNIGHT, PAWN, QUEEN, ROOK, WHITE } from '../engine/board.js';

const DESIGN = 100;
const COLS = 8;
const ROWS = 8;
const DEFAULT_TILE_PX = 128;

const WHITE_FILL = '#ffffff';
const BLACK_FILL = '#3d3d3d';
const OUTLINE_DARK = '#2b2b2b';
const OUTLINE_LIGHT = '#d9d9d9';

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
 * Append a circle subpath to a path.
 *
 * @param {object} path - Path2D to extend
 * @param {number} cx - center x in design units
 * @param {number} cy - center y in design units
 * @param {number} r - radius in design units
 * @returns {void}
 */
function addCircle(path, cx, cy, r) {
    path.moveTo(cx + r, cy);
    path.arc(cx, cy, r, 0, Math.PI * 2);
}

/**
 * Shared pedestal every piece stands on: a rounded base rect plus the
 * trapezoid rising from it. Subpath joints overlap by design units so the
 * stroke-then-fill draw hides them.
 *
 * @returns {object} Path2D with the pedestal subpaths
 */
function pedestalPath() {
    const path = new Path2D();

    path.roundRect(22, 80, 56, 10, 4);
    path.moveTo(35, 70);
    path.lineTo(65, 70);
    path.lineTo(71, 82);
    path.lineTo(29, 82);
    path.closePath();

    return path;
}

/**
 * Body path (pedestal excluded) for one piece type in design units. Shapes
 * overlap at every joint so the stroke-then-fill draw leaves a clean
 * silhouette.
 *
 * @param {number} type - PAWN..KING
 * @returns {object} Path2D with the body subpaths
 */
function bodyPath(type) {
    const path = new Path2D();

    switch (type) {
        case PAWN: {
            addCircle(path, 50, 30, 14);
            path.moveTo(42, 42);
            path.lineTo(58, 42);
            path.lineTo(54, 54);
            path.lineTo(46, 54);
            path.closePath();
            path.moveTo(44, 52);
            path.bezierCurveTo(42, 60, 38, 66, 36, 74);
            path.lineTo(64, 74);
            path.bezierCurveTo(62, 66, 58, 60, 56, 52);
            path.closePath();

            break;
        }
        case ROOK: {
            path.moveTo(30, 30);
            path.lineTo(30, 18);
            path.lineTo(34, 18);
            path.lineTo(34, 22);
            path.lineTo(42, 22);
            path.lineTo(42, 18);
            path.lineTo(46, 18);
            path.lineTo(46, 22);
            path.lineTo(54, 22);
            path.lineTo(54, 18);
            path.lineTo(58, 18);
            path.lineTo(58, 22);
            path.lineTo(66, 22);
            path.lineTo(66, 18);
            path.lineTo(70, 18);
            path.lineTo(70, 30);
            path.closePath();
            path.moveTo(36, 28);
            path.lineTo(64, 28);
            path.lineTo(60, 68);
            path.lineTo(40, 68);
            path.closePath();
            path.rect(34, 66, 32, 8);

            break;
        }
        case KNIGHT: {
            const points = [
                [36, 74],
                [34, 58],
                [38, 44],
                [34, 36],
                [40, 24],
                [50, 18],
                [58, 20],
                [66, 28],
                [62, 34],
                [54, 34],
                [58, 44],
                [52, 52],
                [58, 60],
                [60, 74],
            ];

            path.moveTo(points[0][0], points[0][1]);

            for (const [x, y] of points.slice(1)) {
                path.lineTo(x, y);
            }

            path.closePath();

            break;
        }
        case BISHOP: {
            path.moveTo(50, 12);
            path.bezierCurveTo(40, 22, 35, 34, 36, 44);
            path.bezierCurveTo(37, 52, 43, 60, 50, 60);
            path.bezierCurveTo(57, 60, 63, 52, 64, 44);
            path.bezierCurveTo(65, 34, 60, 22, 50, 12);
            path.closePath();
            addCircle(path, 50, 10, 4);
            path.rect(38, 56, 24, 16);

            break;
        }
        case QUEEN: {
            path.moveTo(28, 32);
            path.lineTo(30, 20);
            path.lineTo(35, 34);
            path.lineTo(40, 17);
            path.lineTo(45, 34);
            path.lineTo(50, 16);
            path.lineTo(55, 34);
            path.lineTo(60, 17);
            path.lineTo(65, 34);
            path.lineTo(70, 20);
            path.lineTo(72, 32);
            path.closePath();
            path.rect(28, 30, 44, 10);
            addCircle(path, 30, 20, 3);
            addCircle(path, 40, 17, 3);
            addCircle(path, 50, 16, 3);
            addCircle(path, 60, 17, 3);
            addCircle(path, 70, 20, 3);
            path.moveTo(34, 38);
            path.lineTo(66, 38);
            path.lineTo(60, 74);
            path.lineTo(40, 74);
            path.closePath();

            break;
        }
        case KING: {
            path.rect(47, 8, 6, 18);
            path.roundRect(40, 13, 20, 6, 2);
            path.moveTo(34, 24);
            path.lineTo(66, 24);
            path.arc(66, 29, 5, -Math.PI / 2, Math.PI / 2);
            path.lineTo(34, 34);
            path.arc(34, 29, 5, Math.PI / 2, (3 * Math.PI) / 2);
            path.closePath();
            path.moveTo(34, 32);
            path.lineTo(66, 32);
            path.lineTo(60, 74);
            path.lineTo(40, 74);
            path.closePath();
            path.rect(36, 68, 28, 6);

            break;
        }
    // No default
    }

    return path;
}

/**
 * Stroke the per-piece details (eye, mane, mitre slit) on top of the filled
 * body in the outline color.
 *
 * @param {object} ctx - 2D canvas context in design space
 * @param {number} type - PAWN..KING
 * @param {string} outline - outline color
 * @returns {void}
 */
function drawDetails(ctx, type, outline) {
    ctx.strokeStyle = outline;
    ctx.fillStyle = outline;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';

    if (type === KNIGHT) {
        ctx.beginPath();
        ctx.moveTo(46, 22);
        ctx.quadraticCurveTo(39, 30, 37, 44);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(52, 28, 2, 0, Math.PI * 2);
        ctx.fill();
    } else if (type === BISHOP) {
        ctx.beginPath();
        ctx.moveTo(50, 26);
        ctx.lineTo(58, 34);
        ctx.stroke();
    }
}

/**
 * Draw a single piece into a 2D context, scaled so the 100x100 design space
 * maps onto `size` pixels. Used for atlas tiles and promotion-modal buttons.
 *
 * @param {object} ctx - 2D canvas context (OffscreenCanvas or on-screen)
 * @param {number} color - WHITE or BLACK
 * @param {number} type - PAWN..KING
 * @param {number} size - tile edge in pixels
 * @returns {void}
 */
function drawPiece(ctx, color, type, size) {
    const white = color === WHITE;
    const outline = white ? OUTLINE_DARK : OUTLINE_LIGHT;

    ctx.save();
    ctx.scale(size / DESIGN, size / DESIGN);

    const path = bodyPath(type);

    path.addPath(pedestalPath());

    /* Stroke at double width, then fill: the fill covers the inner half of
       the stroke and hides joints between overlapping subpaths, leaving a
       clean outer silhouette at the planned 3 / 2.5 units. */
    ctx.lineWidth = white ? 6 : 5;
    ctx.strokeStyle = outline;
    ctx.stroke(path);
    ctx.fillStyle = white ? WHITE_FILL : BLACK_FILL;
    ctx.fill(path);

    /* Subtle top-light shading clipped to the piece. */
    const shade = ctx.createLinearGradient(0, 6, 0, 90);

    shade.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    shade.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.save();
    ctx.clip(path);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, DESIGN, DESIGN);
    ctx.restore();

    drawDetails(ctx, type, outline);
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
