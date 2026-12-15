/* Task 8 controller: selection and click-to-move, promotion modal, worker
   handoff, resign, keyboard cursor skeleton, live announcements. */
import { createAgentBridge } from '../agent/bridge.js';
import { makeError, makeGameover, makeHello, makeState, parseAgentMessage, validateAgentMessage } from '../agent/protocol.js';
import {
    applyIncrement,
    createClock,
    flagFall,
    tickClock,
    timeoutResult,
    TIME_CONTROLS,
} from '../clock.js';
import {
    BISHOP,
    BLACK,
    FLAG_CASTLE_K,
    FLAG_CASTLE_Q,
    FLAG_EP,
    KING,
    KNIGHT,
    QUEEN,
    ROOK,
    WHITE,
    colorOf,
    fenOf,
    gameOver,
    generateMoves,
    hasWinningMaterial,
    inCheck,
    initialState,
    kingSquare,
    makeMove,
    moveByUci,
    opposite,
    parseFen,
    sanOf,
    squareName,
    typeOf,
} from '../engine/board.js';
import { evaluateWhite, PIECE_VALUES } from '../engine/search.js';
import { encodeShare, toPgn } from '../pgn.js';
import { drawPiece } from '../render/pieces.js';
import { navPly, renderCaptured, renderClocks, renderEvalBar, renderMoveList, setNames } from './panels.js';

/* Promotion choices in chess.com button order. */
const PROMO_TYPES = [QUEEN, ROOK, BISHOP, KNIGHT];
const PROMO_NAMES = ['queen', 'rook', 'bishop', 'knight'];
const PROMO_LETTERS = ['n', 'b', 'r', 'q'];

/* Pointer travel (px) that turns a click into a drag. */
const DRAG_THRESHOLD_PX = 5;
const REVIEW_STEP_MS = 1_000;

/**
 * The rook's own square of a castling move, so dropping the dragged king
 * onto the rook castles as well. Never a legal king destination while the
 * rook stands there, so the mapping is unambiguous; -1 for other moves.
 *
 * @param {object} move - legal move from generateMoves
 * @returns {number} rook square, or -1 when the move is not a castle
 */
function castleRookSquare(move) {
    if (move.flag === FLAG_CASTLE_K) {
        return move.to + 1;
    }

    if (move.flag === FLAG_CASTLE_Q) {
        return move.to - 2;
    }

    return -1;
}

/**
 * Format a move as a UCI string like 'e2e4' or 'e7e8q'.
 *
 * @param {import('../engine/board.js').Move} move - move to format
 * @returns {string} UCI string
 */
function uciOf(move) {
    const promo = move.promo === 0 ? '' : PROMO_LETTERS[typeOf(move.promo) - 2];

    return `${squareName(move.from)}${squareName(move.to)}${promo}`;
}

/**
 * Create the game controller: owns state, history, clocks and phases, and
 * wires clicks, keyboard, buttons, the bot worker and the promotion modal.
 *
 * @param {object} deps - injected dependencies
 * @param {object} deps.canvas - the board canvas element
 * @param {object} deps.renderer - renderer from gpu.js createRenderer
 * @param {function(string): void} [deps.onSound] - sound hook (Task 12)
 * @returns {object} controller API {startGame, render, playUci, snapshot}
 */
function createApp({ canvas, renderer, onSound }) {
    const statusEl = document.getElementById('status');
    const srLive = document.getElementById('sr-live');
    const modal = document.getElementById('promotion-modal');
    const promoOptions = document.getElementById('promotion-options');
    const resignBtn = document.getElementById('resign-btn');
    const newGameBtn = document.getElementById('new-game-btn');
    const sideSelect = document.getElementById('side-select');
    const tcSelect = document.getElementById('tc-select');
    const moveListEl = document.getElementById('move-list');
    const clockTop = document.getElementById('clock-top');
    const clockBottom = document.getElementById('clock-bottom');
    const capturedTop = document.getElementById('captured-top');
    const capturedBottom = document.getElementById('captured-bottom');
    const nameTop = document.getElementById('name-top');
    const nameBottom = document.getElementById('name-bottom');
    const reviewBanner = document.getElementById('review-banner');
    const reviewBannerText = document.getElementById('review-banner-text');
    const reviewLiveBtn = document.getElementById('review-live-btn');
    const newGameBar = document.getElementById('new-game-bar');
    const reviewNav = document.getElementById('review-nav');
    const navFirstBtn = document.getElementById('nav-first');
    const navPrevBtn = document.getElementById('nav-prev');
    const navPlayBtn = document.getElementById('nav-play');
    const navNextBtn = document.getElementById('nav-next');
    const navLastBtn = document.getElementById('nav-last');
    const shareRow = document.getElementById('share-row');
    const copyLinkBtn = document.getElementById('copy-link-btn');
    const copyPgnBtn = document.getElementById('copy-pgn-btn');
    const downloadPgnBtn = document.getElementById('download-pgn-btn');
    const evalFill = document.getElementById('eval-fill');
    const botSelect = document.getElementById('bot-select');
    const agentStatus = document.getElementById('agent-status');
    const agentStatusText = document.getElementById('agent-status-text');
    const agentGuideLink = document.getElementById('agent-guide-link');
    const copyAgentPromptBtn = document.getElementById('copy-agent-prompt-btn');

    const startFen = fenOf(initialState());
    const promoButtons = [];

    let state = initialState();
    let history = [];
    let hashCounts = new Map([[startFen, 1]]);
    let phase = 'user';
    let result = null;
    let reviewPly = null;
    let reviewTimer = 0;
    let sharedPayload = null;
    let flipped = false;
    let userColor = WHITE;
    let selected = -1;
    let legalMoves = [];
    let cursorSq = -1;
    let drag = null;
    let gen = 0;
    let tcKey = 'unlimited';
    let pendingPromo = null;
    let resignArmed = false;
    let resignTimer = 0;
    let clock = createClock(TIME_CONTROLS[tcKey]);
    let lastClockPaint = 0;
    let botMode = 'built-in';
    const lowtimeFired = new Set();

    const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });

    /**
     * Relay connection status changed: refresh the agent strip while visible.
     *
     * @param {string} connection - 'connected' or 'disconnected'
     * @returns {void}
     */
    function onBridgeStatus(connection) {
        if (agentStatus.hidden) {
            return;
        }

        if (connection === 'disconnected') {
            agentStatusText.textContent = 'Relay disconnected';

            return;
        }

        agentStatusText.textContent = phase === 'botThinking'
            ? 'Waiting for agent...'
            : 'Agent connected';
    }

    /**
     * Relay stream opened: announce the bot's seat and push state in agent mode.
     *
     * @returns {void}
     */
    function onBridgeConnect() {
        if (botMode === 'agent') {
            bridge.send(makeHello({ botColor: userColor === WHITE ? 'b' : 'w', url: location.href }));
            pushAgentState();
        }
    }

    const bridge = createAgentBridge({
        onMessage: onAgentMessage,
        onStatus: onBridgeStatus,
        onConnect: onBridgeConnect,
    });

    /**
     * Queue text for the screen reader, clearing first so repeats announce.
     *
     * @param {string} text - message to announce
     * @returns {void}
     */
    function announce(text) {
        srLive.textContent = '';
        requestAnimationFrame(() => {
            srLive.textContent = text;
        });
    }

    /**
     * Set the status line under the board controls.
     *
     * @param {string} text - status line content
     * @returns {void}
     */
    function setStatus(text) {
        statusEl.textContent = text;
    }

    /**
     * Repaint the board from controller state.
     *
     * @returns {void}
     */
    function render() {
        const rect = canvas.getBoundingClientRect();
        const view = viewState();

        renderer.render({
            state: view,
            flipped,
            selected,
            legalMoves,
            lastMove: reviewLastMove(),
            checkSq: inCheck(view, view.turn) ? kingSquare(view, view.turn) : -1,
            cursorSq,
            drag: drag === null || !drag.moved
                ? null
                : {
                        piece: drag.piece,
                        from: drag.from,
                        x: (drag.clientX - rect.left) * (canvas.width / rect.width),
                        y: (drag.clientY - rect.top) * (canvas.height / rect.height),
                    },
        });
    }

    /**
     * Position on display: the review position, or the live state.
     *
     * @returns {import('../engine/board.js').State} position to display
     */
    function viewState() {
        if (reviewPly === null) {
            return state;
        }

        return parseFen(reviewPly === 0 ? startFen : history[reviewPly].fen);
    }

    /**
     * Last-move tint squares for the displayed position.
     *
     * @returns {{from: number, to: number}|null} squares to tint
     */
    function reviewLastMove() {
        if (reviewPly !== null) {
            return reviewPly === 0
                ? null
                : { from: history[reviewPly - 1].from, to: history[reviewPly - 1].to };
        }

        return history.length === 0
            ? null
            : { from: history[history.length - 1].from, to: history[history.length - 1].to };
    }

    /**
     * Count occurrences of the current position in this game.
     *
     * @returns {number} repetition count of the current position
     */
    function repetitionCount() {
        return hashCounts.get(fenOf(state)) ?? 0;
    }

    /**
     * Reset clocks from a time-control key ('unlimited', '5+0', ...).
     *
     * @param {string} key - time-control key from the select
     * @returns {void}
     */
    function setClock(key) {
        tcKey = key;
        clock = createClock(TIME_CONTROLS[key]);
        clock.lastNow = performance.now();
    }

    /**
     * Total PIECE_VALUES of one color's non-king pieces on the board.
     *
     * @param {number} color - side to sum
     * @returns {number} material total in centipawn units
     */
    function materialTotal(color) {
        let total = 0;

        for (const piece of state.board) {
            if (piece !== 0 && colorOf(piece) === color && typeOf(piece) !== KING) {
                total += PIECE_VALUES[typeOf(piece)];
            }
        }

        return total;
    }

    /**
     * Paint both clock faces for the displayed position, frozen in review.
     *
     * @returns {void}
     */
    function paintClockFaces() {
        const whiteEl = flipped ? clockTop : clockBottom;
        const blackEl = flipped ? clockBottom : clockTop;
        let whiteMs = clock.whiteMs;
        let blackMs = clock.blackMs;
        let turn = state.turn;

        if (reviewPly !== null) {
            const entry = reviewPly === 0 ? null : history[reviewPly];
            const initial = TIME_CONTROLS[tcKey]?.initialMs ?? 0;

            whiteMs = entry === null ? initial : entry.whiteMs;
            blackMs = entry === null ? initial : entry.blackMs;
            turn = reviewPly === 0 ? WHITE : opposite(history[reviewPly - 1].mover);
        }

        renderClocks(whiteEl, blackEl, { whiteMs, blackMs, tc: clock.tc }, turn);
    }

    /**
     * Refresh every side panel from controller state.
     *
     * @returns {void}
     */
    function updatePanels() {
        const sanPairs = [];

        for (let i = 0; i < history.length; i += 2) {
            sanPairs.push({
                white: history[i].san,
                black: history[i + 1]?.san,
            });
        }

        const topColor = opposite(userColor);
        const topCaptured = history
            .filter((entry) => entry.mover === topColor && entry.captured !== 0)
            .map((entry) => entry.captured);
        const bottomCaptured = history
            .filter((entry) => entry.mover === userColor && entry.captured !== 0)
            .map((entry) => entry.captured);
        const diff = materialTotal(userColor) - materialTotal(topColor);

        renderCaptured(capturedTop, topCaptured, diff < 0 ? Math.round(-diff / 100) : 0);
        renderCaptured(capturedBottom, bottomCaptured, diff > 0 ? Math.round(diff / 100) : 0);
        renderEvalBar(evalFill, evaluateWhite(viewState()));
        setNames(nameTop, nameBottom, { top: 'Chess Bot (~1000)', bottom: 'You' });
        updateReviewUI();
        paintClockFaces();
        renderMoveList(
            moveListEl,
            sanPairs,
            reviewPly === null ? history.length : reviewPly,
            setReview,
        );
    }

    /**
     * Show or hide the review banner, nav row and share row with their text.
     *
     * @returns {void}
     */
    function updateReviewUI() {
        const reviewing = reviewPly !== null;
        const sharedGame = sharedPayload !== null;

        reviewNav.hidden = !reviewing && !sharedGame && !(phase === 'over' && history.length > 0);
        navPlayBtn.disabled = history.length === 0;
        navPlayBtn.textContent = reviewTimer === 0 ? 'Play' : 'Pause';
        shareRow.hidden = !reviewing && !sharedGame && phase !== 'over';
        resignBtn.disabled = phase === 'setup';

        if (reviewing) {
            reviewBanner.hidden = false;
            reviewBannerText.textContent = reviewPly === 0
                ? 'Reviewing the start position.'
                : `Reviewing move ${Math.ceil(reviewPly / 2)} of ${Math.ceil(history.length / 2)}.`;
        } else if (sharedGame) {
            reviewBanner.hidden = false;
            reviewBannerText.textContent = 'Viewing a shared game.';
        } else {
            reviewBanner.hidden = true;

            if (botMode === 'agent' && phase !== 'over') {
                pushAgentState();
            }
        }

        newGameBar.hidden = sharedGame;
        resignBtn.hidden = sharedGame;
        reviewLiveBtn.hidden = reviewBanner.hidden;
        reviewLiveBtn.textContent = sharedGame ? 'Play your own game' : 'Return to game';
    }

    /**
     * Show an earlier ply, or use the current game position at the end.
     *
     * @param {number|null} ply - ply to display, or null for the current position
     * @param {boolean} [keepPlaying=false] - leave the playback timer running
     * @returns {void}
     */
    function setReview(ply, keepPlaying = false) {
        if (!keepPlaying) {
            stopReviewPlayback();
        }

        reviewPly = ply === history.length ? null : ply;
        selected = -1;
        legalMoves = [];
        updatePanels();
        render();

        if (reviewPly !== null) {
            announce(reviewPly === 0 ? 'Reviewing the start position.' : `Reviewing move ${Math.ceil(reviewPly / 2)}.`);
        }
    }

    /**
     * Clear the automatic review timer.
     *
     * @returns {void}
     */
    function stopReviewPlayback() {
        clearInterval(reviewTimer);
        reviewTimer = 0;
    }

    /**
     * Advance one turn and stop playback at the last position.
     *
     * @returns {void}
     */
    function advanceReviewPlayback() {
        const next = navPly(reviewPly ?? history.length, history.length, 'next');

        setReview(next, next < history.length);
    }

    /**
     * Pause or resume review playback, restarting from the end if necessary.
     *
     * @returns {void}
     */
    function toggleReviewPlayback() {
        if (reviewTimer !== 0) {
            stopReviewPlayback();
            updateReviewUI();

            return;
        }

        if (history.length === 0) {
            return;
        }

        reviewTimer = setInterval(advanceReviewPlayback, REVIEW_STEP_MS);

        if (reviewPly === null) {
            setReview(0, true);
        } else {
            updateReviewUI();
        }
    }

    /**
     * Advance the clock every frame and repaint the faces at about 4 Hz.
     *
     * @param {number} now - rAF timestamp in ms
     * @returns {void}
     */
    function clockLoop(now) {
        if (phase === 'user' || phase === 'botThinking') {
            tickClock(clock, state.turn, now);
            checkLowTime(state.turn);

            const faller = flagFall(clock);

            if (faller !== null) {
                resolveTimeout(faller);
            }
        }

        if (now - lastClockPaint >= 250) {
            lastClockPaint = now;
            paintClockFaces();
        }

        requestAnimationFrame(clockLoop);
    }

    /**
     * End the game on a flag fall: win for the opponent when they still hold
     * winning material, draw otherwise.
     *
     * @param {number} faller - color whose flag fell
     * @returns {void}
     */
    function resolveTimeout(faller) {
        const winner = opposite(faller);
        const decided = timeoutResult(faller, hasWinningMaterial(state, winner)) === 'win';
        const winnerName = winner === WHITE ? 'White' : 'Black';
        const userWins = winner === userColor;

        phase = 'over';

        if (decided) {
            result = winner === WHITE ? 'white' : 'black';
        } else {
            result = 'draw';
        }

        if (decided) {
            setStatus(`${winnerName} wins on time. ${userWins ? 'You win!' : 'You lose.'}`);
            announce(`${winnerName} wins on time. Game over.`);
        } else {
            setStatus('Draw — timeout with no winning material on the board.');
            announce('Draw on time. Game over.');
        }

        onSound?.(overSound(result));
        updatePanels();
        render();

        if (botMode === 'agent') {
            bridge.send(makeGameover({ result: resultToken(), reason: 'timeout' }));
        }
    }

    /**
     * Human-readable result line for a gameOver classification.
     *
     * @param {{over: boolean, result: string|null, reason: string|null}} over - gameOver classification
     * @returns {string} result line
     */
    function resultText(over) {
        if (over.result === 'draw') {
            return `Draw by ${over.reason}.`;
        }

        const winner = over.result === 'white' ? 'White' : 'Black';
        const user = userColor === WHITE ? 'white' : 'black';
        const verdict = over.result === user ? 'You win!' : 'You lose.';

        return `${winner} wins (${over.reason}) ${verdict}`;
    }

    /**
     * Ask the worker for the bot's move with a fresh generation tag.
     *
     * @returns {void}
     */
    function requestBotMove() {
        if (botMode === 'agent') {
            phase = 'botThinking';
            setStatus('Waiting for agent...');
            announce('Waiting for agent.');
            pushAgentState();

            return;
        }

        gen += 1;
        worker.postMessage({ type: 'think', gen, fen: fenOf(state) });
    }

    /**
     * Share token for the current result variable.
     *
     * @returns {string} '1-0', '0-1' or '1/2-1'
     */
    function resultToken() {
        if (result === 'white') {
            return '1-0';
        }

        if (result === 'black') {
            return '0-1';
        }

        return '1/2-1';
    }

    /**
     * Push the live game state to the connected agent.
     *
     * @returns {void}
     */
    function pushAgentState() {
        bridge.send(makeState({
            fen: fenOf(state),
            turn: state.turn === WHITE ? 'w' : 'b',
            legal: generateMoves(state).map(uciOf),
            phase,
            moveNo: history.length,
            tc: tcKey,
            clocks: { whiteMs: clock.whiteMs, blackMs: clock.blackMs },
        }));
    }

    /**
     * Handle one agent message from the relay.
     *
     * @param {string} body - raw relay frame body
     * @returns {void}
     */
    function onAgentMessage(body) {
        const parsed = parseAgentMessage(body);

        if (!parsed.ok) {
            bridge.send(makeError({ code: parsed.code, detail: 'malformed message' }));

            return;
        }

        const ctx = {
            legal: generateMoves(state).map(uciOf),
            turn: state.turn === WHITE ? 'w' : 'b',
            phase,
            botColor: userColor === WHITE ? 'b' : 'w',
        };
        const verdict = validateAgentMessage(parsed.msg, ctx);

        if (parsed.msg.type === 'ping') {
            pushAgentState();

            return;
        }

        if (!verdict.ok) {
            bridge.send(makeError({ code: verdict.code, detail: verdict.detail }));

            return;
        }

        if (parsed.msg.type === 'resign') {
            finishResign(userColor === WHITE ? BLACK : WHITE);

            return;
        }

        const move = moveByUci(state, parsed.msg.uci);

        if (move !== null) {
            commitMove(move);
        }
    }

    /**
     * Handle one worker protocol message.
     *
     * @param {object} event - worker message event
     * @returns {void}
     */
    function onWorkerMessage(event) {
        const data = event.data;

        if (data.type === 'error') {
            if (phase === 'botThinking') {
                phase = 'user';
                setStatus('Bot error — your move.');
                announce('Bot failed to move. Your move.');
            }

            return;
        }

        if (data.type !== 'move' || data.gen !== gen || phase === 'over') {
            return;
        }

        const move = moveByUci(state, data.uci);

        if (move === null) {
            return;
        }

        commitMove(move);
    }

    /**
     * Record one move and advance state, clocks, repetition hashes and panels.
     *
     * @param {import('../engine/board.js').Move} move - legal move to play
     * @returns {string} SAN of the played move
     */
    function applyMove(move) {
        const san = sanOf(state, move);

        history.push({
            fen: fenOf(state),
            san,
            uci: uciOf(move),
            from: move.from,
            to: move.to,
            captured: move.captured ?? 0,
            mover: colorOf(move.piece),
            whiteMs: clock.whiteMs,
            blackMs: clock.blackMs,
        });

        tickClock(clock, state.turn, performance.now());
        makeMove(state, move);
        applyIncrement(clock, colorOf(move.piece));

        const fen = fenOf(state);

        hashCounts.set(fen, (hashCounts.get(fen) ?? 0) + 1);
        playMoveSounds(move);
        updatePanels();

        return san;
    }

    /**
     * Fire the sound effect for one applied move: base thock, promotion
     * sweep, then a check blip when the move checks the opponent.
     *
     * @param {import('../engine/board.js').Move} move - move just played
     * @returns {void}
     */
    function playMoveSounds(move) {
        if (move.captured !== 0 || move.flag === FLAG_EP) {
            onSound?.('capture');
        } else if (move.flag === FLAG_CASTLE_K || move.flag === FLAG_CASTLE_Q) {
            onSound?.('castle');
        } else {
            onSound?.('move');
        }

        if (move.promo !== 0) {
            onSound?.('promote');
        }

        if (inCheck(state, state.turn)) {
            onSound?.('check');
        }
    }

    /**
     * Map a finished-game result to the user's win/lose/draw sound name.
     *
     * @param {string|null} outcome - result token ('white', 'black' or 'draw')
     * @returns {string} sound name
     */
    function overSound(outcome) {
        if (outcome === 'draw') {
            return 'draw';
        }

        return outcome === (userColor === WHITE ? 'white' : 'black') ? 'win' : 'lose';
    }

    /**
     * Play the low-time beep once per side when their clock drops to 10 s.
     *
     * @param {number} color - side to move whose clock just ticked
     * @returns {void}
     */
    function checkLowTime(color) {
        if (lowtimeFired.has(color)) {
            return;
        }

        const ms = color === WHITE ? clock.whiteMs : clock.blackMs;

        if (ms <= 10_000) {
            lowtimeFired.add(color);
            onSound?.('lowtime');
        }
    }

    /**
     * Play one move (user or bot), then route to the next phase.
     *
     * @param {import('../engine/board.js').Move} move - legal move to play
     * @returns {void}
     */
    function commitMove(move) {
        const san = applyMove(move);
        const over = gameOver(state, repetitionCount());

        if (over.over) {
            phase = 'over';
            result = over.result;
            setStatus(resultText(over));
            announce(`${resultText(over)} Game over.`);
            onSound?.(overSound(over.result));
            updatePanels();
            render();

            if (botMode === 'agent') {
                bridge.send(makeGameover({ result: resultToken(), reason: over.reason ?? 'game-over' }));
            }

            return;
        }

        if (colorOf(move.piece) === userColor) {
            phase = 'botThinking';
            setStatus('Bot is thinking...');
            announce(`You played ${san}. Bot is thinking.`);
            requestBotMove();
        } else {
            phase = 'user';
            setStatus('Your move.');
            announce(`Bot played ${san}. Your move.`);
        }

        render();

        if (botMode === 'agent') {
            pushAgentState();
        }
    }

    /**
     * Clear the current selection and repaint.
     *
     * @returns {void}
     */
    function clearSelection() {
        selected = -1;
        legalMoves = [];
        render();
    }

    /**
     * Click/keyboard intent on one square: select, move or clear.
     *
     * @param {number} sq - square index the user acted on
     * @returns {void}
     */
    function intent(sq) {
        if (phase !== 'user' || sq < 0) {
            return;
        }

        if (selected >= 0) {
            const targets = legalMoves.filter((move) => move.to === sq);

            if (targets.length === 1) {
                clearSelection();
                commitMove(targets[0]);

                return;
            }

            if (targets.length > 1) {
                clearSelection();
                openPromotion(targets);

                return;
            }
        }

        const piece = state.board[sq];

        if (piece !== 0 && colorOf(piece) === userColor) {
            selected = sq;
            legalMoves = generateMoves(state).filter((move) => move.from === sq);
            render();

            return;
        }

        clearSelection();
    }

    /**
     * Map a pointer event to a board square, or -1 outside the board.
     *
     * @param {MouseEvent} event - pointer event on the canvas
     * @returns {number} square index or -1
     */
    function squareOfPointer(event) {
        const rect = canvas.getBoundingClientRect();
        const cell = rect.width / 8;
        const dCol = Math.floor((event.clientX - rect.left) / cell);
        const dRow = Math.floor((event.clientY - rect.top) / cell);

        if (dCol < 0 || dCol > 7 || dRow < 0 || dRow > 7) {
            return -1;
        }

        const file = flipped ? 7 - dCol : dCol;
        const rank = flipped ? dRow : 7 - dRow;

        return rank * 8 + file;
    }

    /**
     * Move the keyboard cursor one display cell, clamped to the board.
     *
     * @param {number} dCol - display column delta
     * @param {number} dRow - display row delta
     * @returns {void}
     */
    function moveCursor(dCol, dRow) {
        let dColNow;
        let dRowNow;

        if (cursorSq < 0) {
            dColNow = flipped ? 3 : 4;
            dRowNow = 6;
        } else {
            const file = cursorSq % 8;
            const rank = cursorSq >> 3;

            dColNow = flipped ? 7 - file : file;
            dRowNow = flipped ? rank : 7 - rank;
        }

        dColNow = Math.min(7, Math.max(0, dColNow + dCol));
        dRowNow = Math.min(7, Math.max(0, dRowNow + dRow));

        const file = flipped ? 7 - dColNow : dColNow;
        const rank = flipped ? dRowNow : 7 - dRowNow;

        cursorSq = rank * 8 + file;
        render();
    }

    /**
     * Arrow keys move the cursor; Enter/Space act like a click on it.
     *
     * @param {KeyboardEvent} event - keydown on the canvas
     * @returns {void}
     */
    function onCanvasKeydown(event) {
        if (phase !== 'user') {
            return;
        }

        const steps = {
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
        };
        const step = steps[event.key];

        if (step !== undefined) {
            event.preventDefault();
            moveCursor(step[0], step[1]);

            return;
        }

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();

            if (cursorSq >= 0) {
                intent(cursorSq);
            }

            return;
        }

        if (event.key === 'Escape') {
            if (reviewPly !== null) {
                setReview(null);
            } else {
                clearSelection();
            }
        }
    }

    /**
     * Pointer down: select own pieces and arm a drag candidate, or remember
     * the square for click-to-move when nothing own was pressed.
     *
     * @param {PointerEvent} event - pointerdown on the canvas
     * @returns {void}
     */
    function onPointerDown(event) {
        if (phase !== 'user') {
            return;
        }

        const sq = squareOfPointer(event);

        if (sq < 0) {
            return;
        }

        const piece = state.board[sq];
        const own = piece !== 0 && colorOf(piece) === userColor;

        if (!own && selected < 0) {
            return;
        }

        canvas.setPointerCapture(event.pointerId);

        if (own) {
            selected = sq;
            legalMoves = generateMoves(state).filter((move) => move.from === sq);
            cursorSq = sq;
            drag = { piece, from: sq, clientX: event.clientX, clientY: event.clientY, moved: false };
        } else {
            drag = { piece: 0, from: sq, clientX: event.clientX, clientY: event.clientY, moved: false };
        }

        render();
    }

    /**
     * Pointer move: arm the drag once the pointer passes the threshold, then
     * carry the held piece and its highlight with it.
     *
     * @param {PointerEvent} event - pointermove on the canvas
     * @returns {void}
     */
    function onPointerMove(event) {
        if (drag === null) {
            return;
        }

        const dx = event.clientX - drag.clientX;
        const dy = event.clientY - drag.clientY;

        if (!drag.moved && dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
            return;
        }

        drag.moved = true;
        drag.clientX = event.clientX;
        drag.clientY = event.clientY;
        render();
    }

    /**
     * Pointer up: drop a dragged piece on its target square (promotion modal
     * when the square promotes), or fall back to click-to-move.
     *
     * @param {PointerEvent} event - pointerup on the canvas
     * @returns {void}
     */
    function onPointerUp(event) {
        canvas.releasePointerCapture(event.pointerId);

        const down = drag;

        drag = null;

        if (phase !== 'user') {
            render();

            return;
        }

        const sq = squareOfPointer(event);

        if (down === null) {
            intent(sq);

            return;
        }

        if (down.moved) {
            const targets = legalMoves.filter(
                (move) => move.from === down.from && (move.to === sq || castleRookSquare(move) === sq),
            );

            if (targets.length === 1) {
                clearSelection();
                commitMove(targets[0]);
            } else if (targets.length > 1) {
                clearSelection();
                openPromotion(targets);
            } else {
                render();
            }

            return;
        }

        intent(sq);
    }

    /**
     * Pointer cancel: snap the held piece back and repaint.
     *
     * @returns {void}
     */
    function onPointerCancel() {
        drag = null;
        render();
    }

    /**
     * Play the promotion move chosen by button index.
     *
     * @param {number} index - promotion button index
     * @returns {void}
     */
    function choosePromotion(index) {
        if (pendingPromo === null) {
            return;
        }

        const move = pendingPromo.find((candidate) => typeOf(candidate.promo) === PROMO_TYPES[index]);

        pendingPromo = null;
        modal.hidden = true;
        canvas.focus();

        if (move !== undefined) {
            commitMove(move);
        }
    }

    /**
     * Hide the promotion modal without playing a move.
     *
     * @returns {void}
     */
    function closePromotion() {
        pendingPromo = null;
        modal.hidden = true;
        canvas.focus();
        render();
    }

    /**
     * Trap Tab inside the modal; Escape cancels it.
     *
     * @param {KeyboardEvent} event - keydown inside the modal
     * @returns {void}
     */
    function onModalKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closePromotion();

            return;
        }

        if (event.key !== 'Tab') {
            return;
        }

        const current = promoButtons.findIndex(({ button }) => button === document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        const next = (current + step + promoButtons.length) % promoButtons.length;

        event.preventDefault();
        promoButtons[next].button.focus();
    }

    /**
     * Show the promotion modal for ambiguous pawn moves.
     *
     * @param {Array<import('../engine/board.js').Move>} targets - legal promotion moves
     * @returns {void}
     */
    function openPromotion(targets) {
        pendingPromo = targets;

        for (const [i, PROMO_TYPE] of PROMO_TYPES.entries()) {
            const { button, icon } = promoButtons[i];
            const ctx = icon.getContext('2d');

            ctx.clearRect(0, 0, 64, 64);
            drawPiece(ctx, userColor, PROMO_TYPE, 64);
            button.setAttribute('aria-label', `Promote to ${PROMO_NAMES[i]}`);
        }

        modal.hidden = false;
        promoButtons[0].button.focus();
    }

    /**
     * Create the four promotion buttons once.
     *
     * @returns {void}
     */
    function buildPromoButtons() {
        for (let i = 0; i < PROMO_TYPES.length; i += 1) {
            const button = document.createElement('button');
            const icon = document.createElement('canvas');

            icon.width = 64;
            icon.height = 64;
            icon.setAttribute('aria-hidden', 'true');
            button.append(icon);
            button.addEventListener('click', () => choosePromotion(i));
            promoOptions.append(button);
            promoButtons.push({ button, icon });
        }

        modal.addEventListener('keydown', onModalKeydown);
    }

    /**
     * Reset the resign button to its unarmed label.
     *
     * @returns {void}
     */
    function disarmResign() {
        clearTimeout(resignTimer);
        resignArmed = false;
        resignBtn.textContent = 'Resign';
    }

    /**
     * End the game by resignation for the given color.
     *
     * @param {number} faller - color that resigned
     * @returns {void}
     */
    function finishResign(faller) {
        disarmResign();
        gen += 1;
        phase = 'over';
        result = faller === WHITE ? 'black' : 'white';
        const yours = faller === userColor;

        setStatus(yours
            ? `You resigned. ${result === 'white' ? 'White' : 'Black'} wins.`
            : `Agent resigned. ${result === 'white' ? 'White' : 'Black'} wins.`);
        announce('Game over by resignation.');
        updatePanels();
        render();

        if (botMode === 'agent') {
            bridge.send(makeGameover({ result: resultToken(), reason: 'resignation' }));
        }
    }

    /**
     * Two-step resign: first press arms the button, second confirms.
     *
     * @returns {void}
     */
    function onResignClick() {
        if (phase === 'over' || phase === 'setup') {
            return;
        }

        if (!resignArmed) {
            resignArmed = true;
            resignBtn.textContent = 'Resign?';
            resignTimer = setTimeout(disarmResign, 3_000);

            return;
        }

        finishResign(userColor);
    }

    /**
     * Reset everything and start a new game.
     *
     * @param {object} opts - game setup
     * @param {string} opts.side - 'white', 'black' or 'random'
     * @param {string} opts.tcKey - time-control key
     * @returns {void}
     */
    function startGame({ side, tcKey: key }) {
        if (botMode === 'agent') {
            key = 'unlimited';
        }

        gen += 1;
        stopReviewPlayback();
        disarmResign();
        pendingPromo = null;
        modal.hidden = true;
        let chosen = side;

        if (chosen === 'random') {
            chosen = Math.random() < 0.5 ? 'white' : 'black';
        }

        userColor = chosen === 'black' ? BLACK : WHITE;
        flipped = userColor === BLACK;
        state = initialState();
        history = [];
        hashCounts = new Map([[startFen, 1]]);
        result = null;
        reviewPly = null;
        lowtimeFired.clear();
        sharedPayload = null;
        selected = -1;
        legalMoves = [];
        cursorSq = -1;
        setClock(key);

        if (userColor === WHITE) {
            phase = 'user';
            setStatus('Your move.');
            announce('New game. Your move.');
        } else {
            phase = 'botThinking';
            setStatus('Bot is thinking...');
            announce('New game. Bot is thinking.');
            requestBotMove();
        }

        updatePanels();
        render();

        if (botMode === 'agent') {
            bridge.send(makeHello({ botColor: userColor === WHITE ? 'b' : 'w', url: location.href }));
            pushAgentState();
        }
    }

    /**
     * Test hook: play a human move programmatically.
     *
     * @param {string} uci - move like 'e2e4'
     * @returns {boolean} true when the move was applied
     */
    function playUci(uci) {
        if (phase !== 'user') {
            return false;
        }

        const move = moveByUci(state, uci);

        if (move === null) {
            return false;
        }

        commitMove(move);

        return true;
    }

    /**
     * Test hook: replay a UCI list from the start position without bot moves.
     *
     * @param {string[]} uciList - UCI moves to apply in order
     * @returns {boolean} false when a move was illegal
     */
    function loadGame(uciList) {
        const replay = initialState();
        const moves = [];

        for (const uci of uciList) {
            const move = moveByUci(replay, uci);

            if (move === null) {
                return false;
            }

            moves.push(move);
            makeMove(replay, move);
        }

        startGame({ side: 'white', tcKey: 'unlimited' });

        for (const move of moves) {
            applyMove(move);
        }

        render();

        return true;
    }

    /**
     * Test hook: current controller summary.
     *
     * @returns {object} snapshot for headless verification
     */
    function snapshot() {
        return {
            fen: fenOf(state),
            turn: state.turn,
            phase,
            result,
            reviewPly,
            historyLength: history.length,
            uciList: history.map((entry) => entry.uci),
            selectedSq: selected,
            lastMove: history.length === 0
                ? null
                : { from: history[history.length - 1].from, to: history[history.length - 1].to },
        };
    }

    /**
     * Share payload for the current game.
     *
     * @returns {object} payload {v, tc, result, white, black, moves}
     */
    function sharePayload() {
        if (sharedPayload !== null) {
            return sharedPayload;
        }

        let resultTok = '*';

        switch (result) {
            case 'white': {
                resultTok = '1-0';

                break;
            }
            case 'black': {
                resultTok = '0-1';

                break;
            }
            case 'draw': {
                resultTok = '0.5-0.5';

                break;
            }
        // No default
        }

        return {
            v: 1,
            tc: tcKey,
            result: resultTok,
            white: userColor === WHITE ? 'You' : 'Chess Bot (~1000)',
            black: userColor === WHITE ? 'Chess Bot (~1000)' : 'You',
            moves: history.map((entry) => entry.uci),
        };
    }

    /**
     * Metadata block for the PGN export of the current game.
     *
     * @returns {object} game metadata for toPgn
     */
    function pgnGame() {
        const { white, black, result: gameResult, tc } = sharePayload();

        return {
            dateIso: sharedPayload === null ? new Date().toISOString().slice(0, 10).replaceAll('-', '.') : '????.??.??',
            whiteName: white,
            blackName: black,
            result: gameResult,
            sanList: history.map((entry) => entry.san),
            tcLabel: tc,
        };
    }

    /**
     * Copy text with a textarea fallback and a status line on failure.
     *
     * @param {string} text - text to copy
     * @param {HTMLElement} button - button that shows 'Copied!' feedback
     * @param {string} failText - status line text when copying fails
     * @returns {void}
     */
    function copyText(text, button, failText) {
        /**
         * Show transient 'Copied!' feedback on the source button.
         *
         * @returns {void}
         */
        const done = () => {
            button.textContent = 'Copied!';
            setTimeout(() => {
                button.textContent = button.dataset.label;
            }, 1_500);
        };

        /**
         * Fallback: hidden textarea plus execCommand('copy').
         *
         * @returns {void}
         */
        const fallback = () => {
            const area = document.createElement('textarea');

            area.value = text;
            area.readOnly = true;
            area.className = 'visually-hidden';
            document.body.append(area);
            area.select();

            if (document.execCommand('copy')) {
                done();
            } else {
                setStatus(failText);
            }

            area.remove();
        };

        if (navigator.clipboard?.writeText !== undefined) {
            navigator.clipboard.writeText(text).then(done, fallback);
        } else {
            fallback();
        }
    }

    /**
     * Download the current game as a PGN file.
     *
     * @returns {void}
     */
    function downloadPgn() {
        const url = URL.createObjectURL(new Blob([toPgn(pgnGame())], { type: 'text/plain' }));
        const anchor = document.createElement('a');

        anchor.href = url;
        anchor.download = 'chess-bot.pgn';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1_000);
    }

    /**
     * Boot hook: load a decoded share payload as a review-only game.
     *
     * @param {object} payload - decoded share payload
     * @returns {boolean} false when the move list was illegal
     */
    function loadShared(payload) {
        if (!loadGame(payload.moves)) {
            console.warn('Ignoring shared game with illegal moves.');
            setStatus('This shared game contains an illegal move and could not be opened.');

            return false;
        }

        sharedPayload = payload;
        phase = 'shared';
        setStatus('Viewing a shared game.');
        setReview(0);

        return true;
    }

    /**
     * Document-level Escape: leave review mode even when the canvas lacks focus.
     *
     * @param {KeyboardEvent} event - keydown anywhere in the document
     * @returns {void}
     */
    function onDocumentKeydown(event) {
        if (event.key === 'Escape' && reviewPly !== null && modal.hidden) {
            setReview(null);
        }
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('keydown', onCanvasKeydown);
    document.addEventListener('keydown', onDocumentKeydown);
    worker.addEventListener('message', onWorkerMessage);
    resignBtn.addEventListener('click', onResignClick);
    newGameBtn.addEventListener('click', () => startGame({ side: sideSelect.value, tcKey: tcSelect.value }));
    reviewLiveBtn.addEventListener('click', () => {
        if (sharedPayload !== null) {
            location.href = location.pathname;
        } else {
            setReview(null);
        }
    });
    navFirstBtn.addEventListener('click', () => setReview(navPly(reviewPly === null ? history.length : reviewPly, history.length, 'first')));
    navPrevBtn.addEventListener('click', () => setReview(navPly(reviewPly === null ? history.length : reviewPly, history.length, 'prev')));
    navPlayBtn.addEventListener('click', toggleReviewPlayback);
    navNextBtn.addEventListener('click', () => setReview(navPly(reviewPly === null ? history.length : reviewPly, history.length, 'next')));
    navLastBtn.addEventListener('click', () => setReview(navPly(reviewPly === null ? history.length : reviewPly, history.length, 'last')));
    copyLinkBtn.dataset.label = copyLinkBtn.textContent;
    copyPgnBtn.dataset.label = copyPgnBtn.textContent;
    copyAgentPromptBtn.dataset.label = copyAgentPromptBtn.textContent;
    copyLinkBtn.addEventListener('click', () => copyText(`${location.origin}${location.pathname}${encodeShare(sharePayload())}`, copyLinkBtn, 'Copy failed — see the status line.'));
    copyPgnBtn.addEventListener('click', () => copyText(toPgn(pgnGame()), copyPgnBtn, 'Copy failed.'));
    copyAgentPromptBtn.addEventListener('click', () => {
        const prompt = `Read the Chess Bot agent guide at ${agentGuideLink.href} and play a game of chess against me. Start the local relay if needed and choose your own moves. Tell me when to start the game.`;

        copyText(prompt, copyAgentPromptBtn, 'Could not copy the prompt. Share the Agent guide link with your agent.');
    });
    downloadPgnBtn.addEventListener('click', downloadPgn);
    botSelect.addEventListener('change', () => {
        botMode = botSelect.value;

        if (botMode === 'agent') {
            gen += 1;
            tcSelect.value = 'unlimited';
            setClock('unlimited');
            tcSelect.disabled = true;
            agentStatus.hidden = false;
            bridge.connect();
        } else {
            tcSelect.disabled = false;
            agentStatus.hidden = true;
            bridge.close();
        }
    });

    buildPromoButtons();
    globalThis.__chessbot = Object.freeze({ playUci, snapshot, loadGame, loadShared });
    requestAnimationFrame(clockLoop);
    /* No game until asked: the board waits in a setup phase with frozen
       clocks until the New game button is pressed. */
    phase = 'setup';
    setStatus('Pick a side and time control, then press New game.');
    announce('Chess bot ready. Press New game to start a game.');
    updatePanels();
    render();

    return { startGame, render, playUci, snapshot, loadShared };
}

export {
    createApp,
};
