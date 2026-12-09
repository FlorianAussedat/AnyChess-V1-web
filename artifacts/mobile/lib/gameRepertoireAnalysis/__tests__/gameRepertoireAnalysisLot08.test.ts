/**
 * Lot 08 — game vs repertoire correspondence.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAlternateMoveIndex,
  type AlternatePathMeta,
} from '../../repertoire/alternateContinuations.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import {
  analyzeGameAgainstRepertoire,
  conformityRate,
  resolvePlayerSide,
  GAME_REPERTOIRE_ANALYSIS_ISOLATION,
  invalidateAllGameRepertoireReports,
  setCachedGameRepertoireReport,
  getCachedGameRepertoireReport,
  repertoireFingerprint,
  fetchChessComPublicGamesPgn,
  PLATFORM_API_FEASIBILITY,
} from '../index.ts';
import { buildGameRepertoireIndex } from '../buildRepertoireIndex.ts';

function meta(
  partial: Partial<AlternatePathMeta> & {
    pathId: string;
    fileId: string;
    sans: string[];
  },
): AlternatePathMeta {
  return {
    folderId: partial.folderId ?? 'd',
    displayName: partial.displayName ?? partial.pathId,
    lineName: partial.lineName ?? partial.pathId,
    startFen: partial.startFen,
    trainingSide: partial.trainingSide ?? 'black',
    reviewEligible: partial.reviewEligible ?? false,
    ...partial,
  };
}

function gameFromPgn(pgn: string, id = 'g1') {
  const result = importPgnGames(pgn, { fileName: 't.pgn' });
  assert.ok(result.imported[0], 'pgn must import');
  return { ...result.imported[0]!, id };
}

describe('Lot 08 resolvePlayerSide', () => {
  it('uses explicit side', () => {
    const game = gameFromPgn('[White "A"]\n[Black "B"]\n\n1. e4 e5 *');
    const r = resolvePlayerSide({ game, explicitSide: 'black', usernames: ['A'] });
    assert.equal(r.side, 'black');
    assert.equal(r.source, 'explicit');
  });

  it('matches username on one side only', () => {
    const game = gameFromPgn('[White "Magnus"]\n[Black "Florian"]\n\n1. e4 e5 *');
    const r = resolvePlayerSide({ game, usernames: ['florian'] });
    assert.equal(r.side, 'black');
    assert.equal(r.source, 'username');
  });

  it('prompts when ambiguous', () => {
    const game = gameFromPgn('[White "Ada"]\n[Black "Ada"]\n\n1. e4 e5 *');
    const r = resolvePlayerSide({ game, usernames: ['Ada'] });
    assert.equal(r.side, null);
    assert.equal(r.source, 'prompt-needed');
  });
});

describe('Lot 08 classification', () => {
  const blackRep = buildAlternateMoveIndex([
    meta({
      fileId: 'f1',
      pathId: 'maroczy',
      sans: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'g6', 'c4'],
      displayName: 'Maróczy',
      trainingSide: 'black',
      reviewEligible: false,
    }),
    meta({
      fileId: 'f1',
      pathId: 'alt',
      sans: ['e4', 'c5', 'Nf3', 'd6'],
      displayName: 'Other',
      trainingSide: 'black',
      reviewEligible: true,
    }),
  ]);

  it('marks conforming personal moves and personal exit', () => {
    // Black plays Sicilian then leaves with a6 early
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n[Result "0-1"]\n\n1. e4 c5 2. Nf3 Nc6 3. d4 a6 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: blackRep,
    });
    assert.equal(report.exitCause, 'personal');
    assert.ok(report.firstExitPly != null);
    assert.ok(report.conformingPersonalMoves >= 1);
    assert.ok(report.conformingPersonalDenominator >= report.conformingPersonalMoves);
    const exit = report.annotations.find((a) => a.kind === 'personal-exit');
    assert.ok(exit);
    assert.ok((exit!.knownSans?.length ?? 0) > 0);
    assert.equal(GAME_REPERTOIRE_ANALYSIS_ISOLATION.writesSrs, false);
  });

  it('marks opponent exit without penalizing user rate', () => {
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 Nc6 3. a3 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: blackRep,
    });
    assert.equal(report.exitCause, 'opponent');
    const rate = conformityRate(report);
    // All user moves before opponent exit should be conforming.
    assert.equal(report.conformingPersonalMoves, report.conformingPersonalDenominator);
    assert.ok(rate.rate === 1 || rate.rate === null || (rate.rate ?? 0) >= 0.99);
  });

  it('recognizes alternate conforming branch', () => {
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 d6 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: blackRep,
    });
    const kinds = report.annotations.filter((a) => a.isUserMove).map((a) => a.kind);
    assert.ok(
      kinds.includes('conforming') || kinds.includes('alternate-conforming'),
      String(kinds),
    );
    assert.equal(report.exitCause, 'none');
  });

  it('includes deactivated lines', () => {
    // maroczy has reviewEligible false — still matches
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 Nc6 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: blackRep,
    });
    assert.ok(report.matchedLines.some((l) => l.pathId === 'maroczy'));
    assert.equal(
      report.matchedLines.find((l) => l.pathId === 'maroczy')!.reviewEligible,
      false,
    );
  });

  it('reports undetermined when no repertoire', () => {
    const empty = buildAlternateMoveIndex([]);
    const game = gameFromPgn('[White "A"]\n[Black "B"]\n\n1. e4 e5 *');
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'white',
      index: empty,
    });
    assert.equal(report.repertoireLineCount, 0);
    assert.ok(
      report.annotations.every(
        (a) =>
          a.kind === 'undetermined' ||
          a.kind === 'end-of-preparation' ||
          a.kind === 'out-of-book',
      ),
    );
  });

  it('handles white side games', () => {
    const whiteRep = buildAlternateMoveIndex([
      meta({
        fileId: 'f',
        pathId: 'italian',
        sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
        trainingSide: 'white',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(
      '[White "Me"]\n[Black "Opp"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'white',
      index: whiteRep,
    });
    assert.ok(report.conformingPersonalMoves >= 2);
    assert.equal(report.exitCause, 'none');
  });

  it('marks end-of-preparation when theory is exhausted', () => {
    const shortRep = buildAlternateMoveIndex([
      meta({
        fileId: 'f1',
        pathId: 'short',
        sans: ['e4', 'c5', 'Nf3'],
        displayName: 'Short',
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 Nc6 3. d4 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: shortRep,
    });
    assert.equal(report.exitCause, 'end-of-preparation');
    assert.ok(report.annotations.some((a) => a.kind === 'end-of-preparation'));
  });

  it('detects transposition-return after leaving book', () => {
    const rejoinFen =
      'rnbqkb1r/1p2ppp1/p2p1n2/7p/4P3/2N1BN2/PPP2PPP/R2QKB1R b KQkq - 1 7';
    const rep = buildAlternateMoveIndex([
      meta({
        fileId: 'f1',
        pathId: 'main',
        sans: [
          'e4',
          'c5',
          'Nf3',
          'd6',
          'd4',
          'cxd4',
          'Nxd4',
          'Nf6',
          'Nc3',
          'a6',
          'Be3',
          'e5',
        ],
        displayName: 'Main',
        trainingSide: 'black',
        reviewEligible: true,
      }),
      meta({
        fileId: 'f1',
        pathId: 'rejoin',
        startFen: rejoinFen,
        sans: ['e5', 'a4', 'Be6'],
        displayName: 'Rejoin',
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 h5 7. Nf3 e5 8. a4 Be6 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: rep,
    });
    assert.equal(report.transpositionReturns, 1);
    assert.ok(
      report.annotations.some((a) => a.kind === 'transposition-return'),
    );
    assert.ok(report.matchedLines.length >= 1);
  });

  it('accepts Chess.com-style headers without treating as repertoire import', () => {
    const pgn = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.01.15"]
[White "Opponent123"]
[Black "AnyChessUser"]
[Result "0-1"]
[ECO "B36"]
[TimeControl "900+10"]
[WhiteElo "1500"]
[BlackElo "1520"]

1. e4 c5 2. Nf3 Nc6 3. d4 a6 *`;
    const game = gameFromPgn(pgn);
    assert.equal(game.headers.site, 'Chess.com');
    assert.equal(game.headers.eco, 'B36');
    assert.ok(game.headers.timeControl || game.headers.result === '0-1');
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index: blackRep,
    });
    assert.equal(report.exitCause, 'personal');
    assert.ok(report.conformingPersonalMoves >= 1);
    // Metadata preserved on the library game — analysis never writes repertoire.
    assert.equal(GAME_REPERTOIRE_ANALYSIS_ISOLATION.autoAddsVariants, false);
  });
});

describe('Lot 08 import / platform / cache isolation', () => {
  it('imports multi-game PGN with fingerprints', () => {
    const pgn = `[Event "A"]\n[White "W1"]\n[Black "B1"]\n\n1. e4 e5 *\n\n[Event "B"]\n[White "W2"]\n[Black "B2"]\n\n1. d4 d5 *`;
    const result = importPgnGames(pgn);
    assert.equal(result.imported.length, 2);
    assert.notEqual(result.imported[0]!.fingerprint, result.imported[1]!.fingerprint);
  });

  it('skips duplicate fingerprints', () => {
    const pgn = `[White "W"]\n[Black "B"]\n\n1. e4 e5 *`;
    const first = importPgnGames(pgn);
    const second = importPgnGames(pgn, {
      existingFingerprints: new Set(first.imported.map((g) => g.fingerprint)),
    });
    assert.equal(second.imported.length, 0);
    assert.equal(second.skippedDuplicates, 1);
  });

  it('fetches Chess.com via monthly archives (mocked)', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/player/someone') && !url.includes('/games')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/games/archives')) {
        return Response.json({
          archives: [
            'https://api.chess.com/pub/player/someone/games/2024/01',
            'https://api.chess.com/pub/player/someone/games/2024/02',
          ],
        });
      }
      if (url.endsWith('/2024/02')) {
        return Response.json({
          games: [
            {
              pgn: '[White "someone"]\n[Black "opp"]\n[Result "1-0"]\n\n1. e4 e5 *',
              end_time: 1_708_000_000,
              white: { username: 'someone', rating: 1500 },
              black: { username: 'opp', rating: 1480 },
            },
          ],
        });
      }
      return Response.json({ games: [] });
    }) as typeof fetch;
    const r = await fetchChessComPublicGamesPgn('someone', { max: 10, fetchImpl });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.platform, 'chesscom');
      assert.equal(r.gameCount, 1);
      assert.match(r.pgnText, /1\. e4 e5/);
    }
    assert.ok(calls.some((u) => u.includes('/archives')));
    assert.ok(PLATFORM_API_FEASIBILITY.some((p) => p.platform === 'lichess'));
  });

  it('invalidates cache when repertoire fingerprint changes', () => {
    invalidateAllGameRepertoireReports();
    const game = gameFromPgn('[White "A"]\n[Black "B"]\n\n1. e4 e5 *');
    const index = buildAlternateMoveIndex([]);
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'white',
      index,
    });
    const fp1 = repertoireFingerprint({
      gameId: game.id,
      gameFingerprint: game.fingerprint,
      userSide: 'white',
      files: [{ fileId: 'f', contentRevision: 1 }],
    });
    setCachedGameRepertoireReport(game.id, 'white', fp1, report);
    assert.ok(getCachedGameRepertoireReport(game.id, 'white', fp1));
    const fp2 = repertoireFingerprint({
      gameId: game.id,
      gameFingerprint: game.fingerprint,
      userSide: 'white',
      files: [{ fileId: 'f', contentRevision: 2 }],
    });
    assert.equal(getCachedGameRepertoireReport(game.id, 'white', fp2), null);
  });

  it('never claims training side-effects', () => {
    assert.equal(GAME_REPERTOIRE_ANALYSIS_ISOLATION.writesOpeningStats, false);
    assert.equal(GAME_REPERTOIRE_ANALYSIS_ISOLATION.autoAddsVariants, false);
    assert.equal(GAME_REPERTOIRE_ANALYSIS_ISOLATION.autoActivatesLines, false);
  });
});

describe('Lot 08 performance benches', () => {
  it('indexes 1000 and 5000 lines then analyzes a game', () => {
    for (const n of [1000, 5000]) {
      const metas: AlternatePathMeta[] = [];
      for (let i = 0; i < n; i += 1) {
        metas.push(
          meta({
            fileId: `f${i % 40}`,
            pathId: `p${i}`,
            sans: [
              'e4',
              i % 2 === 0 ? 'c5' : 'e5',
              'Nf3',
              i % 3 === 0 ? 'Nc6' : 'd6',
              'd4',
            ],
            displayName: `L${i}`,
            trainingSide: 'black',
            reviewEligible: i % 4 === 0,
          }),
        );
      }
      const t0 = performance.now();
      const index = buildAlternateMoveIndex(metas);
      const indexMs = performance.now() - t0;
      const game = gameFromPgn(
        '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 a6 *',
      );
      const t1 = performance.now();
      const report = analyzeGameAgainstRepertoire({
        game,
        userSide: 'black',
        index,
      });
      const analyzeMs = performance.now() - t1;
      assert.ok(report.annotations.length > 0);
      const budgetIndex = n <= 1000 ? 3000 : 12000;
      const budgetAnalyze = 500;
      assert.ok(indexMs < budgetIndex, `index ${n}: ${indexMs}ms`);
      assert.ok(analyzeMs < budgetAnalyze, `analyze ${n}: ${analyzeMs}ms`);
      // eslint-disable-next-line no-console
      console.log(
        `[lot08-bench] lines=${n} index=${indexMs.toFixed(1)}ms analyze=${analyzeMs.toFixed(1)}ms plies=${index.plyCount}`,
      );
    }
  });

  it('buildGameRepertoireIndex filters by side', () => {
    const folders = [
      {
        id: 'w',
        name: 'White',
        side: 'white' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'b',
        name: 'Black',
        side: 'black' as const,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const files = [
      {
        id: 'fw',
        folderId: 'w',
        filename: 'w.pgn',
        displayName: 'W',
        pgnText: '1. e4 e5 2. Nf3 *',
        summary: { parseSucceeded: true },
      },
      {
        id: 'fb',
        folderId: 'b',
        filename: 'b.pgn',
        displayName: 'B',
        pgnText: '1. e4 c5 2. Nf3 *',
        summary: { parseSucceeded: true },
      },
    ] as never[];
    const black = buildGameRepertoireIndex({
      folders,
      files,
      side: 'black',
    });
    assert.ok(black.lineCount >= 1);
    assert.equal(black.fileCount, 1);
  });
});
