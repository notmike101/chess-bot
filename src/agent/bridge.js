/* Page-side client for the agent relay: SSE down, POST up, reconnecting. */

/**
 * Connect to the local relay and keep the subscription alive.
 *
 * @param {object} opts - bridge options
 * @param {string} opts.baseUrl - relay origin, e.g. http://127.0.0.1:8787
 * @param {(msg: object) => void} opts.onMessage - parsed agent message callback
 * @param {(state: string) => void} opts.onStatus - 'connected' | 'disconnected' callback
 * @param {() => void} opts.onConnect - fired on every successful open
 * @returns {{connect: () => void, close: () => void, send: (msg: object) => Promise<void>}} bridge handle
 */
function createAgentBridge({ baseUrl = 'http://127.0.0.1:8787', onMessage, onStatus, onConnect }) {
    let source = null;
    let active = false;
    let retryTimer = 0;

    /**
     * Open the event stream, retrying every 2 s while the bridge is active.
     *
     * @returns {void}
     */
    function connect() {
        active = true;
        source = new EventSource(`${baseUrl}/page/events`);

        source.addEventListener('open', () => {
            onStatus('connected');
            onConnect();
        });

        source.addEventListener('message', (event) => onMessage(event.data));

        source.addEventListener('error', () => {
            source.close();
            source = null;
            onStatus('disconnected');

            if (active) {
                retryTimer = setTimeout(connect, 2_000);
            }
        });
    }

    /**
     * Stop reconnecting and drop the stream.
     *
     * @returns {void}
     */
    function close() {
        clearTimeout(retryTimer);
        active = false;
        source?.close();
        source = null;
    }

    /**
     * Post one message to the relay.
     *
     * @param {object} msg - protocol message
     * @returns {Promise<void>} resolves when the relay answers or the call fails
     */
    async function send(msg) {
        try {
            await fetch(`${baseUrl}/page/send`, { method: 'POST', body: JSON.stringify(msg) });
        } catch {
            onStatus('disconnected');
        }
    }

    return { connect, close, send };
}

export { createAgentBridge };
