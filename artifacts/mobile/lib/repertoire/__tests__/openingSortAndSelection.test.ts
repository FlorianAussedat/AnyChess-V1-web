/**
 * PR02 — sortIndex, auto-sort modes, reorder, multi-select pruning, migration.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import type { RepertoireStorage } from '../storage/RepertoireStorage.ts';
import {
  emptyRepertoireStore,
  type RepertoireStoreSnapshot,
} from '../storage/types.ts';
import { RepertoireService } from '../RepertoireService.ts';
import {
  flattenOpeningTree,
  migrateOpeningHierarchy,
} from '../folderTree.ts';
import {
  compareFoldersByMode,
  ensureFolderSortIndices,
  sortFiles,
  sortFolders,
} from '../openingSort.ts';
import { openingFolderBreadcrumb } from '../openingBreadcrumb.ts';
import {
  pruneFileSelectionCoveredByFolders,
  pruneNestedFolderSelection,
} from '../openingSelection.ts';

const PGN = '1. e4 e5 2. Nf3 Nc6 *';

function memoryStorage(): RepertoireStorage & { peek(): RepertoireStoreSnapshot } {
  let snap = emptyRepertoireStore();
  return {
    async load() {
      return migrateOpeningHierarchy(structuredClone(snap)).snapshot;
    },
    async save(next) {
      snap = structuredClone(next);
    },
    async clear() {
      snap = emptyRepertoireStore();
    },
    peek() {
      return snap;
    },
  };
}

async function service() {
  const storage = memoryStorage();
  const svc = new RepertoireService(storage);
  await svc.ensureLoaded();
  return { svc, storage };
}

describe('opening library sort & selection (PR02)', () => {
  it('assigns sortIndex on create and reorders siblings', async () => {
    const { svc } = await service();
    const a = await svc.createFolder('Alpha', 'white');
    const b = await svc.createFolder('Beta', 'white');
    const c = await svc.createFolder('Gamma', 'white');
    assert.equal(a.sortIndex, 0);
    assert.equal(b.sortIndex, 1);
    assert.equal(c.sortIndex, 2);
    await svc.reorderFolder(c.id, 'up');
    const folders = svc.getFolders('manual').filter((f) => f.side === 'white' && !f.parentId);
    assert.deepEqual(
      folders.map((f) => f.name),
      ['Alpha', 'Gamma', 'Beta'],
    );
    await svc.reorderFolder(a.id, 'down');
    const again = svc.getFolders('manual').filter((f) => f.side === 'white' && !f.parentId);
    assert.deepEqual(
      again.map((f) => f.name),
      ['Gamma', 'Alpha', 'Beta'],
    );
  });

  it('auto-sort by name does not clear stored sortIndex', async () => {
    const { svc } = await service();
    const zebra = await svc.createFolder('Zebra', 'black');
    const apple = await svc.createFolder('Apple', 'black');
    assert.ok(typeof zebra.sortIndex === 'number');
    assert.ok(typeof apple.sortIndex === 'number');
    const byName = svc.getFolders('name-asc').filter((f) => f.side === 'black' && !f.parentId);
    assert.deepEqual(
      byName.map((f) => f.name),
      ['Apple', 'Zebra'],
    );
    const manual = svc.getFolders('manual').filter((f) => f.side === 'black' && !f.parentId);
    assert.deepEqual(
      manual.map((f) => f.name),
      ['Zebra', 'Apple'],
    );
    assert.equal(svc.getFolder(zebra.id)!.sortIndex, zebra.sortIndex);
  });

  it('reorders studies in a folder and keeps id/PGN', async () => {
    const { svc } = await service();
    const folder = await svc.createFolder('Lines', 'white');
    const first = await svc.importPgn(folder.id, 'a.pgn', PGN, 'First');
    const second = await svc.importPgn(folder.id, 'b.pgn', '1. d4 d5 *', 'Second');
    assert.equal(first.sortIndex, 0);
    assert.equal(second.sortIndex, 1);
    await svc.reorderPgn(second.id, 'up');
    const files = svc.getFiles(folder.id, 'manual');
    assert.deepEqual(
      files.map((f) => f.displayName),
      ['Second', 'First'],
    );
    assert.equal(svc.getFile(first.id)!.pgnText, PGN);
    assert.equal(svc.getFile(first.id)!.id, first.id);
  });

  it('prevents cycles and refuses opposite-color folder destinations', async () => {
    const { svc } = await service();
    const white = await svc.createFolder('1.e4', 'white');
    const child = await svc.createFolder('Italienne', 'white', true, white.id);
    const sibling = await svc.createFolder('Française', 'white');
    const black = await svc.createFolder('Contre e4', 'black');
    await assert.rejects(() => svc.moveFolder(white.id, child.id));
    await assert.rejects(() => svc.moveFolders([child.id], black.id));
    await svc.moveFolders([child.id], sibling.id);
    assert.equal(svc.getFolder(child.id)!.side, 'white');
    assert.equal(svc.getFolder(child.id)!.parentId, sibling.id);
  });

  it('creates a line in a folder and moves it to root via unfiled', async () => {
    const { svc } = await service();
    const folder = await svc.createFolder('Nest', 'white');
    const file = await svc.importPgn(folder.id, 'line.pgn', PGN, 'Main');
    assert.equal(file.folderId, folder.id);
    const unfiled = svc.getFolders().find((f) => f.systemKey === 'unfiled')!;
    const moved = await svc.movePgn(file.id, unfiled.id);
    assert.equal(moved.id, file.id);
    assert.equal(moved.folderId, unfiled.id);
    assert.equal(moved.pgnText, PGN);
  });

  it('prunes nested folder and covered file selections', () => {
    const folders = [
      { id: 'a', parentId: null },
      { id: 'b', parentId: 'a' },
      { id: 'c', parentId: 'b' },
    ];
    assert.deepEqual(pruneNestedFolderSelection(folders, ['a', 'b', 'c']), ['a']);
    const files = [
      { id: 'f1', folderId: 'b' },
      { id: 'f2', folderId: 'x' },
    ];
    assert.deepEqual(
      pruneFileSelectionCoveredByFolders(folders, files, ['a'], ['f1', 'f2']),
      ['f2'],
    );
  });

  it('builds a breadcrumb from root to current', () => {
    const crumbs = openingFolderBreadcrumb(
      [
        { id: 'root', name: '1.e4', parentId: null },
        { id: 'child', name: 'Italienne', parentId: 'root' },
        { id: 'leaf', name: 'Piano', parentId: 'child' },
      ],
      'leaf',
    );
    assert.deepEqual(
      crumbs.map((c) => c.name),
      ['1.e4', 'Italienne', 'Piano'],
    );
    assert.equal(crumbs[2]!.current, true);
  });

  it('migrates missing sortIndex idempotently without changing ids or PGN', () => {
    const legacy: {
      version: 2;
      folders: Array<{
        id: string;
        name: string;
        parentId: string | null;
        side: 'white';
        createdAt: string;
        updatedAt: string;
        sortIndex?: number;
      }>;
      files: Array<{
        id: string;
        folderId: string;
        filename: string;
        displayName: string;
        importedAt: string;
        pgnText: string;
      }>;
    } = {
      version: 2 as const,
      folders: [
        {
          id: 'f1',
          name: 'Beta',
          parentId: null,
          side: 'white' as const,
          createdAt: '2026-01-02T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
        {
          id: 'f2',
          name: 'Alpha',
          parentId: null,
          side: 'white' as const,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'f1',
          filename: 'z.pgn',
          displayName: 'Zulu',
          importedAt: '2026-01-01T00:00:00.000Z',
          pgnText: PGN,
        },
        {
          id: 'p2',
          folderId: 'f1',
          filename: 'a.pgn',
          displayName: 'Alpha line',
          importedAt: '2026-01-02T00:00:00.000Z',
          pgnText: '1. d4 *',
        },
      ],
    };
    const once = migrateOpeningHierarchy(legacy);
    assert.equal(once.changed, true);
    assert.equal(once.snapshot.files.length, 2);
    assert.equal(once.snapshot.files[0]!.id, 'p1');
    assert.equal(once.snapshot.files[0]!.pgnText, PGN);
    assert.ok(typeof once.snapshot.folders[0]!.sortIndex === 'number');
    const twice = migrateOpeningHierarchy(once.snapshot);
    assert.equal(twice.changed, false);
    assert.deepEqual(
      twice.snapshot.folders.map((f) => f.id),
      once.snapshot.folders.map((f) => f.id),
    );
  });

  it('persists reorder offline and merges without losing sortIndex winner', async () => {
    const kv = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(kv);
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    const a = await svc.createFolder('A', 'white');
    const b = await svc.createFolder('B', 'white');
    await svc.reorderFolder(b.id, 'up');
    const localRaw = await kv.getItem(StorageKeys.repertoires.key);
    assert.ok(localRaw);
    const local = JSON.parse(localRaw!) as RepertoireStoreSnapshot;
    const ordered = local.folders
      .filter((f) => f.side === 'white' && !f.parentId && !f.systemKey)
      .sort((x, y) => (x.sortIndex ?? 0) - (y.sortIndex ?? 0));
    assert.deepEqual(
      ordered.map((f) => f.name),
      ['B', 'A'],
    );

    const remote = {
      version: 2,
      folders: [
        {
          ...a,
          sortIndex: 0,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
        {
          ...b,
          sortIndex: 1,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      ],
      files: [],
    };
    const merged = JSON.parse(
      mergeDocumentPayload(
        StorageKeys.repertoires.key,
        localRaw!,
        JSON.stringify(remote),
      ) ?? '{}',
    ) as RepertoireStoreSnapshot;
    const white = merged.folders
      .filter((f) => f.side === 'white' && !f.parentId && !f.systemKey)
      .sort((x, y) => compareFoldersByMode(x, y, 'manual'));
    assert.deepEqual(
      white.map((f) => f.name),
      ['B', 'A'],
    );
  });

  it('shows subtree line counts on flattened folders', async () => {
    const { svc } = await service();
    const root = await svc.createFolder('Root', 'white');
    const child = await svc.createFolder('Child', 'white', true, root.id);
    await svc.importPgn(child.id, 'a.pgn', PGN);
    await svc.importPgn(root.id, 'b.pgn', '1. d4 d5 *');
    const rows = flattenOpeningTree(
      svc.getFolders(),
      svc.getAllFiles(),
      [root],
      new Set([root.id]),
      'manual',
    );
    const folderRow = rows.find((r) => r.kind === 'folder' && r.folder.id === root.id);
    assert.ok(folderRow && folderRow.kind === 'folder');
    assert.equal(folderRow.subtreeFileCount, 2);
    assert.ok(folderRow.subtreeLineCount >= 2);
  });

  it('ensureFolderSortIndices is stable for already-indexed siblings', () => {
    const folders = [
      { id: '1', name: 'B', parentId: null, side: 'white' as const, sortIndex: 1 },
      { id: '2', name: 'A', parentId: null, side: 'white' as const, sortIndex: 0 },
    ];
    const result = ensureFolderSortIndices(folders);
    assert.equal(result.changed, false);
    assert.deepEqual(
      sortFolders(result.folders, 'manual').map((f) => f.name),
      ['A', 'B'],
    );
    assert.deepEqual(
      sortFolders(result.folders, 'name-desc').map((f) => f.name),
      ['B', 'A'],
    );
    assert.deepEqual(
      sortFiles(
        [
          { id: 'x', folderId: '1', filename: 'b.pgn', sortIndex: 1 },
          { id: 'y', folderId: '1', filename: 'a.pgn', sortIndex: 0 },
        ],
        'name-asc',
      ).map((f) => f.filename),
      ['a.pgn', 'b.pgn'],
    );
  });
});
