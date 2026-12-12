/* npm run fetch-games — download the user's recent monthly PGN archives
   from the public chess.com API into data/games/recent.pgn (gitignored).
   Env: MONTHS (default 12), PLAYER (default notmike101). */
import { mkdir, writeFile } from 'node:fs/promises';

const MONTHS = Number(process.env.MONTHS ?? 12);
const PLAYER = process.env.PLAYER ?? 'notmike101';
const HEADERS = { 'User-Agent': 'chess-bot-calibration/1.0 (local study)' };

/**
 * GET a chess.com API URL, exiting on any non-2xx response.
 *
 * @param {string} url - absolute API URL
 * @returns {Promise<object>} parsed JSON body
 */
async function getJson(url) {
    const res = await fetch(url, { headers: HEADERS });

    if (!res.ok) {
        console.error(`fetch failed: ${url} -> ${res.status}`);
        process.exit(1);
    }

    return res.json();
}

/**
 * Download the last MONTHS monthly archives and concatenate their PGNs.
 *
 * @returns {Promise<void>}
 */
async function main() {
    const index = await getJson(`https://api.chess.com/pub/player/${PLAYER}/games/archives`);
    const urls = index.archives.slice(-MONTHS);
    const chunks = [];
    let count = 0;

    for (const url of urls) {
        const body = await getJson(url);

        for (const game of body.games ?? []) {
            chunks.push(`${game.pgn}\n`);
            count += 1;
        }

        await new Promise((resolve) => {
            setTimeout(resolve, 250);
        });
    }

    await mkdir('data/games', { recursive: true });
    await writeFile('data/games/recent.pgn', chunks.join('\n'), 'utf8');
    console.log(`fetched ${count} games from ${urls.length} months`);
}

main().catch((err) => {
    console.error(`fetch-games failed: ${err}`);
    process.exit(1);
});
