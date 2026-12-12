/* Boot: renderer init, controller handoff, error path, resize wiring. */
import { decodeShare } from './pgn.js';
import { createRenderer } from './render/gpu.js';
import { createApp } from './ui/app.js';

/**
 * Boot the renderer, hand the board to the controller, and re-render on resize.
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

        const app = createApp({ canvas, renderer });

        loadHash(app);
        globalThis.addEventListener('hashchange', () => {
            loadHash(app);
        });

        new ResizeObserver(() => {
            renderer.resize();
            app.render();
        }).observe(canvas.parentElement);
    } catch (err) {
        errorBox.textContent = 'WebGPU is required to play. Your browser does not support it (or it is disabled.)';
        errorBox.hidden = false;
        status.textContent = 'Renderer failed to start.';
        console.error(err);
    }
}

/**
 * Load a shared game from the URL hash when one is present.
 *
 * @param {object} app - game controller exposing loadShared(payload)
 * @returns {void}
 */
function loadHash(app) {
    if (!location.hash.startsWith('#g=')) {
        return;
    }

    const payload = decodeShare(location.hash);

    if (payload !== null) {
        app.loadShared(payload);
    } else {
        console.warn('Ignoring malformed share hash.');
    }
}

boot();
