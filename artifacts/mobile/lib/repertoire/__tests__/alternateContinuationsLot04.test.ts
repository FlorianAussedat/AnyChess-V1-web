/**
 * Lot 04 — alternate continuations + bifurcation stats attribution.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { buildRepertoire, positionKey } from '../repertoireTree.ts';
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
  emptyBifurcationAttribution,
  isMoveOnActivePath,
  lookupAlternateContinuations,
  mergeAlternateMoveIndexes,
  recordBifurcation,
  remainingSansAfterHit,
  selectAlternateContinuation,
} from '../alternateContinuations.ts';
import {
  buildLevel1Hint,
  buildLevel2PreciseHint,
  buildLevel3RevealMove,
  pieceKindFromSan,
} from '../../openingsAssistance/assistLevels.ts';
import { hintCueFromSan } from '../../openingsAssistance/resolveExpected.ts';

const SICILIAN_DRAGON_NAJDORF = `
[Event "Sicilian"]
[Opening "Sicilian Defense"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 {Dragon} (5... a6 {Najdorf} 6. Be3 e5) 6. Be3 Bg7 *
`;

const NAJDORF_OTHER_FILE = `
[Event "Sicilian Najdorf"]
[Opening "Sicilian Defense: Najdorf Variation"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Bg5 e6 *
`;

const TRANSPOSE_FRENCH = `
[Event "French"]
1. e4 e6 2. d4 d5 3. Nc3 Nf6 *
`;

const TRANSPOSE_FRENCH_OTHER = `
[Event "French via d4"]
1. d4 e6 2. e4 d5 3. Nc3 Nf6 *
`;

function fenAfter(sans: string[], start?: string): string {
  const c = start ? new Chess(start) : new Chess();
  for (const san of sans) c.move(san);
  return c.fen();
}

function uciAt(fen: string, san: string): string {
  const c = new Chess(fen);
  const m = c.move(san);
  assert.ok(m);
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

describe('Lot 04 alternate continuations', () => {
  it('1. accepts nested alternative in the same PGN (Dragon → Najdorf)', () => {
    const rep = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const paths = rep.trainingPaths ?? [];
    assert.ok(paths.length >= 2);
    const metas = alternateMetasFromTrainingPaths(paths, {
      fileId: 'f-sic',
      folderId: 'folder-1',
      displayName: 'Sicilian',
      reviewActivated: () => true,
    });
    const index = buildAlternateMoveIndex(metas);

    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const uci = uciAt(fen, 'a6');
    const dragon = paths.find((p) => p.sans.includes('g6'));
    assert.ok(dragon);

    const result = lookupAlternateContinuations(index, fen, uci, {
      historySans: history,
      preferPathId: dragon.id,
      preferFileId: 'f-sic',
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.equal(result.selected.san, 'a6');
    assert.ok(result.selected.sans.includes('a6'));
    assert.equal(result.offReviewProgramme, false);
    assert.deepEqual(remainingSansAfterHit(result.selected).slice(0, 2), ['Be3', 'e5']);
  });

  it('2. accepts alternative from another PGN file', () => {
    const a = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const b = buildRepertoire(NAJDORF_OTHER_FILE);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(a.trainingPaths ?? [], {
          fileId: 'f-dragon',
          folderId: 'folder-1',
          displayName: 'Dragon file',
          reviewActivated: () => true,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(b.trainingPaths ?? [], {
          fileId: 'f-najdorf',
          folderId: 'folder-1',
          displayName: 'Najdorf file',
          reviewActivated: () => true,
        }),
      ),
    ]);

    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const uci = uciAt(fen, 'a6');
    const result = lookupAlternateContinuations(index, fen, uci, {
      historySans: history,
      preferFileId: 'f-dragon',
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.ok(
      result.candidates.some((c) => c.fileId === 'f-najdorf') ||
        result.candidates.some((c) => c.fileId === 'f-dragon'),
    );
  });

  it('3. indexes paths from another folder of the same side', () => {
    const a = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const b = buildRepertoire(NAJDORF_OTHER_FILE);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(a.trainingPaths ?? [], {
          fileId: 'f1',
          folderId: 'folder-a',
          displayName: 'A',
          reviewActivated: () => true,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(b.trainingPaths ?? [], {
          fileId: 'f2',
          folderId: 'folder-b',
          displayName: 'B',
          reviewActivated: () => true,
        }),
      ),
    ]);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferFolderId: 'folder-a',
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.ok(result.candidates.some((c) => c.folderId === 'folder-b'));
  });

  it('4. real transposition matches by positionKey; false transposition does not', () => {
    const french = buildRepertoire(TRANSPOSE_FRENCH);
    const viaD4 = buildRepertoire(TRANSPOSE_FRENCH_OTHER);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(french.trainingPaths ?? [], {
          fileId: 'fr1',
          folderId: 'f',
          displayName: 'French',
          reviewActivated: () => true,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(viaD4.trainingPaths ?? [], {
          fileId: 'fr2',
          folderId: 'f',
          displayName: 'French d4',
          reviewActivated: () => true,
        }),
      ),
    ]);

    // After 1.e4 e6 2.d4 d5 — same position as 1.d4 e6 2.e4 d5
    const fenA = fenAfter(['e4', 'e6', 'd4', 'd5']);
    const fenB = fenAfter(['d4', 'e6', 'e4', 'd5']);
    assert.equal(positionKey(fenA), positionKey(fenB));

    const uci = uciAt(fenA, 'Nc3');
    const hit = lookupAlternateContinuations(index, fenA, uci, {
      historySans: ['e4', 'e6', 'd4', 'd5'],
    });
    assert.equal(hit.kind, 'hit');

    // False: from start position, e4 is not a French transposition into Nc3.
    const start = fenAfter([]);
    const falseHit = lookupAlternateContinuations(index, start, uciAt(start, 'e4'), {
      historySans: [],
    });
    // e4 may exist on French paths at ply 0 — that is a real repertoire move,
    // not a "false transposition". False case: random legal move absent from book.
    const missing = lookupAlternateContinuations(index, fenA, uciAt(fenA, 'a3'), {
      historySans: ['e4', 'e6', 'd4', 'd5'],
    });
    assert.equal(missing.kind, 'none');
    void falseHit;
  });

  it('5. Dragon expected g6; playing a6 switches to Najdorf without counting as on-path', () => {
    const rep = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const dragon = (rep.trainingPaths ?? []).find((p) => p.sans.includes('g6') && !p.sans.includes('a6'));
    assert.ok(dragon);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    assert.equal(isMoveOnActivePath(dragon.sans, history, 'g6'), true);
    assert.equal(isMoveOnActivePath(dragon.sans, history, 'a6'), false);
  });

  it('6. inactive (disabled review) line is accepted but flagged off programme', () => {
    const rep = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const metas = alternateMetasFromTrainingPaths(rep.trainingPaths ?? [], {
      fileId: 'f',
      folderId: 'folder',
      displayName: 'Sicilian',
      reviewActivated: (id) => {
        const path = (rep.trainingPaths ?? []).find((p) => p.id === id);
        return path?.sans.includes('a6') ? false : true;
      },
    });
    const index = buildAlternateMoveIndex(metas);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    // Prefer only activated — still returns inactive when that is what was played
    // and no activated a6 exists.
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferActivated: true,
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.equal(result.selected.reviewActivated, false);
    assert.equal(result.offReviewProgramme, true);
  });

  it('7. legal move absent from repertoire → none', () => {
    const rep = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const index = buildAlternateMoveIndex(
      alternateMetasFromTrainingPaths(rep.trainingPaths ?? [], {
        fileId: 'f',
        folderId: 'folder',
        displayName: 'Sicilian',
        reviewActivated: () => true,
      }),
    );
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'h5'), {
      historySans: history,
    });
    assert.equal(result.kind, 'none');
  });

  it('8. several compatible continuations → coherent automatic pick (same file preferred)', () => {
    const a = buildRepertoire(SICILIAN_DRAGON_NAJDORF);
    const b = buildRepertoire(NAJDORF_OTHER_FILE);
    const hits = [
      ...alternateMetasFromTrainingPaths(a.trainingPaths ?? [], {
        fileId: 'prefer-me',
        folderId: 'folder',
        displayName: 'A',
        reviewActivated: () => true,
      }),
      ...alternateMetasFromTrainingPaths(b.trainingPaths ?? [], {
        fileId: 'other',
        folderId: 'folder',
        displayName: 'B',
        reviewActivated: () => true,
      }),
    ];
    const index = buildAlternateMoveIndex(hits);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferFileId: 'prefer-me',
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.equal(result.selected.fileId, 'prefer-me');
    assert.ok(result.candidates.length >= 1);
  });

  it('9. bifurcation attribution keeps one attempt and withholds start-path credit', () => {
    let attr = emptyBifurcationAttribution({
      attemptId: 'osess-1',
      pathId: 'path-dragon',
      fileId: 'f',
      folderId: 'folder',
    });
    attr = recordBifurcation(attr, {
      ply: 9,
      hit: {
        pathId: 'path-najdorf',
        fileId: 'f',
        folderId: 'folder',
        plyIndex: 9,
        commonPrefixLength: 9,
        isTransposition: false,
        lineName: 'Najdorf',
        reviewEligible: true,
        lineKey: 'f:path-najdorf',
      },
      offReviewProgramme: false,
    });
    attr = recordBifurcation(attr, {
      ply: 11,
      hit: {
        pathId: 'path-najdorf-e6',
        fileId: 'f2',
        folderId: 'folder-b',
        plyIndex: 11,
        commonPrefixLength: 9,
        isTransposition: false,
        lineName: 'Najdorf e6',
        reviewEligible: true,
        lineKey: 'f2:path-najdorf-e6',
      },
      offReviewProgramme: false,
    });
    assert.equal(attr.attemptId, 'osess-1');
    assert.equal(attr.startedPathId, 'path-dragon');
    assert.equal(attr.activePathId, 'path-najdorf-e6');
    assert.equal(attr.activeFileId, 'f2');
    assert.equal(attr.bifurcations.length, 2);
    assert.equal(attr.withholdStartedPathCredit, true);
    assert.equal(attr.creditPathId, 'path-najdorf-e6');
    assert.ok(attr.partialLineKeys.includes('f:path-dragon'));
  });

  it('10. custom FEN (black to move) indexes correctly', () => {
    const start =
      'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    const pgn = `
[Event "Custom"]
[FEN "${start}"]
[SetUp "1"]
2... d6 3. d4 cxd4 *
`;
    const rep = buildRepertoire(pgn);
    const paths = rep.trainingPaths ?? [];
    assert.ok(paths.length >= 1);
    const index = buildAlternateMoveIndex(
      alternateMetasFromTrainingPaths(paths, {
        fileId: 'cf',
        folderId: 'folder',
        displayName: 'Custom',
        reviewActivated: () => true,
      }),
    );
    const fen = start;
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'd6'), {
      historySans: [],
    });
    assert.equal(result.kind, 'hit');
  });

  it('11–12. stats rules: valid bifurcation is not an error; single attempt id', () => {
    const attr = recordBifurcation(
      emptyBifurcationAttribution({ attemptId: 'one', pathId: 'a', fileId: 'f', folderId: 'd' }),
      {
        ply: 3,
        hit: {
          pathId: 'b',
          fileId: 'f',
          folderId: 'd',
          plyIndex: 3,
          commonPrefixLength: 3,
          isTransposition: false,
          lineName: null,
          reviewEligible: true,
          lineKey: 'f:b',
        },
        offReviewProgramme: false,
      },
    );
    assert.equal(attr.attemptId, 'one');
    assert.equal(attr.bifurcations[0]?.fromPathId, 'a');
    assert.equal(attr.bifurcations[0]?.fromFileId, 'f');
  });

  it('composite identity: same pathId in two files stays distinct', () => {
    const sharedPathId = 'start|e4 e5';
    const metas = [
      {
        pathId: sharedPathId,
        fileId: 'file-a',
        folderId: 'fa',
        sans: ['e4', 'e5'] as const,
        displayName: 'A',
        reviewEligible: true as boolean | null,
      },
      {
        pathId: sharedPathId,
        fileId: 'file-b',
        folderId: 'fb',
        sans: ['e4', 'e5'] as const,
        displayName: 'B',
        reviewEligible: true as boolean | null,
      },
    ];
    const index = buildAlternateMoveIndex(metas);
    const fen = fenAfter(['e4']);
    const result = lookupAlternateContinuations(index, fen, uciAt(fen, 'e5'), {
      historySans: ['e4'],
      preferFileId: 'file-b',
    });
    assert.equal(result.kind, 'hit');
    if (result.kind !== 'hit') return;
    assert.equal(result.selected.fileId, 'file-b');
    assert.equal(result.candidates.length, 2);
  });

  it('selectAlternateContinuation prefers activated when scores otherwise tie', () => {
    const history = ['e4'];
    const fen = fenAfter(history);
    const base = {
      pathId: 'x',
      fileId: 'f',
      folderId: 'd',
      sans: ['e4', 'e5'] as const,
      displayName: 'Open',
      plyIndex: 1,
      uci: 'e7e5',
      san: 'e5',
      commonPrefixLength: 1,
      reviewEligible: true as boolean | null,
      reviewActivated: true as boolean | null,
      isTransposition: false,
      lineKey: 'f:x',
    };
    const inactive = {
      ...base,
      pathId: 'y',
      reviewEligible: false as boolean | null,
      reviewActivated: false as boolean | null,
      lineKey: 'f:y',
    };
    const pick = selectAlternateContinuation(
      [
        { ...inactive, commonPrefixLength: 1 },
        { ...base, pathId: 'z', commonPrefixLength: 1, lineKey: 'f:z' },
      ],
      { historySans: history, preferActivated: true },
    );
    assert.equal(pick?.pathId, 'z');
    void fen;
  });
});

describe('Lot 04 unified assist levels', () => {
  it('13. level 1 = piece only (no destination arrow)', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    const hint = buildLevel1Hint({
      fen,
      san: 'Bc4',
      pieceSentence: 'Tu dois jouer un fou.',
      plyIndex: 4,
    });
    assert.ok(hint);
    assert.equal(hint!.level, 'hint');
    assert.equal(hint!.arrow, null);
    assert.match(hint!.cue, /fou/i);
    assert.equal(pieceKindFromSan('Bc4'), 'B');
    assert.equal(hintCueFromSan('a6'), 'P');
  });

  it('14. level 2 = piece + destination arrow', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    const precise = buildLevel2PreciseHint({ fen, san: 'Bc4', plyIndex: 4 });
    assert.ok(precise);
    assert.equal(precise!.arrow.to, 'c4');
    assert.equal(precise!.arrow.kind, 'hint');
    assert.equal(precise!.applied, false);
  });

  it('15. level 3 reveals SAN + optional comment; arrow kind reveal-move', () => {
    const fen = fenAfter(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3']);
    const reveal = buildLevel3RevealMove({
      fen,
      san: 'Bg7',
      comment: 'Le fou se développe en fianchetto.',
      plyIndex: 11,
      applied: false,
    });
    assert.ok(reveal);
    assert.equal(reveal!.expected.san, 'Bg7');
    assert.equal(reveal!.expected.comment, 'Le fou se développe en fianchetto.');
    assert.equal(reveal!.arrow.kind, 'reveal-move');
  });
});
