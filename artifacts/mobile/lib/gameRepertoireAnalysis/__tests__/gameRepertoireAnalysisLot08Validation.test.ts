/**
 * Lot 08 final validation — transposition return, FEN chronology,
 * per-variant course anchors, fingerprint, eligibility, cache isolation.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import {
  buildAlternateMoveIndex,
  type AlternatePathMeta,
} from '../../repertoire/alternateContinuations.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import type { ImportedChessGame } from '../../gameLibrary/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../../repertoire/storage/types.ts';
import { isLineEffectivelyActivatedForReview } from '../../repertoire/effectiveReviewActivation.ts';
import type { OpeningReviewLineActivationSnapshot } from '../../repertoire/openingReviewLineActivation.ts';
import { cachedTrainingPathsForPgn } from '../../repertoire/trainingPathsCache.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import {
  analyzeGameAgainstRepertoire,
  buildGameRepertoireCacheFingerprint,
  conformityRate,
  coursePlyForLine,
  getCachedGameRepertoireReport,
  hrefCourseAtLine,
  invalidateAllGameRepertoireReports,
  invalidateGameRepertoireReports,
  moveNumberFromFen,
  resolveRetrainMode,
  setCachedGameRepertoireReport,
} from '../index.ts';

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

function gameFromPgn(pgn: string, id = 'g1'): ImportedChessGame {
  const result = importPgnGames(pgn, { fileName: 't.pgn' });
  assert.ok(result.imported[0], `pgn must import: ${result.errors.join('; ')}`);
  return { ...result.imported[0]!, id };
}

/** FEN after 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6 6.Be3 h5 7.Nf3 */
const REJOIN_START_FEN =
  'rnbqkb1r/1p2ppp1/p2p1n2/7p/4P3/2N1BN2/PPP2PPP/R2QKB1R b KQkq - 1 7';

describe('Lot 08 validation — real transposition exit→return→conforming', () => {
  it('counts exactly one return and conformity after leaving then rejoining', () => {
    const index = buildAlternateMoveIndex([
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
        startFen: REJOIN_START_FEN,
        sans: ['e5', 'a4', 'Be6', 'a5', 'Be7'],
        displayName: 'Rejoin',
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 h5 7. Nf3 e5 8. a4 Be6 9. a5 Be7 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index,
    });

    const kinds = report.annotations.filter((a) => a.isUserMove).map((a) => a.kind);
    assert.deepEqual(kinds, [
      'conforming',
      'conforming',
      'conforming',
      'conforming',
      'conforming',
      'personal-exit',
      'transposition-return',
      'conforming',
      'conforming',
    ]);
    assert.equal(report.transpositionReturns, 1);
    assert.equal(
      report.annotations.filter((a) => a.kind === 'transposition-return').length,
      1,
    );
    assert.equal(report.exitCause, 'personal');
    assert.equal(report.conformingPersonalMoves, 8);
    assert.equal(report.conformingPersonalDenominator, 9);
    assert.equal(conformityRate(report).rate, 8 / 9);
    // First contact must not be counted as a return.
    assert.notEqual(report.annotations[1]?.kind, 'transposition-return');
  });
});

describe('Lot 08 validation — FEN move number & side to move', () => {
  it('moveNumberFromFen reads field 6', () => {
    assert.equal(moveNumberFromFen('8/8/8/8/8/8/8/8 w - - 0 12'), 12);
    assert.equal(
      moveNumberFromFen(
        'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
      ),
      2,
    );
  });

  it('timeline uses initial FEN move number and side to move', () => {
    const index = buildAlternateMoveIndex([
      meta({
        fileId: 'f',
        pathId: 'fromMid',
        startFen:
          'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
        sans: ['d6', 'd4', 'cxd4'],
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(`[SetUp "1"]
[FEN "rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2"]
[White "Opp"]
[Black "Me"]

2... d6 3. d4 cxd4 *`);
    assert.match(game.initialFen, /\bb\b/);
    assert.match(game.initialFen, /\b2$/);
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index,
    });
    assert.ok(report.annotations.length >= 1);
    assert.equal(report.annotations[0]!.moveNumber, 2);
    assert.equal(report.annotations[0]!.playedBy, 'black');
    assert.equal(report.annotations[0]!.isUserMove, true);
    if (report.annotations[1]) {
      assert.equal(report.annotations[1].moveNumber, 3);
      assert.equal(report.annotations[1].playedBy, 'white');
    }
  });
});

describe('Lot 08 validation — per-variant divergencePlyIndex', () => {
  it('keeps distinct ply anchors for divergence variants and course href', () => {
    const sharedFen = (() => {
      const c = new Chess();
      for (const s of ['e4', 'c5', 'Nf3', 'Nc6']) c.move(s);
      return c.fen();
    })();
    const index = buildAlternateMoveIndex([
      meta({
        fileId: 'f1',
        pathId: 'long',
        sans: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5', 'g6'],
        trainingSide: 'black',
        reviewEligible: true,
      }),
      meta({
        fileId: 'f2',
        pathId: 'short',
        startFen: sharedFen,
        sans: ['Bb5', 'a6'],
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 Nc6 3. Bc4 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index,
    });
    assert.equal(report.exitCause, 'opponent');
    assert.ok(report.divergenceLines.length >= 2);
    const long = report.divergenceLines.find((l) => l.pathId === 'long');
    const short = report.divergenceLines.find((l) => l.pathId === 'short');
    assert.ok(long);
    assert.ok(short);
    assert.equal(long!.divergencePlyIndex, 4);
    assert.equal(short!.divergencePlyIndex, 0);
    assert.equal(coursePlyForLine(long!), 4);
    assert.equal(coursePlyForLine(short!), 0);
    assert.match(String(hrefCourseAtLine(long!)), /ply=4/);
    assert.match(String(hrefCourseAtLine(short!)), /ply=0/);
    // Selecting short must not inherit the long line's ply.
    assert.match(String(hrefCourseAtLine(short!, report.divergencePlyIndex)), /ply=0/);
  });

  it('anchors course on last matched ply when there is no divergence', () => {
    const index = buildAlternateMoveIndex([
      meta({
        fileId: 'f',
        pathId: 'only',
        sans: ['e4', 'c5', 'Nf3'],
        trainingSide: 'black',
        reviewEligible: true,
      }),
    ]);
    // Stop exactly on the last prepared ply — still in book, no divergence event.
    const game = gameFromPgn(
      '[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 2. Nf3 *',
    );
    const report = analyzeGameAgainstRepertoire({
      game,
      userSide: 'black',
      index,
    });
    assert.equal(report.exitCause, 'none');
    assert.equal(report.divergenceLines.length >= 1, true);
    assert.ok(report.matchedLines[0]);
    const line = report.matchedLines[0]!;
    assert.ok(line.divergencePlyIndex != null);
    assert.equal(coursePlyForLine(line), line.divergencePlyIndex);
    assert.match(String(hrefCourseAtLine(line)), new RegExp(`ply=${line.divergencePlyIndex}`));
  });
});

describe('Lot 08 validation — cache fingerprint structure', () => {
  const folder = (over: Partial<RepertoireFolder> = {}): RepertoireFolder => ({
    id: 'fold1',
    name: 'Sicilian',
    parentId: null,
    side: 'black',
    enabled: true,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...over,
  });

  const file = (over: Partial<StoredPgnFile> = {}): StoredPgnFile => ({
    id: 'file1',
    folderId: 'fold1',
    filename: 'najdorf.pgn',
    displayName: 'Najdorf',
    importedAt: '2024-01-01T00:00:00.000Z',
    pgnText: '[White "W"]\n[Black "B"]\n\n1. e4 c5 2. Nf3 d6 *',
    summary: {
      parseSucceeded: true,
      gameCount: 1,
      positionCount: 4,
      branchCount: 1,
      errors: [],
      warnings: [],
    },
    enabled: true,
    ...over,
  });

  const game = (): ImportedChessGame =>
    gameFromPgn('[White "Opp"]\n[Black "Me"]\n\n1. e4 c5 *', 'g-fp');

  const act = (
    lines: OpeningReviewLineActivationSnapshot['lines'],
  ): OpeningReviewLineActivationSnapshot => ({
    version: 1,
    migratedAt: '2024-01-01T00:00:00.000Z',
    lines,
  });

  it('changes when activation status flips at constant entry count', () => {
    const g = game();
    const f = file();
    const pathId = cachedTrainingPathsForPgn(f.pgnText)[0]?.id;
    assert.ok(pathId);
    const key = openingStatsLineKey(f.id, pathId!);
    const base = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [f],
      accountId: 'u1',
      activationSnap: act({
        [key]: { activated: true, updatedAt: 't1' },
      }),
    });
    const flipped = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [f],
      accountId: 'u1',
      activationSnap: act({
        [key]: { activated: false, updatedAt: 't2' },
      }),
    });
    assert.notEqual(base, flipped);
  });

  it('changes on move / rename / folder-file gates / PGN edit', () => {
    const g = game();
    const snap = act({});
    const base = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [file()],
      accountId: 'u1',
      activationSnap: snap,
    });
    const moved = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder(), folder({ id: 'fold2', name: 'Other' })],
      files: [file({ folderId: 'fold2' })],
      accountId: 'u1',
      activationSnap: snap,
    });
    // fold2 has side black too — file moves; structural stamp includes folder id.
    assert.notEqual(base, moved);

    const renamed = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [file({ displayName: 'Dragon' })],
      accountId: 'u1',
      activationSnap: snap,
    });
    assert.notEqual(base, renamed);

    const folderGate = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder({ enabled: false })],
      files: [file()],
      accountId: 'u1',
      activationSnap: snap,
    });
    assert.notEqual(base, folderGate);

    const fileGate = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [file({ enabled: false })],
      accountId: 'u1',
      activationSnap: snap,
    });
    assert.notEqual(base, fileGate);

    const pgnEdit = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [
        file({
          pgnText: '[White "W"]\n[Black "B"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *',
        }),
      ],
      accountId: 'u1',
      activationSnap: snap,
    });
    assert.notEqual(base, pgnEdit);
  });

  it('isolates cache by account and invalidates on game id', () => {
    invalidateAllGameRepertoireReports();
    const g = game();
    const empty = buildAlternateMoveIndex([]);
    const report = analyzeGameAgainstRepertoire({
      game: g,
      userSide: 'black',
      index: empty,
    });
    const fp = buildGameRepertoireCacheFingerprint({
      game: g,
      userSide: 'black',
      folders: [folder()],
      files: [file()],
      accountId: 'alice',
      activationSnap: act({}),
    });
    setCachedGameRepertoireReport(g.id, 'black', fp, report, 'alice');
    assert.ok(getCachedGameRepertoireReport(g.id, 'black', fp, 'alice'));
    assert.equal(getCachedGameRepertoireReport(g.id, 'black', fp, 'bob'), null);
    invalidateGameRepertoireReports(g.id);
    assert.equal(getCachedGameRepertoireReport(g.id, 'black', fp, 'alice'), null);
  });
});

describe('Lot 08 validation — live eligibility before retrain', () => {
  it('recalculates effective activation instead of trusting stale report flag', () => {
    const folder: RepertoireFolder = {
      id: 'd',
      name: 'D',
      parentId: null,
      side: 'black',
      enabled: true,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
    };
    const file: StoredPgnFile = {
      id: 'f',
      folderId: 'd',
      filename: 'x.pgn',
      importedAt: '2024-01-01T00:00:00.000Z',
      pgnText: '1. e4 c5 *',
      summary: {
        parseSucceeded: true,
        gameCount: 1,
        positionCount: 2,
        branchCount: 1,
        errors: [],
        warnings: [],
      },
      enabled: true,
    };
    const readyOn: OpeningReviewLineActivationSnapshot = {
      version: 1,
      migratedAt: '2024-01-01T00:00:00.000Z',
      lines: {
        'f:path1': { activated: true, updatedAt: 't1' },
      },
    };
    const readyOff: OpeningReviewLineActivationSnapshot = {
      version: 1,
      migratedAt: '2024-01-01T00:00:00.000Z',
      lines: {
        'f:path1': { activated: false, updatedAt: 't2' },
      },
    };
    // Stale report said eligible, but live snap is off → study.
    const staleEligible = true;
    const liveOff = isLineEffectivelyActivatedForReview(
      readyOff,
      folder,
      file,
      'path1',
    );
    assert.equal(liveOff, false);
    assert.equal(
      resolveRetrainMode({ reviewEligible: liveOff } as never),
      'study',
    );
    assert.notEqual(
      resolveRetrainMode({ reviewEligible: staleEligible } as never),
      resolveRetrainMode({ reviewEligible: liveOff } as never),
    );
    const liveOn = isLineEffectivelyActivatedForReview(
      readyOn,
      folder,
      file,
      'path1',
    );
    assert.equal(liveOn, true);
    assert.equal(
      resolveRetrainMode({ reviewEligible: liveOn } as never),
      'review',
    );
  });
});
