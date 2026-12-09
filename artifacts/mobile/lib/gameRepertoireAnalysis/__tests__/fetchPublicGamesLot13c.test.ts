/**
 * Lot 13C — distinct public-fetch error reasons + Chess.com/Lichess parsing.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampPublicGameMax,
  fetchChessComPublicGamesPgn,
  fetchLichessPublicGamesPgn,
  looksLikePgn,
  parseFetchedGames,
  sanitizePublicUsername,
  splitPgnGames,
} from '../fetchPublicGames.ts';

const SAMPLE_PGN =
  '[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 *';

describe('Lot 13C public game fetch', () => {
  it('sanitizes usernames and clamps max to 10/20/50', () => {
    assert.equal(sanitizePublicUsername('  MagNuS '), 'MagNuS');
    assert.equal(sanitizePublicUsername('bad name'), null);
    assert.equal(clampPublicGameMax(20), 20);
    assert.equal(clampPublicGameMax(15), 20);
    assert.equal(clampPublicGameMax(50), 50);
  });

  it('looksLikePgn rejects HTML/JSON and accepts tagged PGN', () => {
    assert.equal(looksLikePgn(''), false);
    assert.equal(looksLikePgn('<!DOCTYPE html><html></html>'), false);
    assert.equal(looksLikePgn('{"error":"no"}'), false);
    assert.equal(looksLikePgn(SAMPLE_PGN), true);
  });

  it('empty Lichess 200 retries Accept then yields no-games (not not-found)', async () => {
    let calls = 0;
    const accepts: string[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      accepts.push(String((init?.headers as Record<string, string>)?.Accept ?? ''));
      return new Response('', { status: 200 });
    }) as typeof fetch;
    const r = await fetchLichessPublicGamesPgn('RealUser', { fetchImpl });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'no-games');
    assert.equal(calls, 2);
    assert.ok(accepts[0]!.includes('application/x-chess-pgn'));
    assert.ok(accepts[1]!.includes('text/plain'));
  });

  it('empty Lichess 200 then PGN on Accept retry recovers games', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return new Response('', { status: 200 });
      return new Response(SAMPLE_PGN, { status: 200 });
    }) as typeof fetch;
    const r = await fetchLichessPublicGamesPgn('RealUser', { fetchImpl });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.gameCount, 1);
      assert.equal(r.games.length, 1);
    }
  });

  it('Lichess non-PGN body then failed retry is parse (not no-games)', async () => {
    const fetchImpl = (async () =>
      new Response('<html>challenge</html>', { status: 200 })) as typeof fetch;
    const r = await fetchLichessPublicGamesPgn('RealUser', { fetchImpl });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'parse');
  });

  it('maps Lichess 404 to not-found and 429 to rate-limit', async () => {
    const notFound = await fetchLichessPublicGamesPgn('missing', {
      fetchImpl: (async () => new Response('', { status: 404 })) as typeof fetch,
    });
    assert.equal(notFound.ok, false);
    if (!notFound.ok) assert.equal(notFound.reason, 'not-found');

    const limited = await fetchLichessPublicGamesPgn('busy', {
      fetchImpl: (async () => new Response('', { status: 429 })) as typeof fetch,
    });
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal(limited.reason, 'rate-limit');
  });

  it('parses Lichess PGN body into games', async () => {
    const pgn =
      '[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 *\n\n[White "C"]\n[Black "D"]\n\n1. d4 d5 *';
    const r = await fetchLichessPublicGamesPgn('user', {
      max: 10,
      fetchImpl: (async () =>
        new Response(pgn, { status: 200 })) as typeof fetch,
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.gameCount, 2);
      assert.equal(r.games.length, 2);
    }
  });

  it('Chess.com walks newest archives across months in chronological order', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/player/multi') && !url.includes('/games')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/archives')) {
        return Response.json({
          archives: [
            'https://api.chess.com/pub/player/multi/games/2023/12',
            'https://api.chess.com/pub/player/multi/games/2024/01',
            'https://api.chess.com/pub/player/multi/games/2024/02',
          ],
        });
      }
      if (url.endsWith('/2024/02')) {
        return Response.json({
          games: [
            {
              pgn: '[White "multi"]\n[Black "a"]\n[Result "1-0"]\n\n1. e4 e5 *',
              end_time: 100,
            },
            {
              pgn: '[White "multi"]\n[Black "b"]\n[Result "0-1"]\n\n1. d4 d5 *',
              end_time: 200,
            },
          ],
        });
      }
      if (url.endsWith('/2024/01')) {
        return Response.json({
          games: [
            {
              pgn: '[White "multi"]\n[Black "c"]\n[Result "1/2-1/2"]\n\n1. c4 e5 *',
              end_time: 50,
            },
          ],
        });
      }
      return Response.json({ games: [] });
    }) as typeof fetch;
    const r = await fetchChessComPublicGamesPgn('multi', {
      max: 10,
      fetchImpl,
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.gameCount, 3);
      // Newest first by end_time: b (200), a (100), c (50).
      assert.match(r.games[0]!.pgnText, /\[Black "b"\]/);
      assert.equal(r.games[0]!.result, '0-1');
      assert.match(r.games[1]!.pgnText, /\[Black "a"\]/);
      assert.match(r.games[2]!.pgnText, /\[Black "c"\]/);
      assert.equal(r.partial, undefined);
    }
  });

  it('Chess.com month 500 with recovered games is partial, not no-games', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/player/part') && !url.includes('/games')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/archives')) {
        return Response.json({
          archives: [
            'https://api.chess.com/pub/player/part/games/2024/01',
            'https://api.chess.com/pub/player/part/games/2024/02',
          ],
        });
      }
      if (url.endsWith('/2024/02')) {
        return new Response('boom', { status: 502 });
      }
      if (url.endsWith('/2024/01')) {
        return Response.json({
          games: [
            {
              pgn: SAMPLE_PGN,
              end_time: 90,
            },
          ],
        });
      }
      return Response.json({ games: [] });
    }) as typeof fetch;
    const r = await fetchChessComPublicGamesPgn('part', { max: 10, fetchImpl });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.gameCount, 1);
      assert.equal(r.partial, true);
    }
  });

  it('Chess.com all month archives 5xx is server (not no-games)', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/player/down') && !url.includes('/games')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/archives')) {
        return Response.json({
          archives: [
            'https://api.chess.com/pub/player/down/games/2024/01',
            'https://api.chess.com/pub/player/down/games/2024/02',
          ],
        });
      }
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const r = await fetchChessComPublicGamesPgn('down', { max: 10, fetchImpl });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'server');
  });

  it('Chess.com rejects non-PGN month payloads', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/player/html') && !url.includes('/games')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/archives')) {
        return Response.json({
          archives: ['https://api.chess.com/pub/player/html/games/2024/02'],
        });
      }
      return Response.json({
        games: [{ pgn: '<html>nope</html>', end_time: 1 }],
      });
    }) as typeof fetch;
    const r = await fetchChessComPublicGamesPgn('html', { max: 10, fetchImpl });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'no-games');
  });

  it('Chess.com missing player is not-found', async () => {
    const r = await fetchChessComPublicGamesPgn('ghost', {
      fetchImpl: (async () =>
        new Response('Not Found', { status: 404 })) as typeof fetch,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'not-found');
  });

  it('split/parse helpers preserve multi-game PGN', () => {
    const text =
      '[Event "1"]\n\n1. e4 *\n\n[Event "2"]\n\n1. d4 *';
    assert.equal(splitPgnGames(text).length, 2);
    assert.equal(parseFetchedGames('lichess', text).length, 2);
  });
});
