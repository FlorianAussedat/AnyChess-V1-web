/**
 * PR #149 hardening: atomic bulk move, DnD indices, FolderPick targets, sync LWW.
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
import { migrateOpeningHierarchy } from '../folderTree.ts';
import {
  blockedFolderMoveTargets,
  isValidFolderMoveDestination,
  planOpeningSelectionMove,
} from '../openingBulkMove.ts';
import { listReviewPoolEntries } from '../pickReviewLine.ts';

const PGN = '1. e4 e5 2. Nf3 Nc6 *';

function memoryStorage(): RepertoireStorage & {
  peek(): RepertoireStoreSnapshot;
  failNextSave: boolean;
} {
  let snap = emptyRepertoireStore();
  return {
    failNextSave: false,
    async load() {
      return migrateOpeningHierarchy(structuredClone(snap)).snapshot;
    },
    async save(next) {
      if (this.failNextSave) {
        this.failNextSave = false;
        throw new Error('persist-failed');
      }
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

async function service(storage = memoryStorage()) {
  const svc = new RepertoireService(storage);
  await svc.ensureLoaded();
  return { svc, storage };
}

describe('PR02 hardening — atomic move, DnD, sync', () => {
  it('reorders to an absolute index and persists sortIndex', async () => {
    const { svc, storage } = await service();
    const a = await svc.createFolder('A', 'white');
    const b = await svc.createFolder('B', 'white');
    const c = await svc.createFolder('C', 'white');
    await svc.reorderFolderToIndex(c.id, 0);
    const names = svc
      .getFolders('manual')
      .filter((f) => f.side === 'white' && !f.parentId)
      .map((f) => f.name);
    assert.deepEqual(names, ['C', 'A', 'B']);
    const persisted = storage.peek();
    const cRow = persisted.folders.find((f) => f.id === c.id)!;
    assert.equal(cRow.sortIndex, 0);
    assert.equal(persisted.folders.find((f) => f.id === a.id)!.sortIndex, 1);
    assert.equal(persisted.folders.find((f) => f.id === b.id)!.sortIndex, 2);
  });

  it('keeps manual sortIndex after display sort name-asc', async () => {
    const { svc } = await service();
    await svc.createFolder('Zebra', 'black');
    await svc.createFolder('Apple', 'black');
    const manualBefore = svc
      .getFolders('manual')
      .filter((f) => f.side === 'black' && !f.parentId)
      .map((f) => ({ name: f.name, sortIndex: f.sortIndex }));
    const named = svc
      .getFolders('name-asc')
      .filter((f) => f.side === 'black' && !f.parentId)
      .map((f) => f.name);
    assert.deepEqual(named, ['Apple', 'Zebra']);
    const manualAfter = svc
      .getFolders('manual')
      .filter((f) => f.side === 'black' && !f.parentId)
      .map((f) => ({ name: f.name, sortIndex: f.sortIndex }));
    assert.deepEqual(manualAfter, manualBefore);
  });

  it('moves mixed folders+files atomically', async () => {
    const { svc } = await service();
    const white = await svc.createFolder('1.e4', 'white');
    const nest = await svc.createFolder('Italienne', 'white', true, white.id);
    const other = await svc.createFolder('Autre', 'white');
    const dest = await svc.createFolder('Cible', 'white');
    const inNest = await svc.importPgn(nest.id, 'n.pgn', PGN, 'Nested');
    const loose = await svc.importPgn(other.id, 'o.pgn', '1. d4 *', 'Loose');
    await svc.moveSelection(
      [nest.id, other.id],
      [inNest.id, loose.id],
      { kind: 'folder', folderId: dest.id },
    );
    assert.equal(svc.getFolder(nest.id)!.parentId, dest.id);
    assert.equal(svc.getFolder(other.id)!.parentId, dest.id);
    // Studies under selected folders are not double-moved.
    assert.equal(svc.getFile(inNest.id)!.folderId, nest.id);
    assert.equal(svc.getFile(loose.id)!.folderId, other.id);
  });

  it('rolls back memory when persistence fails mid atomic move', async () => {
    const storage = memoryStorage();
    const { svc } = await service(storage);
    const a = await svc.createFolder('A', 'white');
    const b = await svc.createFolder('B', 'white');
    const dest = await svc.createFolder('Dest', 'white');
    const file = await svc.importPgn(a.id, 'x.pgn', PGN);
    const snapshotBefore = structuredClone(storage.peek());
    storage.failNextSave = true;
    await assert.rejects(
      () =>
        svc.moveSelection([b.id], [file.id], {
          kind: 'folder',
          folderId: dest.id,
        }),
      /persist-failed/,
    );
    assert.equal(svc.getFolder(b.id)!.parentId, null);
    assert.equal(svc.getFile(file.id)!.folderId, a.id);
    assert.deepEqual(
      storage.peek().folders.map((f) => f.id).sort(),
      snapshotBefore.folders.map((f) => f.id).sort(),
    );
  });

  it('blocks all invalid destinations for multi-branch folder selection', () => {
    const folders = [
      { id: 'w1', parentId: null, side: 'white' as const },
      { id: 'w1a', parentId: 'w1', side: 'white' as const },
      { id: 'w2', parentId: null, side: 'white' as const },
      { id: 'b1', parentId: null, side: 'black' as const },
      { id: 'b1a', parentId: 'b1', side: 'black' as const },
    ];
    const moving = ['w1a', 'w2'];
    const { blockedIds, allowedSide } = blockedFolderMoveTargets(folders, moving);
    assert.equal(allowedSide, 'white');
    assert.ok(blockedIds.has('w1a'));
    assert.ok(blockedIds.has('w2'));
    assert.ok(blockedIds.has('b1'));
    assert.ok(blockedIds.has('b1a'));
    assert.equal(isValidFolderMoveDestination(folders, moving, 'w1'), true);
    assert.equal(isValidFolderMoveDestination(folders, moving, 'b1'), false);
    assert.equal(isValidFolderMoveDestination(folders, moving, 'w1a'), false);
  });

  it('does not resurrect deleted folders and drops orphan parents', () => {
    const local = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'keep',
          name: 'Keep',
          side: 'white',
          parentId: null,
          sortIndex: 0,
          updatedAt: '2026-05-01T00:00:00.000Z',
        },
      ],
      files: [],
      syncDeletedIds: ['gone'],
    });
    const remote = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'gone',
          name: 'Gone',
          side: 'white',
          parentId: null,
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
        {
          id: 'orphan-child',
          name: 'Child',
          side: 'white',
          parentId: 'missing-parent',
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'f1',
          folderId: 'missing-parent',
          filename: 'a.pgn',
          pgnText: PGN,
        },
      ],
      syncDeletedIds: [],
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, local, remote) ?? '{}',
    ) as RepertoireStoreSnapshot;
    assert.equal(merged.folders.some((f) => f.id === 'gone'), false);
    assert.ok(merged.syncDeletedIds?.includes('gone'));
    const child = merged.folders.find((f) => f.id === 'orphan-child');
    assert.equal(child?.parentId, null);
    assert.equal(
      merged.files.find((f) => f.id === 'f1')?.folderId,
      'folder_system_unfiled',
    );
  });

  it('preserves sortIndex when a newer 0.0.7-shaped rename omits it', () => {
    const local = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'f1',
          name: 'Old',
          side: 'white',
          parentId: null,
          sortIndex: 7,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'f1',
          filename: 'a.pgn',
          pgnText: PGN,
          sortIndex: 3,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const remote = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'f1',
          name: 'Renamed on Stable',
          side: 'white',
          parentId: null,
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'f1',
          filename: 'a.pgn',
          pgnText: PGN,
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ],
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, local, remote) ?? '{}',
    ) as RepertoireStoreSnapshot;
    assert.equal(merged.folders[0]!.name, 'Renamed on Stable');
    assert.equal(merged.folders[0]!.sortIndex, 7);
    assert.equal(merged.files.find((f) => f.id === 'p1')!.sortIndex, 3);
  });

  it('concurrent reorder: newer updatedAt wins sortIndex (LWW)', () => {
    const deviceA = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'x',
          name: 'X',
          side: 'white',
          parentId: null,
          sortIndex: 0,
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
        {
          id: 'y',
          name: 'Y',
          side: 'white',
          parentId: null,
          sortIndex: 1,
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
      files: [],
    });
    const deviceB = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'x',
          name: 'X',
          side: 'white',
          parentId: null,
          sortIndex: 1,
          updatedAt: '2026-03-02T00:00:00.000Z',
        },
        {
          id: 'y',
          name: 'Y',
          side: 'white',
          parentId: null,
          sortIndex: 0,
          updatedAt: '2026-03-02T00:00:00.000Z',
        },
      ],
      files: [],
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, deviceA, deviceB) ?? '{}',
    ) as RepertoireStoreSnapshot;
    assert.equal(merged.folders.find((f) => f.id === 'x')!.sortIndex, 1);
    assert.equal(merged.folders.find((f) => f.id === 'y')!.sortIndex, 0);
  });

  it('move on one device and rename on another converge without orphaning', () => {
    const moved = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'root',
          name: 'Root',
          side: 'white',
          parentId: null,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'child',
          name: 'Child',
          side: 'white',
          parentId: 'root',
          updatedAt: '2026-04-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'child',
          filename: 'a.pgn',
          pgnText: PGN,
          updatedAt: '2026-04-01T00:00:00.000Z',
        },
      ],
    });
    const renamed = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'root',
          name: 'Root',
          side: 'white',
          parentId: null,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'child',
          name: 'Renamed',
          side: 'white',
          parentId: null,
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'child',
          filename: 'a.pgn',
          pgnText: PGN,
          displayName: 'Line',
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, moved, renamed) ?? '{}',
    ) as RepertoireStoreSnapshot;
    const child = merged.folders.find((f) => f.id === 'child')!;
    assert.equal(child.parentId, 'root');
    assert.equal(child.name, 'Child');
    assert.equal(merged.files[0]!.folderId, 'child');
    assert.equal(merged.files[0]!.pgnText, PGN);
  });

  it('migration is idempotent, deterministic, and stable on large trees', () => {
    const folders: Array<{
      id: string;
      name: string;
      parentId: string | null;
      side: 'white';
      createdAt: string;
      updatedAt: string;
      sortIndex?: number;
    }> = [];
    const files: Array<{
      id: string;
      folderId: string;
      filename: string;
      pgnText: string;
      importedAt: string;
    }> = [];
    for (let i = 0; i < 40; i += 1) {
      folders.push({
        id: `f${i}`,
        name: `Folder ${String(i).padStart(2, '0')}`,
        parentId: i === 0 ? null : `f${Math.floor((i - 1) / 3)}`,
        side: 'white' as const,
        createdAt: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
        updatedAt: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      });
      files.push({
        id: `p${i}`,
        folderId: `f${i}`,
        filename: `f${i}.pgn`,
        pgnText: PGN,
        importedAt: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      });
    }
    const once = migrateOpeningHierarchy({ version: 2, folders, files });
    assert.equal(once.changed, true);
    const twice = migrateOpeningHierarchy(once.snapshot);
    assert.equal(twice.changed, false);
    assert.equal(twice.snapshot.folders.length, 40);
    assert.equal(twice.snapshot.files.length, 40);
    assert.ok(twice.snapshot.folders.every((f) => typeof f.sortIndex === 'number'));
    assert.deepEqual(
      twice.snapshot.files.map((f) => f.id),
      once.snapshot.files.map((f) => f.id),
    );
  });

  it('planOpeningSelectionMove fails closed without mutating caller snapshot', () => {
    const snap: RepertoireStoreSnapshot = {
      version: 2,
      folders: [
        {
          id: 'a',
          name: 'A',
          side: 'white',
          parentId: null,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'b',
          name: 'B',
          side: 'white',
          parentId: 'a',
          createdAt: '',
          updatedAt: '',
        },
      ],
      files: [],
    };
    const clone = structuredClone(snap);
    const planned = planOpeningSelectionMove(snap, ['a'], [], {
      kind: 'folder',
      folderId: 'b',
    });
    assert.equal(planned.ok, false);
    assert.deepEqual(snap, clone);
  });

  it('review pool still sees every study after folder moves', async () => {
    const { svc, storage } = await service();
    const root = await svc.createFolder('Root', 'black');
    const child = await svc.createFolder('Child', 'black', true, root.id);
    const deep = await svc.createFolder('Deep', 'black', true, child.id);
    const rootFile = await svc.importPgn(root.id, 'r.pgn', PGN);
    const deepFile = await svc.importPgn(deep.id, 'd.pgn', '1. c4 c5 *');
    assert.equal(listReviewPoolEntries(svc.getFolders(), svc.getAllFiles()).length, 0);
    await svc.setFileEnabled(rootFile.id, true);
    await svc.setFileEnabled(deepFile.id, true);
    assert.equal(listReviewPoolEntries(svc.getFolders(), svc.getAllFiles()).length, 2);
    const moved = await svc.createFolder('Moved', 'black');
    await svc.moveFolder(deep.id, moved.id);
    const reopened = new RepertoireService(storage);
    await reopened.ensureLoaded();
    const entries = listReviewPoolEntries(reopened.getFolders(), reopened.getAllFiles());
    assert.equal(entries.length, 2);
    assert.equal(reopened.getFile(deepFile.id)?.folderId, deep.id);
    assert.equal(reopened.getFile(deepFile.id)?.pgnText, '1. c4 c5 *');
  });

  it('full 0.0.8 → 0.0.7 → 0.0.8 sync cycle recovers sortIndex in the merge result', () => {
    // 1) 0.0.8 ranked folders and synced to "server"
    let server = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'f1',
          name: 'Alpha',
          side: 'white',
          parentId: null,
          sortIndex: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'f2',
          name: 'Beta',
          side: 'white',
          parentId: null,
          sortIndex: 0,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'f1',
          filename: 'a.pgn',
          pgnText: PGN,
          sortIndex: 2,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    // 2–4) 0.0.7 loads, renames (strips sortIndex from its typed write), uploads
    const from07 = JSON.parse(server) as RepertoireStoreSnapshot;
    const uploaded07 = {
      version: 2,
      folders: from07.folders.map((folder) => ({
        id: folder.id,
        name: folder.id === 'f1' ? 'Alpha renamed' : folder.name,
        side: folder.side,
        parentId: folder.parentId ?? null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
      })),
      files: from07.files.map((file) => ({
        id: file.id,
        folderId: file.folderId,
        filename: file.filename,
        pgnText: file.pgnText,
        updatedAt: '2026-02-01T00:00:00.000Z',
      })),
    };
    server = JSON.stringify(uploaded07);
    // Remote document no longer carries sortIndex (0.0.7 wipe on server).
    assert.equal(
      typeof (JSON.parse(server) as RepertoireStoreSnapshot).folders[0]!.sortIndex,
      'undefined',
    );

    // 5) 0.0.8 still has local ranked copy and merges with remote rename
    const local08 = JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'f1',
          name: 'Alpha',
          side: 'white',
          parentId: null,
          sortIndex: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'f2',
          name: 'Beta',
          side: 'white',
          parentId: null,
          sortIndex: 0,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'p1',
          folderId: 'f1',
          filename: 'a.pgn',
          pgnText: PGN,
          sortIndex: 2,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, local08, server) ?? '{}',
    ) as RepertoireStoreSnapshot;
    assert.equal(merged.folders.find((f) => f.id === 'f1')!.name, 'Alpha renamed');
    assert.equal(merged.folders.find((f) => f.id === 'f1')!.sortIndex, 1);
    assert.equal(merged.folders.find((f) => f.id === 'f2')!.sortIndex, 0);
    assert.equal(merged.files.find((f) => f.id === 'p1')!.sortIndex, 2);

    // After 0.0.8 pushes the merge, a fresh 0.0.8 device recovers indices from server.
    const pushed = JSON.stringify(merged);
    const fresh = JSON.parse(pushed) as RepertoireStoreSnapshot;
    assert.equal(fresh.folders.find((f) => f.id === 'f1')!.sortIndex, 1);

    // Gap: a fresh 0.0.8 that downloads *before* 0.0.8 re-pushes only gets alpha fill.
    const midAir = migrateOpeningHierarchy(JSON.parse(server));
    assert.ok(typeof midAir.snapshot.folders.find((f) => f.id === 'f1')!.sortIndex === 'number');
    assert.notEqual(midAir.snapshot.folders.find((f) => f.id === 'f1')!.sortIndex, 1);
  });
});
