#!/usr/bin/env node
/* Dumb relay between the game page and an external agent: SSE down, POST up,
   one page slot and one agent slot per instance, loopback bind only. */
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import process from 'node:process';

const PORT = Number(process.env.AGENT_RELAY_PORT ?? process.argv[2] ?? 8_787);
const MAX_BODY = 4_096;

let pageRes = null;
let agentRes = null;

/**
 * Reply with a plain-text status.
 *
 * @param {import('node:http').ServerResponse} res - response to finish
 * @param {number} code - status code
 * @param {string} text - body
 * @returns {void}
 */
function respond(res, code, text) {
    res.writeHead(code, { 'Content-Type': 'text/plain' });
    res.end(text);
}

/**
 * Attach an SSE stream to a role slot.
 *
 * @param {'page'|'agent'} role - slot to claim
 * @param {import('node:http').ServerResponse} res - response to stream
 * @returns {void}
 */
function stream(role, res) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
    });
    res.flushHeaders();

    if (role === 'page') {
        pageRes = res;
    } else {
        agentRes = res;
    }

    res.on('close', () => {
        if (role === 'page') {
            pageRes = null;
        } else {
            agentRes = null;
        }
    });
}

const server = createServer((req, res) => {
    /* The game page is always cross-origin to this loopback relay (different
       host and port in dev, an https origin once deployed), so every response
       carries CORS headers; Chrome additionally requires the private-network
       header for https -> loopback requests. */
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Max-Age', '86400');
        res.writeHead(204);
        res.end();

        return;
    }

    let pathname;

    try {
        pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    } catch {
        return respond(res, 404, 'unknown route');
    }

    const route = `${req.method} ${pathname}`;

    if (route === 'GET /page/events') {
        if (pageRes) {
            return respond(res, 409, 'page slot taken');
        }

        return stream('page', res);
    }

    if (route === 'GET /agent/events') {
        if (agentRes) {
            return respond(res, 409, 'agent slot taken');
        }

        return stream('agent', res);
    }

    if (route === 'POST /page/send' || route === 'POST /agent/send') {
        const target = route === 'POST /page/send' ? agentRes : pageRes;
        const chunks = [];
        let size = 0;
        let oversized = false;

        req.on('data', (chunk) => {
            if (oversized) {
                return;
            }

            size += chunk.length;

            if (size > MAX_BODY) {
                oversized = true;
                respond(res, 413, 'body too large');
                res.once('finish', () => req.destroy());

                return;
            }

            chunks.push(chunk);
        });
        req.on('end', () => {
            if (oversized) {
                return;
            }

            const body = Buffer.concat(chunks).toString('utf8');

            if (target) {
                target.write(`data: ${body}\n\n`);
            }

            respond(res, 204, '');
        });

        return;
    }

    respond(res, 404, 'unknown route');
});

server.listen(PORT, '127.0.0.1', () => {
    console.info(`agent relay listening on http://127.0.0.1:${PORT}`);
});
