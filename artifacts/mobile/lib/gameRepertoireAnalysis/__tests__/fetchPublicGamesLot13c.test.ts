/**
 * Lot 13C — distinct public-fetch error reasons + Chess.com/Lichess parsing.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampPublicGameMax,
  fetchChessComPublicGamesPgn,
  fetchLichessPublicGamesPgn,
  parseFetchedGames,
  sanitizePublicUsername,
  splitPgnGames,
} from '../fetchPublicGames.ts';

describe('Lot 13C public game fetch', () => {
  it('sanitizes usernames and clamps max to 10/20/50', () => {
    assert.equal(sanitizePublicUsername('  MagNuS '), 'MagNuS');
    assert.equal(sanitizePublicUsername('bad name'), null);
    assert.equal(clampPublicGameMax(20), 20);
    assert.equal(clampPublicGameMax(15), 20);
    assert.equal(clampPublicGameMax(50), 50);
  });

  it('does not map empty Lichess 200 to not-found', async () => {
    const fetchImpl = (async () =>
      new Response('', { status: 200 })) as typeof fetch;
    const r = await fetchLichessPublicGamesPgn('RealUser', { fetchImpl });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'no-games');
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

  it('Chess.com walks newest archives across months', async () => {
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
      // Newest archive first: Feb last game (b) then Feb first (a) then Jan (c).
      assert.match(r.games[0]!.pgnText, /\[Black "b"\]/);
      assert.equal(r.games[0]!.result, '0-1');
      assert.match(r.games[2]!.pgnText, /\[Black "c"\]/);
    }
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
