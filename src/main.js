/* Boot: renderer init, controller handoff, error path, resize wiring. */
import { createAudio } from './audio.js';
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

        const audio = createAudio();

        wireMute(audio);
        globalThis.addEventListener('pointerdown', () => {
            audio.unlock();
        }, { once: true });
        globalThis.addEventListener('keydown', () => {
            audio.unlock();
        }, { once: true });

        /**
         * Route controller sound events to the synth.
         *
         * @param {string} name - sound recipe name
         * @returns {void}
         */
        function onSound(name) {
            audio.play(name);
        }

        const app = createApp({ canvas, renderer, onSound });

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

/**
 * Wire the mute button: toggle persisted mute and mirror it in label and ARIA.
 *
 * @param {object} audio - audio controller from createAudio
 * @returns {void}
 */
function wireMute(audio) {
    const btn = document.getElementById('mute-btn');

    /**
     * Mirror the current mute state into the button.
     *
     * @returns {void}
     */
    function paint() {
        btn.setAttribute('aria-pressed', String(audio.isMuted()));
        btn.textContent = audio.isMuted() ? 'Sound: off' : 'Sound: on';
    }

    btn.addEventListener('click', () => {
        audio.setMuted(!audio.isMuted());
        paint();
    });

    paint();
}

boot();
