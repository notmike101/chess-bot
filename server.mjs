import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT ?? 8_123);
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
};

/**
 * Serve static files from the project root, refusing path traversal.
 *
 * @returns {void}
 */
function main() {
    const server = createServer(async (req, res) => {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const rel = normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^([/\\])+/, '');
        const filePath = join(ROOT, rel);

        if (!filePath.startsWith(ROOT)) {
            res.writeHead(403).end('Forbidden');

            return;
        }

        try {
            const info = await stat(filePath);

            if (!info.isFile()) {
                res.writeHead(404).end('Not found');

                return;
            }

            res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
            createReadStream(filePath).pipe(res);
        } catch {
            res.writeHead(404).end('Not found');
        }
    });

    server.listen(PORT, () => {
        console.log(`chess-bot serving on http://localhost:${PORT}/`);
    });
}

main();
