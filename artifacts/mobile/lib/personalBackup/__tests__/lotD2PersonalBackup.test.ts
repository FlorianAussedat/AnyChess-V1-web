import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import {
  setFileTransferRuntimeForTests,
  type FileTransferRuntime,
} from '../../files/chessFileTransfer.ts';
import { createPersonalBackup } from '../createBackup.ts';
import {
  readRecoverablePersonalBackup,
  writePersonalBackupCreateArtifact,
} from '../createArtifact.ts';
import {
  createAndOfferPersonalBackup,
  recoverAndOfferPersonalBackup,
} from '../backupFlow.ts';
import {
  PERSONAL_BACKUP_LAST_EXPORT_KEY,
  personalBackupLastExportKey,
  readLastPersonalBackupMeta,
} from '../lastBackupMeta.ts';
import { decodeAndValidateBackup } from '../format.ts';
import { SHARE_CACHE_MAX_FILES, SHARE_CACHE_TTL_MS } from '../fileIo.ts';
import { restorePersonalBackup } from '../restoreBackup.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { buildBackupInventory } from '../inventory.ts';
import { readSyncableDocs } from '../../cloud/accountSpace.ts';

afterEach(() => setFileTransferRuntimeForTests(null));

function diskRuntime(disk: Map<string, string>, options?: {
  saf?: 'saved' | 'unavailable' | 'cancelled';
  share?: 'shared' | 'unavailable';
}): FileTransferRuntime {
  return {
    platform: 'android',
    files: {
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      writeAsStringAsync: async (uri, value) => {
        disk.set(uri, value);
      },
      readAsStringAsync: async (uri) => {
        const value = disk.get(uri);
        if (value == null) throw new Error('missing');
        return value;
      },
      getInfoAsync: async (uri) => ({ exists: disk.has(uri) }),
      makeDirectoryAsync: async () => undefined,
      ...(options?.saf === 'unavailable'
        ? {}
        : {
            requestDirectoryPermissionsAsync: async () => {
              if (options?.saf === 'cancelled') return { granted: false };
              return { granted: true, directoryUri: 'content://drive/folder' };
            },
            createSAFFileAsync: async (_dir: string, name: string) =>
              `content://drive/folder/${name}`,
          }),
    } as FileTransferRuntime['files'],
    shareText: async () => 'shared',
    shareFile: async () => options?.share ?? 'shared',
    copyText: async () => true,
  };
}

async function seed(owner: string, marker: string) {
  const storage = new MemoryKeyValueStorage();
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  await storage.setItem(
    StorageKeys.repertoires.key,
    JSON.stringify({
      version: 2,
      folders: [{ id: 'root', name: 'Root', parentId: null }],
      files: [{ id: marker, filename: `${marker}.pgn`, pgnText: '1. e4 e5 *', folderId: 'root', importedAt: '2026-01-01' }],
    }),
  );
  return storage;
}

describe('Lot D2 personal backup durability', () => {
  it('BAK-01 still offers export when backup metadata hits SQLITE_FULL', async () => {
    const storage = await seed('owner-a', 'alpha');
    const original = storage.setItem.bind(storage);
    storage.setItem = async (key, value) => {
      if (key === personalBackupLastExportKey('owner-a')) {
        throw new Error('database or disk is full (code 13 SQLITE_FULL)');
      }
      return original(key, value);
    };
    const disk = new Map<string, string>();
    let safWrites = 0;
    const runtime = diskRuntime(disk, { saf: 'saved' });
    const write = runtime.files!.writeAsStringAsync!;
    runtime.files!.writeAsStringAsync = async (uri, value, opts) => {
      if (uri.startsWith('content://')) safWrites += 1;
      return write(uri, value, opts);
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.create, 'ok');
    assert.equal(flow.metadata, 'failed');
    assert.equal(flow.transferStarted, true);
    assert.equal(flow.export, 'saved');
    assert.equal(safWrites, 1);
    assert.ok(flow.artifact);
  });

  it('BAK-02 recovers the validated file when AsyncStorage refuses every write', async () => {
    const storage = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none' });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'saved' }));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    const originalGet = storage.getItem.bind(storage);
    storage.getItem = async (key) => {
      if (
        key === CLOUD_ACTIVE_USER_KEY ||
        key === 'anychess.cloud.sessionEpoch.v1' ||
        key === 'anychess.cloud.sessionTransition.v1'
      ) {
        return originalGet(key);
      }
      throw new Error('SQLITE_FULL');
    };
    storage.setItem = async () => {
      throw new Error('SQLITE_FULL');
    };
    const recovered = await recoverAndOfferPersonalBackup({
      ownerId: 'owner-a',
      storage,
    });
    assert.equal(recovered.create, 'ok');
    assert.equal(recovered.export, 'saved');
    assert.equal(recovered.fileText, created.fileText);
  });

  it('BAK-03 shares the file when SAF is unavailable', async () => {
    const storage = await seed('owner-a', 'alpha');
    const disk = new Map<string, string>();
    let shared = 0;
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.create, 'ok');
    assert.notEqual(flow.export, 'saved');
    assert.equal(flow.share, 'sharedFile');
    assert.equal(shared, 1);
  });

  it('BAK-04 keeps the internal file when SAF is cancelled', async () => {
    const storage = await seed('owner-a', 'alpha');
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'cancelled' }));
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.export, 'cancelled');
    const recovered = await readRecoverablePersonalBackup('owner-a');
    assert.equal(recovered?.fileText, flow.fileText);
  });

  it('BAK-05 preserves the previous validated copy when a new publish is interrupted', async () => {
    const storage = await seed('owner-a', 'alpha');
    const first = await createPersonalBackup({ storage, compression: 'none' });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk));
    const saved = await writePersonalBackupCreateArtifact(first.filename, first.fileText, 'owner-a');
    assert.ok(saved);
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({
        version: 2,
        folders: [{ id: 'root', name: 'Root', parentId: null }],
        files: [{ id: 'beta', filename: 'beta.pgn', pgnText: '1. d4 d5 *', folderId: 'root', importedAt: '2026-01-02' }],
      }),
    );
    const second = await createPersonalBackup({ storage, compression: 'none' });
    const write = diskRuntime(disk).files!.writeAsStringAsync!;
    setFileTransferRuntimeForTests({
      ...diskRuntime(disk),
      files: {
        ...diskRuntime(disk).files!,
        writeAsStringAsync: async (uri, value, opts) => {
          if (uri.endsWith('/current.anychess')) throw new Error('interrupted');
          return write(uri, value, opts);
        },
      },
    });
    await assert.rejects(
      () => writePersonalBackupCreateArtifact(second.filename, second.fileText, 'owner-a'),
      /interrupted/,
    );
    const currentUri = [...disk.keys()].find((uri) => uri.endsWith('/current.anychess'));
    assert.ok(currentUri);
    disk.set(currentUri, 'corrupt-current');
    const recovered = await readRecoverablePersonalBackup('owner-a');
    assert.equal(recovered?.fileText, first.fileText);
    assert.equal(recovered?.generation, 'previous');
    assert.notEqual(recovered?.fileText, second.fileText);
  });

  it('BAK-06 refuses to restore a corrupt file', async () => {
    const storage = await seed('owner-a', 'alpha');
    const before = await storage.getItem(StorageKeys.repertoires.key);
    const report = await restorePersonalBackup({
      raw: 'not-a-backup',
      storage,
      expectedOwnerId: 'owner-a',
    });
    assert.equal(report.ok, false);
    assert.equal(await storage.getItem(StorageKeys.repertoires.key), before);
  });

  it('BAK-07 finds the previous artifact after a metadata failure and a new read', async () => {
    const storage = await seed('owner-a', 'alpha');
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'cancelled' }));
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.create, 'ok');
    const again = await readRecoverablePersonalBackup('owner-a');
    assert.equal(again?.fileText, flow.fileText);
  });

  it('BAK-08 does not expose one account backup to another account', async () => {
    const storage = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none' });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    assert.equal(await readRecoverablePersonalBackup('owner-b'), null);
    await storage.setItem(
      PERSONAL_BACKUP_LAST_EXPORT_KEY,
      JSON.stringify({
        version: 1,
        backupId: created.meta.backupId,
        createdAtIso: created.meta.createdAtIso,
        filename: created.filename,
        byteSize: created.byteSize,
        inventory: created.meta.inventory,
        ownerId: 'owner-a',
      }),
    );
    let writes = 0;
    const original = storage.setItem.bind(storage);
    storage.setItem = async (key, value) => {
      writes += 1;
      return original(key, value);
    };
    const foreign = await readLastPersonalBackupMeta(storage, 'owner-b');
    const own = await readLastPersonalBackupMeta(storage, 'owner-a');
    assert.equal(foreign, null);
    assert.equal(own?.ownerId, 'owner-a');
    assert.equal(writes, 0);
  });

  it('BAK-09 restores the same inventory and content on an isolated store', async () => {
    const source = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage: source, compression: 'none' });
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const isolated = new MemoryKeyValueStorage();
    await isolated.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a');
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage: isolated,
      expectedOwnerId: 'owner-a',
    });
    assert.equal(report.ok, true);
    const restored = await readSyncableDocs(isolated);
    assert.equal(restored[StorageKeys.repertoires.key], decoded.envelope.docs[StorageKeys.repertoires.key]);
    assert.deepEqual(buildBackupInventory(restored), created.meta.inventory);
  });

  it('refuses a rewritten owner on a new backup and keeps legacy docs readable', async () => {
    const storage = await seed('guest', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const rewritten = created.fileText.replace('"ownerId":"guest"', '"ownerId":"B"');
    assert.notEqual(rewritten, created.fileText);
    const decoded = await decodeAndValidateBackup(rewritten);
    assert.equal(decoded.ok, false);
    const legacy = await decodeAndValidateBackup(created.fileText);
    assert.equal(legacy.ok, true);
  });

  it('gives each share its own cache URI so a delayed read cannot see the next account', async () => {
    const disk = new Map<string, string>();
    const uris: string[] = [];
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    runtime.shareFile = async (uri) => {
      uris.push(uri);
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    for (const owner of ['owner-a', 'owner-b']) {
      const storage = await seed(owner, owner);
      const flow = await createAndOfferPersonalBackup({
        storage,
        requireArtifact: true,
        includeScore: false,
      });
      assert.equal(flow.share, 'sharedFile');
    }
    assert.equal(uris.length, 2);
    assert.notEqual(uris[0], uris[1]);
    const first = await decodeAndValidateBackup(disk.get(uris[0]!)!);
    assert.equal(first.ok, true);
    if (first.ok) assert.equal(first.envelope.accountScope.ownerId, 'owner-a');
  });

  it('aborts transfer when the account changes during recovery, including a return to the first account', async () => {
    const storage = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'unavailable', share: 'shared' }));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    const originalRead = diskRuntime(disk).files!.readAsStringAsync!;
    let switched = false;
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    runtime.files!.readAsStringAsync = async (uri, options) => {
      if (!switched && uri.includes('/current.anychess')) {
        switched = true;
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-b');
        await storage.setItem('anychess.cloud.sessionEpoch.v1', '1');
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a');
        await storage.setItem('anychess.cloud.sessionEpoch.v1', '2');
      }
      const value = disk.get(uri);
      if (value == null) throw new Error('missing');
      return value;
    };
    let shared = 0;
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await recoverAndOfferPersonalBackup({ ownerId: 'owner-a', storage });
    assert.equal(flow.transferStarted, false);
    assert.equal(shared, 0);
    assert.equal(await storage.getItem(CLOUD_ACTIVE_USER_KEY), 'owner-a');
    assert.match(String(flow.error), /account_changed/);
    void originalRead;
  });

  it('aborts a return to the first account even when the caller does not bump the session itself', async () => {
    const backend = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(backend);
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a');
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({
        version: 2,
        folders: [{ id: 'root', name: 'Root', parentId: null }],
        files: [{ id: 'alpha', filename: 'alpha.pgn', pgnText: '1. e4 e5 *', folderId: 'root', importedAt: '2026-01-01' }],
      }),
    );
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'unavailable', share: 'shared' }));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    let switched = false;
    runtime.files!.readAsStringAsync = async (uri) => {
      if (!switched && uri.includes('/current.anychess')) {
        switched = true;
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-b');
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a');
      }
      const value = disk.get(uri);
      if (value == null) throw new Error('missing');
      return value;
    };
    let shared = 0;
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await recoverAndOfferPersonalBackup({ ownerId: 'owner-a', storage });
    assert.equal(flow.transferStarted, false);
    assert.equal(shared, 0);
    assert.equal(await storage.getItem(CLOUD_ACTIVE_USER_KEY), 'owner-a');
    assert.match(String(flow.error), /account_changed/);
  });

  it('aborts an in-flight return to the first account when the session counter cannot be written', async () => {
    const backend = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(backend);
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a');
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({
        version: 2,
        folders: [{ id: 'root', name: 'Root', parentId: null }],
        files: [{ id: 'alpha', filename: 'alpha.pgn', pgnText: '1. e4 e5 *', folderId: 'root', importedAt: '2026-01-01' }],
      }),
    );
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'unavailable', share: 'shared' }));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    const originalSet = backend.setItem.bind(backend);
    backend.setItem = async (key, value) => {
      if (key === 'anychess.cloud.sessionEpoch.v1') throw new Error('SQLITE_FULL database or disk is full');
      return originalSet(key, value);
    };
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    let switched = false;
    runtime.files!.readAsStringAsync = async (uri) => {
      if (!switched && uri.includes('/current.anychess')) {
        switched = true;
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-b').catch(() => undefined);
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-a').catch(() => undefined);
      }
      const value = disk.get(uri);
      if (value == null) throw new Error('missing');
      return value;
    };
    let shared = 0;
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await recoverAndOfferPersonalBackup({ ownerId: 'owner-a', storage });
    assert.equal(shared, 0);
    assert.equal(flow.transferStarted, false);
    assert.match(String(flow.error), /account_changed/);
  });

  it('does not share the previous account file if the session changes during cache read-back', async () => {
    const storage = await seed('owner-a', 'alpha');
    const created = await createPersonalBackup({ storage, compression: 'none', includeScore: false });
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'unavailable', share: 'shared' }));
    await writePersonalBackupCreateArtifact(created.filename, created.fileText, 'owner-a');
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    runtime.files!.readAsStringAsync = async (uri) => {
      if (uri.includes('anychess-share-')) {
        await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'owner-b');
      }
      const value = disk.get(uri);
      if (value == null) throw new Error('missing');
      return value;
    };
    let shared = 0;
    runtime.shareFile = async () => {
      shared += 1;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const flow = await recoverAndOfferPersonalBackup({ ownerId: 'owner-a', storage });
    assert.equal(shared, 0);
    assert.notEqual(flow.share, 'sharedFile');
    assert.equal(await storage.getItem(CLOUD_ACTIVE_USER_KEY), 'owner-b');
  });

  it('continues export when the metadata write never settles', async () => {
    const storage = await seed('owner-a', 'alpha');
    const original = storage.setItem.bind(storage);
    storage.setItem = async (key, value) => {
      if (key === personalBackupLastExportKey('owner-a')) {
        return new Promise(() => {});
      }
      return original(key, value);
    };
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'saved' }));
    const started = Date.now();
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
      metadataTimeoutMs: 40,
    });
    assert.ok(Date.now() - started < 1000);
    assert.equal(flow.create, 'ok');
    assert.equal(flow.metadata, 'failed');
    assert.equal(flow.export, 'saved');
  });

  it('keeps at most staging, current and previous files after 25 creations', async () => {
    const storage = await seed('owner-a', 'alpha');
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(diskRuntime(disk, { saf: 'cancelled' }));
    for (let i = 0; i < 25; i += 1) {
      const flow = await createAndOfferPersonalBackup({
        storage,
        requireArtifact: true,
        includeScore: false,
      });
      assert.equal(flow.create, 'ok');
    }
    const names = [...disk.keys()].map((uri) => uri.slice(uri.lastIndexOf('/') + 1));
    assert.ok(names.length <= 3);
    assert.equal(names.every((name) => /^(staging|current|previous)\.anychess$/.test(name)), true);
  });

  it('keeps a recent share file and removes only expired share-cache copies', async () => {
    const disk = new Map<string, string>();
    const mtimes = new Map<string, number>();
    const now = Date.now();
    const recent = 'file:///cache/anychess-share-recent-keep.anychess';
    const expired = 'file:///cache/anychess-share-expired-drop.anychess';
    const unrelated = 'file:///cache/other-cache-file.txt';
    disk.set(recent, 'recent');
    disk.set(expired, 'expired');
    disk.set(unrelated, 'keep');
    mtimes.set(recent, now - 60_000);
    mtimes.set(expired, now - SHARE_CACHE_TTL_MS - 1_000);
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    const files = runtime.files as FileTransferRuntime['files'] & {
      readDirectoryAsync: (uri: string) => Promise<string[]>;
      getInfoAsync: (uri: string, options: object) => Promise<{ exists: boolean; modificationTime?: number }>;
      deleteAsync: (uri: string, options: { idempotent: boolean }) => Promise<void>;
    };
    files.readDirectoryAsync = async () =>
      [...disk.keys()]
        .filter((uri) => uri.startsWith('file:///cache/'))
        .map((uri) => uri.slice('file:///cache/'.length));
    files.getInfoAsync = async (uri) => ({
      exists: disk.has(uri),
      modificationTime: Math.floor((mtimes.get(uri) ?? Date.now()) / 1000),
    });
    files.deleteAsync = async (uri) => {
      disk.delete(uri);
      mtimes.delete(uri);
    };
    setFileTransferRuntimeForTests(runtime);
    const storage = await seed('owner-a', 'alpha');
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.share, 'sharedFile');
    assert.equal(disk.has(recent), true);
    assert.equal(disk.has(expired), false);
    assert.equal(disk.get(unrelated), 'keep');
    const shared = [...disk.keys()].filter((uri) => uri.includes('anychess-share-'));
    assert.ok(shared.length <= SHARE_CACHE_MAX_FILES);
    const delayed = shared.find((uri) => uri !== recent);
    assert.ok(delayed);
    const decoded = await decodeAndValidateBackup(disk.get(delayed!)!);
    assert.equal(decoded.ok, true);
  });

  it('caps recent share-cache copies and never deletes the file just shared', async () => {
    const disk = new Map<string, string>();
    const mtimes = new Map<string, number>();
    const now = Date.now();
    for (let i = 0; i < SHARE_CACHE_MAX_FILES; i += 1) {
      const uri = `file:///cache/anychess-share-seed-${i}.anychess`;
      disk.set(uri, `seed-${i}`);
      mtimes.set(uri, now - (SHARE_CACHE_MAX_FILES - i) * 1_000);
    }
    const runtime = diskRuntime(disk, { saf: 'unavailable', share: 'shared' });
    const files = runtime.files as FileTransferRuntime['files'] & {
      readDirectoryAsync: (uri: string) => Promise<string[]>;
      getInfoAsync: (uri: string, options: object) => Promise<{ exists: boolean; modificationTime?: number }>;
      deleteAsync: (uri: string, options: { idempotent: boolean }) => Promise<void>;
    };
    files.readDirectoryAsync = async () =>
      [...disk.keys()]
        .filter((uri) => uri.startsWith('file:///cache/'))
        .map((uri) => uri.slice('file:///cache/'.length));
    files.getInfoAsync = async (uri) => ({
      exists: disk.has(uri),
      modificationTime: Math.floor((mtimes.get(uri) ?? Date.now()) / 1000),
    });
    files.deleteAsync = async (uri) => {
      disk.delete(uri);
      mtimes.delete(uri);
    };
    let sharedUri = '';
    runtime.shareFile = async (uri) => {
      sharedUri = uri;
      return 'shared';
    };
    setFileTransferRuntimeForTests(runtime);
    const storage = await seed('owner-a', 'alpha');
    const flow = await createAndOfferPersonalBackup({
      storage,
      requireArtifact: true,
      includeScore: false,
    });
    assert.equal(flow.share, 'sharedFile');
    assert.equal(disk.has(sharedUri), true);
    const shared = [...disk.keys()].filter((uri) => uri.includes('anychess-share-'));
    assert.equal(shared.length, SHARE_CACHE_MAX_FILES);
    assert.equal(disk.has('file:///cache/anychess-share-seed-0.anychess'), false);
  });
});
