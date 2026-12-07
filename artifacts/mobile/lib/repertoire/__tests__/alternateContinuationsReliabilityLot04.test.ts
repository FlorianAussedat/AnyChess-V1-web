/**
 * Lot 04 reliability — engine-level integration for Play/Récite services.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { ContinueLineSession } from '../../continueLine/ContinueLineSession.ts';
import { buildRepertoire, positionKey } from '../repertoireTree.ts';
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
  emptyBifurcationAttribution,
  lineKeyOf,
  lookupAlternateContinuations,
  mayWriteFullReviewSuccess,
  mergeAlternateMoveIndexes,
  recordBifurcation,
  serializeBifurcationAttribution,
  parseBifurcationAttribution,
} from '../alternateContinuations.ts';
import { continuePathFromSans } from '../pathFromSans.ts';
import {
  buildLevel1Hint,
  buildLevel2PreciseHint,
  buildLevel3RevealMove,
} from '../../openingsAssistance/assistLevels.ts';

const DRAGON = `
[Event "Dragon"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Be3 Bg7 *
`;
const NAJDORF = `
[Event "Najdorf"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 *
`;

function fenAfter(sans: string[]): string {
  const c = new Chess();
  for (const s of sans) c.move(s);
  return c.fen();
}
function uciAt(fen: string, san: string): string {
  const c = new Chess(fen);
  const m = c.move(san)!;
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

describe('Lot 04 reliability engines', () => {
  it('Dragon→Najdorf across two folder indexes; composite keys', () => {
    const dragon = buildRepertoire(DRAGON);
    const najdorf = buildRepertoire(NAJDORF);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(dragon.trainingPaths ?? [], {
          fileId: 'f-dragon',
          folderId: 'folder-a',
          displayName: 'Dragon',
          reviewEligible: () => true,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(najdorf.trainingPaths ?? [], {
          fileId: 'f-najdorf',
          folderId: 'folder-b',
          displayName: 'Najdorf',
          reviewEligible: () => true,
        }),
      ),
    ]);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const hit = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferFileId: 'f-dragon',
      preferFolderId: 'folder-a',
      targetFileId: 'f-dragon',
      targetFolderId: 'folder-a',
    });
    assert.equal(hit.kind, 'hit');
    if (hit.kind !== 'hit') return;
    assert.equal(hit.selected.fileId, 'f-najdorf');
    assert.equal(hit.selected.folderId, 'folder-b');
    assert.equal(hit.leftTargetedScope, true);
    assert.equal(hit.selected.lineKey, lineKeyOf('f-najdorf', hit.selected.pathId));
  });

  it('two files with identical pathId stay distinct in credit', () => {
    const shared = 'fen|e4 c5';
    let attr = emptyBifurcationAttribution({
      attemptId: 'a1',
      fileId: 'f1',
      pathId: shared,
      folderId: 'd1',
    });
    attr = recordBifurcation(attr, {
      ply: 1,
      hit: {
        pathId: shared,
        fileId: 'f2',
        folderId: 'd2',
        plyIndex: 1,
        commonPrefixLength: 1,
        isTransposition: false,
        lineName: 'B',
        reviewEligible: true,
        lineKey: lineKeyOf('f2', shared),
      },
      offReviewProgramme: false,
    });
    assert.equal(attr.startedLineKey, 'f1:fen|e4 c5');
    assert.equal(attr.activeLineKey, 'f2:fen|e4 c5');
    assert.notEqual(attr.startedLineKey, attr.activeLineKey);
  });

  it('bifurcation on last ply completes without error (Réciter)', () => {
    const pgn = `
[Event "Short"]
1. e4 e5 (1... c5) *
`;
    const rep = buildRepertoire(pgn);
    const paths = rep.trainingPaths ?? [];
    const e4e5 = paths.find((p) => p.sans.includes('e5'));
    assert.ok(e4e5);
    const index = buildAlternateMoveIndex(
      alternateMetasFromTrainingPaths(paths, {
        fileId: 'f',
        folderId: 'd',
        displayName: 'Open',
        reviewEligible: () => true,
      }),
    );
    const session = new ContinueLineSession();
    session.setAlternateScope({
      index,
      preferFileId: 'f',
      preferFolderId: 'd',
      preferActivated: true,
    });
    session.start(rep, 'Open', { path: e4e5, trainingSide: 'black' });
    session.beginRecitation();
    const fen = session.snapshot().currentFen;
    const board = new Chess(fen);
    assert.equal(board.turn(), 'b');
    const move = board.move('c5')!;
    const result = session.applyChessMove(move);
    assert.equal(result.kind, 'correct');
    assert.ok(result.alternateHit);
    assert.equal(result.alternateHit!.fileId, 'f');
    assert.equal(session.snapshot().totalErrors, 0);
    assert.equal(session.snapshot().phase, 'completed');
  });

  it('disabled line accepted but SRS credit withheld', () => {
    const rep = buildRepertoire(DRAGON + '\n\n' + NAJDORF.replace('[Event "Najdorf"]', '[Event "N2"]'));
    // Use separate indexes
    const dragon = buildRepertoire(DRAGON);
    const najdorf = buildRepertoire(NAJDORF);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(dragon.trainingPaths ?? [], {
          fileId: 'fd',
          folderId: 'd',
          displayName: 'D',
          reviewEligible: () => true,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(najdorf.trainingPaths ?? [], {
          fileId: 'fn',
          folderId: 'd',
          displayName: 'N',
          reviewEligible: () => false,
        }),
      ),
    ]);
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const hit = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferActivated: true,
    });
    assert.equal(hit.kind, 'hit');
    if (hit.kind !== 'hit') return;
    assert.equal(hit.offReviewProgramme, true);
    let attr = emptyBifurcationAttribution({
      attemptId: 'x',
      fileId: 'fd',
      pathId: 'dragon',
      folderId: 'd',
      originMode: 'review',
    });
    attr = recordBifurcation(attr, {
      ply: 9,
      hit: hit.selected,
      offReviewProgramme: true,
    });
    assert.equal(attr.learningContinuation, true);
    assert.equal(mayWriteFullReviewSuccess(attr), false);
    assert.equal(attr.creditMode, 'withheld');
    void rep;
  });

  it('transposition uses FEN match without replacing played SAN history', () => {
    const viaE4 = ['e4', 'e6', 'd4', 'd5', 'Nc3'];
    const viaD4 = ['d4', 'e6', 'e4', 'd5', 'Nc3'];
    assert.equal(positionKey(fenAfter(viaE4)), positionKey(fenAfter(viaD4)));
    const path = continuePathFromSans({
      pathId: 'french',
      sans: [...viaD4, 'Nf6'],
      sourceLabel: 'French',
    });
    // Sticky continuation joins by FEN of the live board, not SAN prefix equality.
    const joinKey = positionKey(fenAfter(viaE4));
    const plyOnTarget = path.fensBefore.findIndex((f) => positionKey(f) === joinKey);
    // Position after Nc3 is the fenBefore of the next ply (Nf6).
    assert.equal(plyOnTarget, viaD4.length);
    assert.notDeepEqual(viaE4, viaD4);
    // Target path keeps its own SAN order; played history stays viaE4.
    assert.deepEqual(path.sans.slice(0, viaD4.length), viaD4);
  });

  it('several bifurcations keep one attemptId and durable serialize', () => {
    let attr = emptyBifurcationAttribution({
      attemptId: 'keep-me',
      fileId: 'f',
      pathId: 'p0',
      folderId: 'd',
    });
    for (let i = 1; i <= 3; i += 1) {
      attr = recordBifurcation(attr, {
        ply: i,
        hit: {
          pathId: `p${i}`,
          fileId: 'f',
          folderId: 'd',
          plyIndex: i,
          commonPrefixLength: i,
          isTransposition: false,
          lineName: `L${i}`,
          reviewEligible: true,
          lineKey: `f:p${i}`,
        },
        offReviewProgramme: false,
      });
    }
    assert.equal(attr.attemptId, 'keep-me');
    assert.equal(attr.bifurcations.length, 3);
    const raw = serializeBifurcationAttribution(attr);
    const parsed = parseBifurcationAttribution(raw);
    assert.ok(parsed);
    assert.equal(parsed!.attemptId, 'keep-me');
    assert.equal(parsed!.bifurcations.length, 3);
  });

  it('assist L1–L3 semantics: L2 has no SAN label; L3 has SAN+comment', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    const l1 = buildLevel1Hint({
      fen,
      san: 'Bc4',
      pieceSentence: 'Tu dois jouer un fou.',
      plyIndex: 4,
    })!;
    assert.equal(l1.arrow, null);
    const l2 = buildLevel2PreciseHint({ fen, san: 'Bc4', plyIndex: 4 })!;
    assert.equal(l2.arrow.to, 'c4');
    assert.equal(l2.applied, false);
    const l3 = buildLevel3RevealMove({
      fen,
      san: 'Bc4',
      comment: 'Développement.',
      plyIndex: 4,
      applied: false,
    })!;
    assert.equal(l3.expected.san, 'Bc4');
    assert.equal(l3.expected.comment, 'Développement.');
  });

  it('prefer activated over disabled when both match', () => {
    const history = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'];
    const fen = fenAfter(history);
    const index = mergeAlternateMoveIndexes([
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(buildRepertoire(NAJDORF).trainingPaths ?? [], {
          fileId: 'off',
          folderId: 'd',
          displayName: 'Off',
          reviewEligible: () => false,
        }),
      ),
      buildAlternateMoveIndex(
        alternateMetasFromTrainingPaths(buildRepertoire(NAJDORF).trainingPaths ?? [], {
          fileId: 'on',
          folderId: 'd',
          displayName: 'On',
          reviewEligible: () => true,
        }),
      ),
    ]);
    const hit = lookupAlternateContinuations(index, fen, uciAt(fen, 'a6'), {
      historySans: history,
      preferActivated: true,
    });
    assert.equal(hit.kind, 'hit');
    if (hit.kind !== 'hit') return;
    assert.equal(hit.selected.fileId, 'on');
    assert.equal(hit.offReviewProgramme, false);
  });
});
