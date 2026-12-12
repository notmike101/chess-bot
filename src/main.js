/* Boot: renderer init, start-position render, error path, resize wiring.
   The Task 8 controller takes over frame ownership from here. */
import { initialState } from './engine/board.js';
import { createRenderer } from './render/gpu.js';

/* Module-level frame; Task 8's controller owns and mutates it. */
let currentFrame = null;

/**
 * Frame showing `state` with nothing selected, hovered or dragged.
 *
 * @param {object} state - board state
 * @returns {object} frame per the gpu.js Frame contract
 */
function emptyFrame(state) {
    return {
        state,
        flipped: false,
        selected: -1,
        legalMoves: [],
        lastMove: null,
        checkSq: -1,
        hoverSq: -1,
        cursorSq: -1,
        drag: null,
    };
}

/**
 * Boot the renderer, draw the start position, and re-render on resize.
 *
 * @returns {Promise<void>}
 */
async function boot() {
    const status = document.getElementById('status');
    const canvas = document.getElementById('board-canvas');
    const errorBox = document.getElementById('webgpu-error');

    try {
        const renderer = await createRenderer(canvas);

        renderer.resize();
        currentFrame = emptyFrame(initialState());
        renderer.render(currentFrame);
        new ResizeObserver(() => {
            renderer.resize();
            renderer.render(currentFrame);
        }).observe(canvas.parentElement);
        status.textContent = 'Your move.';
    } catch (err) {
        errorBox.textContent = 'WebGPU is required to play. Your browser does not support it (or it is disabled.)';
        errorBox.hidden = false;
        status.textContent = 'Renderer failed to start.';
        console.error(err);
    }
}

boot();
