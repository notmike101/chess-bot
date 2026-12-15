import assert from 'node:assert/strict';
import { test } from 'vitest';
import { decodeShare, encodeShare, toPgn } from '../src/pgn.js';

const GAME = {
    dateIso: '2026.12.12',
    whiteName: 'You',
    blackName: 'Chess Bot (~1000)',
    result: '1-0',
    sanList: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
    tcLabel: '5+0',
};

test('PGN has standard tags and movetext', () => {
    const pgn = toPgn(GAME);

    assert.ok(pgn.startsWith('[Event "Casual game"]'));
    assert.ok(pgn.includes('[White "You"]'));
    assert.ok(pgn.includes('[Black "Chess Bot (~1000)"]'));
    assert.ok(pgn.includes('[Result "1-0"]'));
    assert.ok(pgn.includes('[TimeControl "5+0"]'));
    assert.ok(pgn.includes('1. e4 e5 2. Nf3 Nc6 3. Bb5 1-0'));
});

test('share link round-trips', () => {
    const payload = { v: 1, tc: '5+0', result: '1-0', white: 'You', black: 'Bot', moves: ['e2e4', 'e7e5'] };
    const hash = encodeShare(payload);

    assert.ok(hash.startsWith('#g='));
    assert.deepEqual(decodeShare(hash), payload);
});

test('PGN escapes shared player names and converts the legacy draw token', () => {
    const pgn = toPgn({ ...GAME, whiteName: 'Ada "Ace"\r\nLee', blackName: 'B\\C', result: '0.5-0.5' });

    assert.ok(pgn.includes(String.raw`[White "Ada \"Ace\" Lee"]`));
    assert.ok(pgn.includes(String.raw`[Black "B\\C"]`));
    assert.ok(pgn.includes('[Result "1/2-1/2"]'));
    assert.ok(pgn.endsWith('Bb5 1/2-1/2\n'));
});

test('malformed share hashes decode to null', () => {
    assert.equal(decodeShare('#g=!!!not-base64%%%'), null);
    assert.equal(decodeShare('#g='), null);
    assert.equal(decodeShare(''), null);
    assert.equal(decodeShare('#other=1'), null);
    assert.equal(decodeShare(`#g=${btoa(JSON.stringify({ v: 2, moves: 'nope' }))}`), null);
});
