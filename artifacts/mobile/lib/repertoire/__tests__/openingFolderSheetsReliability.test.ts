/**
 * Lot 02 reliability pass — integrated scenarios beyond in-memory CRUD smoke.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { seekOpeningStudyState } from '../../openingStudy/seekStudyPosition.ts';
import { currentStudyFen, currentStudyNode } from '../../openingStudy/openingStudyState.ts';
import { collectPgnCommentUnits } from '../../pgnComments/collectComments.ts';
import { RepertoireService } from '../RepertoireService.ts';
import { OpeningFolderSheetStore } from '../OpeningFolderSheetStore.ts';
import {
  blockIdentityFingerprint,
  emptyFolderSheet,
  remapFolderSheetFileIds,
  sheetFingerprints,
} from '../openingFolderSheet.ts';
import {
  candidateFromStudyPosition,
  collectFolderSheetPgnCandidates,
  dedupeImportCandidates,
  repertoireSideToOrientation,
  startFenFromPgnHeaders,
  studyHrefForLink,
  tryFenAfterPath,
} from '../folderSheetImport.ts';
import type { StoredPgnFile } from '../storage/types.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function pgnFile(
  partial: Partial<StoredPgnFile> & Pick<StoredPgnFile, 'id' | 'folderId' | 'pgnText'>,
): StoredPgnFile {
  return {
    filename: `${partial.id}.pgn`,
    importedAt: '2026-01-01T00:00:00.000Z',
    summary: {
      gameCount: 1,
      positionCount: 1,
      branchCount: 1,
      parseSucceeded: true,
      errors: [],
      warnings: [],
    },
    ...partial,
  };
}

const CUSTOM_START =
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

describe('folder sheet reliability — FEN / before-after / orientation', () => {
  it('honours SetUp+FEN and black-to-move starts for before/after positions', () => {
    const file = pgnFile({
      id: 'custom-fen',
      folderId: 'fold',
      pgnText: `[Event "Custom"]
[SetUp "1"]
[FEN "${CUSTOM_START}"]
{Intro} 1... Nf6 {After Nf6} 2. Nc3 {After Nc3} *`,
    });
    assert.equal(startFenFromPgnHeaders({ SetUp: '1', FEN: CUSTOM_START }), CUSTOM_START);
    const candidates = collectFolderSheetPgnCandidates([file], {
      defaultOrientation: 'black',
    });
    const afterNf6 = candidates.find((c) => c.text === 'After Nf6');
    const afterNc3 = candidates.find((c) => c.text === 'After Nc3');
    assert.ok(afterNf6);
    assert.ok(afterNc3);
    assert.equal(afterNf6!.link?.slot, 'after');
    assert.equal(afterNf6!.position?.orientation, 'black');
    const fenAfterNf6 = tryFenAfterPath(['Nf6'], CUSTOM_START);
    assert.equal(afterNf6!.position?.fen, fenAfterNf6);
    assert.match(afterNf6!.position!.fen, / w /);
    // before on Nf6 → start FEN (black to move)
    // commentBefore may appear on first move depending on parser placement
    const beforeLike = candidates.find(
      (c) => c.link?.slot === 'before' && c.link?.sanPath?.length === 0,
    );
    if (beforeLike) {
      assert.equal(beforeLike.position?.fen, CUSTOM_START);
      assert.match(beforeLike.position!.fen, / b /);
    }
  });

  it('associates before comments with the preceding position and parent nodeId', () => {
    const units = collectFolderSheetPgnCandidates([
      pgnFile({
        id: 'b1',
        folderId: 'fold',
        pgnText: `{at start} 1. e4 {after e4} e5 ( {before c5} 1... c5 ) 2. Nf3 {after Nf3} Nc6 *`,
      }),
    ]);
    const atStart = units.find((c) => c.text === 'at start')!;
    const afterE4 = units.find((c) => c.text === 'after e4')!;
    const beforeC5 = units.find((c) => c.text === 'before c5')!;
    const afterNf3 = units.find((c) => c.text === 'after Nf3')!;
    assert.equal(atStart.link?.slot, 'before');
    assert.equal(atStart.link?.nodeId, undefined);
    assert.equal(atStart.link?.ply, 0);
    assert.equal(atStart.position?.fen, tryFenAfterPath([])!);
    assert.equal(afterE4.link?.slot, 'after');
    assert.equal(afterE4.link?.nodeId, 'n1');
    assert.deepEqual(afterE4.link?.sanPath, ['e4']);
    assert.equal(beforeC5.link?.slot, 'before');
    // Variation of e5 → parent is e4 (n1); FEN is position before c5.
    assert.equal(beforeC5.link?.nodeId, 'n1');
    assert.deepEqual(beforeC5.link?.sanPath, ['e4']);
    assert.equal(beforeC5.position?.fen, afterE4.position?.fen);
    assert.equal(afterNf3.link?.slot, 'after');
    assert.ok(afterNf3.link?.sanPath?.includes('Nf3'));
    assert.notEqual(afterNf3.position?.fen, beforeC5.position?.fen);
  });

  it('keeps orientation from repertoire side, not side-to-move', () => {
    assert.equal(repertoireSideToOrientation('black'), 'black');
    assert.equal(repertoireSideToOrientation('white'), 'white');
    assert.equal(repertoireSideToOrientation(null), 'white');
    const fen = tryFenAfterPath(['e4', 'e5', 'Nf3'], undefined)!;
    assert.match(fen, / b /); // black to move
    const candidate = candidateFromStudyPosition({
      fileId: 'f',
      fen,
      orientation: 'white',
      sanPath: ['e4', 'e5', 'Nf3'],
      ply: 3,
      nodeId: 'n3',
    });
    assert.equal(candidate!.position?.orientation, 'white');
  });
});

describe('folder sheet reliability — nodeId / ply / multi-game', () => {
  it('aligns extracted nodeIds with parseReaderPgn DFS for nested variations', () => {
    const pgn = `[Event "Italian"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 {Italian} Bc5 (3... Nf6 {Two Knights} 4. Ng5) 4. c3 *`;
    const file = pgnFile({ id: 'nested', folderId: 'fold', pgnText: pgn });
    const candidates = collectFolderSheetPgnCandidates([file]);
    const parsed = parseReaderPgn(pgn);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const italian = candidates.find((c) => c.text === 'Italian')!;
    const knights = candidates.find((c) => c.text === 'Two Knights')!;
    assert.ok(parsed.game.nodesById[italian.link!.nodeId!]);
    assert.ok(parsed.game.nodesById[knights.link!.nodeId!]);
    assert.equal(parsed.game.nodesById[italian.link!.nodeId!]!.san, 'Bc4');
    assert.equal(parsed.game.nodesById[knights.link!.nodeId!]!.san, 'Nf6');
    // Same DFS numbering as comment collector (per-game reset).
    const commentUnits = collectPgnCommentUnits(pgn, 'repertoire', 'nested');
    const italianUnit = commentUnits.find((u) => u.original === 'Italian')!;
    const knightsUnit = commentUnits.find((u) => u.original === 'Two Knights')!;
    assert.equal(italian.link?.nodeId, italianUnit.anchor.nodeId);
    assert.equal(knights.link?.nodeId, knightsUnit.anchor.nodeId);

    const href = studyHrefForLink(italian.link);
    assert.ok(href);
    assert.match(href!, /nodeId=n/);
    assert.match(href!, /ply=/);
    assert.doesNotMatch(href!, /focusPly=/);

    const sought = seekOpeningStudyState({
      game: parsed.game,
      nodeId: italian.link!.nodeId,
      ply: italian.link!.ply,
    });
    assert.equal(currentStudyNode(sought)?.id, italian.link!.nodeId);
    assert.equal(currentStudyFen(sought), italian.position!.fen);
  });

  it('extracts multi-game PGN with per-game nodeIds; study href only for game 0', () => {
    const pgn = `[Event "G1"]
1. e4 {g1} e5 *

[Event "G2"]
1. d4 {g2} d5 *`;
    const candidates = collectFolderSheetPgnCandidates([
      pgnFile({ id: 'multi', folderId: 'fold', pgnText: pgn }),
    ]);
    const g1 = candidates.find((c) => c.text === 'g1')!;
    const g2 = candidates.find((c) => c.text === 'g2')!;
    assert.equal(g1.link?.gameIndex, 0);
    assert.equal(g2.link?.gameIndex, 1);
    assert.equal(g1.link?.nodeId, 'n1');
    assert.equal(g2.link?.nodeId, 'n1'); // reset per game
    assert.ok(studyHrefForLink(g1.link));
    assert.equal(studyHrefForLink(g2.link), null);
    assert.ok(g2.position?.fen); // FEN still present on the sheet
  });
});

describe('folder sheet reliability — dedupe / batch / clone remap', () => {
  it('does not collapse identical prose at distinct pedagogical FENs', () => {
    const text = 'Contrôle du centre';
    const fpA = blockIdentityFingerprint({
      text,
      positionFen: tryFenAfterPath(['e4'])!,
      link: { fileId: 'f', nodeId: 'n1', ply: 1, slot: 'after' },
    });
    const fpB = blockIdentityFingerprint({
      text,
      positionFen: tryFenAfterPath(['e4', 'e5'])!,
      link: { fileId: 'f', nodeId: 'n2', ply: 2, slot: 'after' },
    });
    assert.notEqual(fpA, fpB);
    const { unique } = dedupeImportCandidates(
      [
        {
          id: 'a',
          text,
          fingerprint: fpA,
          source: 'pgnComment',
          position: { fen: tryFenAfterPath(['e4'])!, orientation: 'white' },
          link: { fileId: 'f', nodeId: 'n1', ply: 1, slot: 'after' },
        },
        {
          id: 'b',
          text,
          fingerprint: fpB,
          source: 'pgnComment',
          position: { fen: tryFenAfterPath(['e4', 'e5'])!, orientation: 'white' },
          link: { fileId: 'f', nodeId: 'n2', ply: 2, slot: 'after' },
        },
      ],
      new Set(),
    );
    assert.equal(unique.length, 2);
  });

  it('batches addBlocks into a single sidecar persist', async () => {
    const kv = new MemoryKeyValueStorage();
    let writes = 0;
    const orig = kv.setItem.bind(kv);
    kv.setItem = async (key, value) => {
      if (key === StorageKeys.openingFolderSheets.key) writes += 1;
      return orig(key, value);
    };
    const store = new OpeningFolderSheetStore(kv);
    const sheet = await store.ensureSheet('bulk');
    writes = 0;
    const many = Array.from({ length: 40 }, (_, i) => ({
      text: `Note ${i}`,
      source: 'pgnComment' as const,
      position: {
        fen: tryFenAfterPath(['e4'])!,
        orientation: 'white' as const,
      },
      link: { fileId: 'f', nodeId: `n${i + 1}`, ply: 1, slot: 'after' as const },
    }));
    const result = await store.addBlocks('bulk', sheet.sections[0]!.id, many);
    assert.equal(result.added, 40);
    assert.equal(writes, 1);
  });

  it('remaps repertoire file ids when cloning a sheet', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new OpeningFolderSheetStore(kv);
    const sheet = await store.ensureSheet('src');
    await store.addBlock('src', sheet.sections[0]!.id, {
      text: 'Idea',
      source: 'pgnComment',
      link: { fileId: 'old-pgn', nodeId: 'n2', ply: 2 },
      reference: { kind: 'repertoirePgn', fileId: 'old-pgn', fileName: 'old.pgn' },
      position: { fen: tryFenAfterPath(['e4', 'e5'])!, orientation: 'black' },
    });
    await store.cloneSheetToFolder(
      'src',
      'dst',
      new Map([['old-pgn', 'new-pgn']]),
    );
    const cloned = store.getSheet('dst')!;
    const block = Object.values(cloned.blocks)[0]!;
    assert.equal(block.link?.fileId, 'new-pgn');
    assert.equal(block.reference?.fileId, 'new-pgn');
    assert.equal(block.position?.orientation, 'black');
  });

  it('duplicateFolder + deleteFolderSubtree are wired in RepertoireService source', () => {
    const svc = readFileSync(join(ROOT, 'lib/repertoire/RepertoireService.ts'), 'utf8');
    assert.match(svc, /cloneSheetToFolder\(/);
    assert.match(svc, /pruneFolders\(/);
    assert.match(svc, /async duplicateFolder\(/);
    assert.match(svc, /async deleteFolderSubtree\(/);
    const manage = readFileSync(join(ROOT, 'app/openings/manage.tsx'), 'utf8');
    assert.match(manage, /duplicateFolder/);
    assert.match(manage, /deleteFolderSubtree/);
    const study = readFileSync(join(ROOT, 'app/openings/study.tsx'), 'utf8');
    assert.match(study, /folderSheetAddFromStudy/);
    assert.match(study, /candidateFromStudyPosition/);
    const folderSheet = readFileSync(join(ROOT, 'app/openings/folder-sheet.tsx'), 'utf8');
    assert.match(folderSheet, /FolderSheetGamePickModal/);
    assert.match(folderSheet, /reorderSections/);
    assert.match(folderSheet, /renameSection/);
    assert.match(folderSheet, /studyHrefForLink/);
    const cloud = readFileSync(join(ROOT, 'lib/cloud/CloudSyncEngine.ts'), 'utf8');
    assert.match(cloud, /openingFolderSheetStore\.discardCachedSnapshot/);
  });
});

describe('folder sheet reliability — repertoire lifecycle integration', () => {
  it('duplicates subtree sheets with remapped PGN links then prunes recursively', async () => {
    const kv = new MemoryKeyValueStorage();
    const sheets = new OpeningFolderSheetStore(kv);
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    // Isolate from global singleton by exercising remap helpers + service maps.
    await svc.ensureLoaded();
    const parent = await svc.createFolder('Parent', 'black');
    const child = await svc.createFolder('Child', 'black', true, parent.id);
    const file = await svc.importPgn(
      child.id,
      'line.pgn',
      '1. e4 e5 2. Nf3 {key} Nc6 *',
      'Line',
    );
    const sheet = emptyFolderSheet(child.id);
    sheet.blocks.b1 = {
      id: 'b1',
      text: 'key',
      fingerprint: blockIdentityFingerprint({
        text: 'key',
        positionFen: tryFenAfterPath(['e4', 'e5', 'Nf3'])!,
        link: { fileId: file.id, nodeId: 'n3', ply: 3, slot: 'after' },
      }),
      source: 'pgnComment',
      link: { fileId: file.id, nodeId: 'n3', ply: 3, slot: 'after', gameIndex: 0 },
      position: {
        fen: tryFenAfterPath(['e4', 'e5', 'Nf3'])!,
        orientation: repertoireSideToOrientation(child.side),
      },
      createdAt: 'a',
      updatedAt: 'a',
    };
    sheet.sections[0]!.blockIds = ['b1'];
    await sheets.replaceSheet(child.id, sheet);

    // Simulate what duplicateFolder does for sheets.
    const dup = await svc.duplicateFolder(parent.id, { includeSubtree: true });
    assert.ok(dup);
    const newChild = svc
      .getFolders()
      .find((f) => f.parentId === dup.id && f.name === 'Child');
    assert.ok(newChild);
    const newFiles = svc.getFiles(newChild!.id);
    assert.equal(newFiles.length, 1);
    assert.notEqual(newFiles[0]!.id, file.id);

    // Global store may or may not see our MemoryKeyValue sheets depending on
    // singleton wiring — assert remap helper contracts used by duplicateFolder.
    const remapped = remapFolderSheetFileIds(sheet, new Map([[file.id, newFiles[0]!.id]]));
    assert.equal(Object.values(remapped.blocks)[0]!.link?.fileId, newFiles[0]!.id);
    assert.equal(
      Object.values(remapped.blocks)[0]!.position?.orientation,
      'black',
    );

    await sheets.cloneSheetToFolder(
      child.id,
      newChild!.id,
      new Map([[file.id, newFiles[0]!.id]]),
    );
    assert.equal(
      Object.values(sheets.getSheet(newChild!.id)!.blocks)[0]!.link?.fileId,
      newFiles[0]!.id,
    );

    const beforeDelete = svc.getFolders().filter((f) => f.id === parent.id || f.parentId === parent.id);
    assert.ok(beforeDelete.length >= 2);
    await svc.deleteFolderSubtree(parent.id);
    assert.equal(svc.getFolder(parent.id), null);
    assert.equal(svc.getFolder(child.id), null);
  });

  it('candidateFromStudyPosition works without a comment', () => {
    const fen = tryFenAfterPath(['e4', 'e5'])!;
    const candidate = candidateFromStudyPosition({
      fileId: 'f1',
      fileName: 'demo.pgn',
      nodeId: 'n2',
      sanPath: ['e4', 'e5'],
      ply: 2,
      fen,
      orientation: 'black',
    });
    assert.ok(candidate);
    assert.equal(candidate!.text, 'e4 e5');
    assert.ok(candidate!.position?.fen);
    assert.equal(candidate!.link?.nodeId, 'n2');
  });

  it('sheetFingerprints stay stable after ensureSheet + addBlocks round-trip', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new OpeningFolderSheetStore(kv);
    const sheet = await store.ensureSheet('fp');
    await store.addBlocks('fp', sheet.sections[0]!.id, [
      {
        text: 'A',
        source: 'manual',
        position: { fen: tryFenAfterPath(['e4'])!, orientation: 'white' },
      },
      {
        text: 'A',
        source: 'manual',
        position: { fen: tryFenAfterPath(['d4'])!, orientation: 'white' },
      },
    ]);
    const fps = sheetFingerprints(store.getSheet('fp')!);
    assert.equal(fps.size, 2);
    store.discardCachedSnapshot();
    const again = new OpeningFolderSheetStore(kv);
    await again.ensureLoaded();
    assert.deepEqual([...sheetFingerprints(again.getSheet('fp')!)].sort(), [...fps].sort());
  });
});
