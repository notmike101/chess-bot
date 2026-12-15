/* Panel DOM updates (Task 10): pure navigation math plus render functions.
   No module-level DOM access so Node can import this file for tests. */
import { BISHOP, BLACK, KNIGHT, PAWN, QUEEN, ROOK, typeOf, WHITE } from '../engine/board.js';
import { evalBarFraction, formatClockMs } from './format.js';

/* Solid Unicode chess glyphs for captured pieces (text, not assets). */
const CAPTURED_GLYPHS = {
    [PAWN]: '♟',
    [KNIGHT]: '♞',
    [BISHOP]: '♝',
    [ROOK]: '♜',
    [QUEEN]: '♛',
};

/* Clock text turns this red under twenty seconds left. */
const CLOCK_LOW_MS = 20_000;

/**
 * Move-list navigation: clamp the current ply after a nav action.
 *
 * @param {number} current - current ply (0 = start position)
 * @param {number} total - total plies played
 * @param {'first'|'prev'|'next'|'last'} action - requested action
 * @returns {number} new current ply
 */
function navPly(current, total, action) {
    if (action === 'first') {
        return 0;
    }

    if (action === 'last') {
        return total;
    }

    if (action === 'next') {
        return Math.min(total, current + 1);
    }

    return Math.max(0, current - 1);
}

/**
 * Rebuild the move list from paired SAN strings.
 *
 * @param {HTMLElement} listEl - the <ol> to fill
 * @param {Array<{white: string, black?: string}>} sanPairs - one entry per full move
 * @param {number} currentPly - highlighted ply (0 = start, no button)
 * @param {function(number): void} onPlyClick - click handler, or null in live mode
 * @param {boolean} [autoScroll=true] - keep the highlighted move in view
 * @returns {void}
 */
function renderMoveList(listEl, sanPairs, currentPly, onPlyClick, autoScroll = true) {
    const scrollTop = listEl.scrollTop;
    let currentRow = null;

    listEl.replaceChildren();

    /**
     * Append one side's SAN button to the current row.
     *
     * @param {string|undefined} san - SAN text; undefined skips the button
     * @param {number} ply - 1-based ply index
     * @param {number} moveNumber - full-move number
     * @param {string} colorName - 'White' or 'Black' for the aria label
     * @returns {void}
     */
    const addSide = (san, ply, moveNumber, colorName) => {
        if (san === undefined) {
            return;
        }

        const button = document.createElement('button');

        button.type = 'button';
        button.textContent = san;
        button.dataset.ply = String(ply);
        button.setAttribute('aria-label', `${san} — move ${moveNumber}, ${colorName}`);

        if (ply === currentPly) {
            button.setAttribute('aria-current', 'true');
            currentRow = listEl.lastElementChild;
        }

        if (onPlyClick !== null) {
            button.addEventListener('click', () => onPlyClick(ply));
        }

        listEl.lastElementChild.append(button);
    };

    for (const [i, sanPair] of sanPairs.entries()) {
        const row = document.createElement('li');
        const number = document.createElement('span');

        number.className = 'move-no';
        number.textContent = `${i + 1}.`;
        row.append(number);
        listEl.append(row);

        addSide(sanPair.white, i * 2 + 1, i + 1, 'White');
        addSide(sanPair.black, i * 2 + 2, i + 1, 'Black');
    }

    if (!autoScroll) {
        return;
    }

    listEl.scrollTop = currentPly === 0 ? 0 : scrollTop;

    if (currentRow !== null) {
        const listRect = listEl.getBoundingClientRect();
        const rowRect = currentRow.getBoundingClientRect();

        if (rowRect.top < listRect.top) {
            listEl.scrollTop += rowRect.top - listRect.top;
        } else if (rowRect.bottom > listRect.bottom) {
            listEl.scrollTop += rowRect.bottom - listRect.bottom;
        }
    }
}

/**
 * Fill a captured-pieces slot with glyphs and a material-diff badge.
 *
 * @param {HTMLElement} el - the captured slot
 * @param {number[]} capturedCodes - piece codes captured by this player
 * @param {number} materialDiff - this player's material lead in pawns
 * @returns {void}
 */
function renderCaptured(el, capturedCodes, materialDiff) {
    const glyphs = capturedCodes.map((code) => CAPTURED_GLYPHS[typeOf(code)] ?? '');
    const prefix = materialDiff > 0 ? `+${materialDiff} ` : '';

    el.textContent = prefix + glyphs.join('');
}

/**
 * Refresh both clock faces: text, active side, low-time warning, visibility.
 *
 * @param {HTMLElement} elWhite - clock element for white
 * @param {HTMLElement} elBlack - clock element for black
 * @param {{whiteMs: number, blackMs: number, tc: object|null}} clock - clock state
 * @param {number} turn - side to move
 * @returns {void}
 */
function renderClocks(elWhite, elBlack, clock, turn) {
    const faces = [
        [elWhite, clock.whiteMs, WHITE],
        [elBlack, clock.blackMs, BLACK],
    ];

    for (const [el, ms, side] of faces) {
        el.hidden = clock.tc === null;
        el.textContent = formatClockMs(ms);
        el.classList.toggle('clock-active', clock.tc !== null && turn === side);
        el.classList.toggle('clock-low', clock.tc !== null && ms < CLOCK_LOW_MS);
    }
}

/**
 * Set the eval bar fill height from a white-positive centipawn value.
 *
 * @param {HTMLElement} fillEl - the fill div inside the eval bar
 * @param {number} cp - evaluation in centipawns
 * @returns {void}
 */
function renderEvalBar(fillEl, cp) {
    const fraction = evalBarFraction(cp);

    fillEl.style.height = `${(fraction * 100).toFixed(1)}%`;
}

/**
 * Set the two player names.
 *
 * @param {HTMLElement} topEl - top card name slot
 * @param {HTMLElement} bottomEl - bottom card name slot
 * @param {{top: string, bottom: string}} names - names per display slot
 * @returns {void}
 */
function setNames(topEl, bottomEl, names) {
    topEl.textContent = names.top;
    bottomEl.textContent = names.bottom;
}

export {
    navPly,
    renderCaptured,
    renderClocks,
    renderEvalBar,
    renderMoveList,
    setNames,
};
