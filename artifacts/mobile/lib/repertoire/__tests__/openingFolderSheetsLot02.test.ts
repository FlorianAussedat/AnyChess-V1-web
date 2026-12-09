/**
 * Lot 02 — pedagogical folder sheets: model, persistence, import, lifecycle.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../../cloud/syncableKeys.ts';
import { isOpeningsCorpusStorageKey } from '../../openingsSqlite/openingsCorpus.ts';
import {
  emptyFolderSheet,
  emptyOpeningFolderSheets,
  exportFolderSheetPlainText,
  folderSheetPreviewLines,
  folderSheetTombstone,
  markBrokenFileLinks,
  sheetHasContent,
  validateOpeningFolderSheets,
  visibleFolderSheetSections,
} from '../openingFolderSheet.ts';
import { OpeningFolderSheetStore } from '../OpeningFolderSheetStore.ts';
import {
  candidatesFromPlainText,
  collectFolderSheetPgnCandidates,
  dedupeImportCandidates,
  candidateFromManualFen,
} from '../folderSheetImport.ts';
import type { StoredPgnFile } from '../storage/types.ts';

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

describe('opening folder sheets model', () => {
  it('validates snapshot and hides empty sections', () => {
    const sheet = emptyFolderSheet('folder_a', '2026-12-06T00:00:00.000Z');
    assert.equal(sheetHasContent(sheet), false);
    assert.equal(visibleFolderSheetSections(sheet).length, 0);

    const stamp = '2026-12-06T00:00:00.000Z';
    sheet.blocks.b1 = {
      id: 'b1',
      text: 'Contre 1.e4, viser le centre avec ...d5.',
      fingerprint: 'x',
      source: 'manual',
      createdAt: stamp,
      updatedAt: stamp,
    };
    sheet.sections[0]!.blockIds = ['b1'];
    assert.equal(sheetHasContent(sheet), true);
    assert.equal(visibleFolderSheetSections(sheet).length, 1);
    assert.equal(folderSheetPreviewLines(sheet)[0]?.text.includes('centre'), true);

    const snap = validateOpeningFolderSheets({
      version: 1,
      sheets: { folder_a: sheet },
    });
    assert.ok(snap);
    assert.equal(snap!.sheets.folder_a?.blocks.b1?.text.includes('d5'), true);
  });

  it('keeps pedagogical position when source file link breaks', () => {
    const sheet = emptyFolderSheet('folder_a');
    sheet.blocks.b1 = {
      id: 'b1',
      text: 'Position clé après 3...c5',
      fingerprint: 'y',
      source: 'pgnComment',
      link: { fileId: 'gone', nodeId: 'n3', sanPath: ['e4', 'e5', 'Nf3'] },
      position: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
        orientation: 'black',
      },
      createdAt: 'a',
      updatedAt: 'a',
    };
    sheet.sections[0]!.blockIds = ['b1'];
    const next = markBrokenFileLinks(sheet, new Set(['gone']));
    assert.equal(next.blocks.b1?.link?.sourceMissing, true);
    assert.ok(next.blocks.b1?.position?.fen);
  });
});

describe('OpeningFolderSheetStore', () => {
  it('persists offline, survives rename of folder id key, and clones', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new OpeningFolderSheetStore(kv);
    await store.ensureSheet('folder_parent');
    await store.addBlock('folder_parent', store.getSheet('folder_parent')!.sections[0]!.id, {
      text: 'Idée: pression sur d4',
      source: 'manual',
    });
    store.discardCachedSnapshot();
    const reloaded = new OpeningFolderSheetStore(kv);
    await reloaded.ensureLoaded();
    assert.equal(sheetHasContent(reloaded.getSheet('folder_parent')), true);

    // Rename/move: same folder id → sheet stays.
    assert.ok(reloaded.getSheet('folder_parent'));

    const child = await reloaded.ensureSheet('folder_child');
    assert.notEqual(child.folderId, 'folder_parent');
    assert.equal(sheetHasContent(reloaded.getSheet('folder_child')), false);

    await reloaded.cloneSheetToFolder('folder_parent', 'folder_copy');
    assert.equal(sheetHasContent(reloaded.getSheet('folder_copy')), true);
    assert.notEqual(
      reloaded.getSheet('folder_copy')!.sections[0]!.id,
      reloaded.getSheet('folder_parent')!.sections[0]!.id,
    );

    await reloaded.pruneFolder('folder_parent');
    assert.equal(reloaded.getSheet('folder_parent'), null);
    const raw = JSON.parse((await kv.getItem(StorageKeys.openingFolderSheets.key))!);
    assert.ok(raw.syncDeletedIds.includes(folderSheetTombstone('folder_parent')));
  });

  it('dedupes imports and never requires PGN mutation', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new OpeningFolderSheetStore(kv);
    const sheet = await store.ensureSheet('fold');
    const sectionId = sheet.sections[0]!.id;
    const pasted = candidatesFromPlainText('Plan A\n\nPlan A\n\nPlan B', 'textImport');
    const { unique } = dedupeImportCandidates(pasted, new Set());
    assert.equal(unique.length, 2);
    const result = await store.addBlocks(
      'fold',
      sectionId,
      unique.map((c) => ({ text: c.text, source: c.source })),
    );
    assert.equal(result.added, 2);
    const again = await store.addBlocks('fold', sectionId, [
      { text: 'Plan A', source: 'textImport' },
    ]);
    assert.equal(again.added, 0);
    assert.equal(again.skipped, 1);
  });
});

describe('PGN comment extraction', () => {
  it('extracts nested variation comments with FEN and preserves originals', () => {
    const file = pgnFile({
      id: 'f1',
      folderId: 'fold',
      pgnText: `[Event "Italian"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 {Italian Game} Bc5 (3... Nf6 {Two Knights} 4. Ng5) 4. c3 *`,
    });
    const candidates = collectFolderSheetPgnCandidates([file]);
    assert.ok(candidates.length >= 2);
    const italian = candidates.find((c) => c.text.includes('Italian Game'));
    const knights = candidates.find((c) => c.text.includes('Two Knights'));
    assert.ok(italian);
    assert.ok(knights);
    assert.equal(italian!.text, 'Italian Game');
    assert.equal(knights!.text, 'Two Knights');
    assert.ok(italian!.link?.fileId === 'f1');
    assert.ok(italian!.position?.fen);
    assert.ok(knights!.link?.sanPath?.includes('Nf6'));
  });

  it('accepts custom FEN with black orientation', () => {
    const fen =
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    const candidate = candidateFromManualFen(fen, 'Après 2.Cf3', 'black');
    assert.ok(candidate);
    assert.equal(candidate!.position?.orientation, 'black');
    assert.equal(candidate!.position?.fen.split(' ')[1], 'b');
  });
});

describe('sync + corpus wiring', () => {
  it('registers folder sheets as syncable corpus document', () => {
    assert.ok(SYNCABLE_STORAGE_KEYS.includes(StorageKeys.openingFolderSheets.key));
    assert.equal(isOpeningsCorpusStorageKey(StorageKeys.openingFolderSheets.key), true);
    // Lot 11 added community download journals → 24 syncable corpus keys.
    assert.equal(SYNCABLE_STORAGE_KEYS.length, 24);
  });

  it('merges with folder tombstones LWW', () => {
    const local = {
      version: 1,
      sheets: {
        a: {
          ...emptyFolderSheet('a', '2026-01-01T00:00:00.000Z'),
          updatedAt: '2026-01-02T00:00:00.000Z',
          blocks: {
            b: {
              id: 'b',
              text: 'local',
              fingerprint: '1',
              source: 'manual',
              createdAt: 'x',
              updatedAt: 'y',
            },
          },
          sections: [
            {
              id: 's',
              kind: 'presentation',
              blockIds: ['b'],
            },
          ],
        },
      },
      syncDeletedIds: [],
    };
    const remote = {
      version: 1,
      sheets: {
        a: emptyFolderSheet('a', '2026-01-01T00:00:00.000Z'),
        b: emptyFolderSheet('b', '2026-01-01T00:00:00.000Z'),
      },
      syncDeletedIds: [folderSheetTombstone('a')],
    };
    const merged = JSON.parse(
      mergeDocumentPayload(
        StorageKeys.openingFolderSheets.key,
        JSON.stringify(local),
        JSON.stringify(remote),
      )!,
    );
    assert.equal(merged.sheets.a, undefined);
    assert.ok(merged.sheets.b);
    assert.ok(merged.syncDeletedIds.includes(folderSheetTombstone('a')));
  });

  it('exports plain text without altering source markers', () => {
    const sheet = emptyFolderSheet('fold');
    sheet.blocks.b1 = {
      id: 'b1',
      text: '**Plans**\n- poussée f5',
      fingerprint: 'z',
      source: 'manual',
      createdAt: 'a',
      updatedAt: 'a',
    };
    sheet.sections[0]!.blockIds = ['b1'];
    const text = exportFolderSheetPlainText(sheet, 'Sicilienne', (kind) => kind);
    assert.match(text, /folderId: fold/);
    assert.match(text, /poussée f5/);
    assert.equal(emptyOpeningFolderSheets().version, 1);
  });
});
