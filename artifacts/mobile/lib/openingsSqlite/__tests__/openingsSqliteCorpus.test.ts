import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { MemoryOpeningsSqlDatabase } from '../MemoryOpeningsSqlDatabase.ts';
import {
  resetOpeningsSqliteSingletonForTests,
  setOpeningsSqliteForTests,
} from '../openingsDbSingleton.ts';
import {
  clearOpeningsCorpus,
  ensureOpeningsSchema,
  loadRepertoireSnapshot,
  replaceRepertoireSnapshot,
  readKvDoc,
} from '../openingsCorpus.ts';
import { SqliteRepertoireStorage } from '../../repertoire/storage/SqliteRepertoireStorage.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import { emptyRepertoireStore } from '../../repertoire/storage/types.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { wipeLegacyOpeningsAsyncStorageKeys } from '../wipeLegacyOpeningsKv.ts';
import { runStorageMigrations } from '../../storage/runStorageMigrations.ts';
import {
  CURRENT_STORAGE_SCHEMA_VERSION,
  writeStorageSchemaVersion,
} from '../../storage/schemaVersion.ts';
import { OpeningsCorpusKeyValueStorage } from '../OpeningsCorpusKeyValueStorage.ts';
import { OPENING_STATS_META_KEY } from '../../openingStats/types.ts';

function buildSnapshot(lineCount: number, folderCount = 10) {
  const snap = emptyRepertoireStore();
  const now = new Date().toISOString();
  for (let f = 0; f < folderCount; f++) {
    snap.folders.push({
      id: `folder_${f}`,
      name: `Folder ${f}`,
      parentId: null,
      side: f % 2 === 0 ? 'white' : 'black',
      enabled: true,
      sortIndex: f,
      createdAt: now,
      updatedAt: now,
    });
  }
  for (let i = 0; i < lineCount; i++) {
    const folderId = `folder_${i % folderCount}`;
    snap.files.push({
      id: `pgn_${i}`,
      folderId,
      filename: `line-${i}.pgn`,
      displayName: `Line ${i}`,
      importedAt: now,
      enabled: true,
      sortIndex: i,
      pgnText: `[Event "L${i}"]\n1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 *`,
      summary: {
        gameCount: 1,
        positionCount: 6,
        branchCount: 1,
        parseSucceeded: true,
        errors: [],
        warnings: [],
      },
    });
  }
  return snap;
}

describe('openings SQLite corpus', () => {
  let db: MemoryOpeningsSqlDatabase;

  beforeEach(async () => {
    await resetOpeningsSqliteSingletonForTests();
    db = new MemoryOpeningsSqlDatabase();
    await ensureOpeningsSchema(db);
    setOpeningsSqliteForTests(db);
  });

  afterEach(async () => {
    await resetOpeningsSqliteSingletonForTests();
  });

  it('saves and reloads repertoire transactionally', async () => {
    const storage = new SqliteRepertoireStorage(async () => db);
    const snap = buildSnapshot(25, 5);
    await storage.save(snap);
    const loaded = await storage.load();
    assert.equal(loaded.files.length, 25);
    assert.equal(loaded.folders.length, 5);
    assert.equal(loaded.files[0].pgnText.includes('1.e4'), true);
    const index = await readKvDoc(db, StorageKeys.repertoires.key);
    assert.ok(index);
    assert.match(index!, /"pgnText":""/);
  });

  it('rolls back a failed transactional replace', async () => {
    const storage = new SqliteRepertoireStorage(async () => db);
    await storage.save(buildSnapshot(10, 2));
    db.failWrites = true;
    await assert.rejects(() => storage.save(buildSnapshot(12, 2)), /SQLITE_FULL/);
    db.failWrites = false;
    const loaded = await storage.load();
    assert.equal(loaded.files.length, 10);
  });

  it('supports 1000 / 5000 / 10000 line volumes', async () => {
    const storage = new SqliteRepertoireStorage(async () => db);
    for (const n of [1000, 5000, 10000]) {
      await clearOpeningsCorpus(db);
      const t0 = Date.now();
      await storage.save(buildSnapshot(n, 20));
      const loaded = await storage.load();
      assert.equal(loaded.files.length, n);
      assert.ok(Date.now() - t0 < 60_000, `volume ${n} too slow`);
    }
  });

  it('create folder + import batch work after SQLite switch', async () => {
    const storage = new SqliteRepertoireStorage(async () => db);
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Italian', 'white');
    const result = await svc.importOpeningLinesBatch(folder.id, [
      {
        filename: 'a.pgn',
        displayName: 'Main',
        pgnText: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 *',
      },
      {
        filename: 'b.pgn',
        displayName: 'Giuoco',
        pgnText: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 *',
      },
    ]);
    assert.equal(result.imported.length, 2);
    assert.equal(result.failed, 0);
    const again = new RepertoireService(new SqliteRepertoireStorage(async () => db));
    await again.ensureLoaded();
    assert.equal(again.getAllFiles().length, 2);
    assert.ok(again.getFolders('manual').some((f) => f.name === 'Italian'));
  });

  it('stats KV docs persist in SQLite via corpus facade', async () => {
    const mem = new MemoryKeyValueStorage();
    const kv = new OpeningsCorpusKeyValueStorage(mem, async () => db);
    const payload = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2026-01'],
      tombstones: [],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await kv.setItem(OPENING_STATS_META_KEY, payload);
    assert.equal(await kv.getItem(OPENING_STATS_META_KEY), payload);
    assert.equal(await mem.getItem(OPENING_STATS_META_KEY), null);
    assert.equal(await readKvDoc(db, OPENING_STATS_META_KEY), payload);
  });

  it('schema v2 wipe removes legacy openings keys without touching prefs', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(StorageKeys.repertoires.key, '{"version":2,"folders":[],"files":[]}');
    await storage.setItem('anychess.repertoire.body.pgn_x.v1', '{"version":1,"pgnText":"1.e4 *","updatedAt":"t"}');
    await storage.setItem('anychess.openingStats.meta.v1', '{"schemaVersion":1,"batchMonths":[],"tombstones":[],"updatedAt":"t"}');
    await storage.setItem(StorageKeys.openingLineMastery.key, '{"version":1,"lines":{}}');
    await storage.setItem(StorageKeys.openingEnrichments.key, '{"version":1,"byFileId":{}}');
    await storage.setItem('anychess.prefs.v1', '{"language":"fr"}');
    await writeStorageSchemaVersion(storage, 1);
    const result = await runStorageMigrations(storage);
    assert.equal(result.to, CURRENT_STORAGE_SCHEMA_VERSION);
    assert.equal(await storage.getItem(StorageKeys.repertoires.key), null);
    assert.equal(await storage.getItem(StorageKeys.openingEnrichments.key), null);
    assert.equal(await storage.getItem('anychess.prefs.v1'), '{"language":"fr"}');
    const wiped = await wipeLegacyOpeningsAsyncStorageKeys(storage);
    assert.equal(wiped.removed, 0);
    // Idempotent: second run applies zero steps.
    const second = await runStorageMigrations(storage);
    assert.equal(second.stepsApplied, 0);
    assert.equal(second.to, CURRENT_STORAGE_SCHEMA_VERSION);
  });

  it('routes mastery/enrichments to SQLite and cloud apply does not fill AsyncStorage', async () => {
    const mem = new MemoryKeyValueStorage();
    const kv = new OpeningsCorpusKeyValueStorage(mem, async () => db);
    const mastery = JSON.stringify({ version: 1, lines: { a: 1 } });
    const enrich = JSON.stringify({ version: 1, byFileId: { pgn_1: { tags: ['x'] } } });
    await kv.updateItem(StorageKeys.openingLineMastery.key, () => mastery, 'cloud');
    await kv.updateItem(StorageKeys.openingEnrichments.key, () => enrich, 'cloud');
    assert.equal(await kv.getItem(StorageKeys.openingLineMastery.key), mastery);
    assert.equal(await kv.getItem(StorageKeys.openingEnrichments.key), enrich);
    assert.equal(await mem.getItem(StorageKeys.openingLineMastery.key), null);
    assert.equal(await mem.getItem(StorageKeys.openingEnrichments.key), null);
  });

  it('local SQLite repertoire save emits a sync mutation without AsyncStorage corpus keys', async () => {
    const { subscribeKeyValueWrites } = await import('../../storage/AsyncKeyValueStorage.ts');
    const seen: string[] = [];
    const unsub = subscribeKeyValueWrites((key, source) => {
      if (!source) seen.push(key);
    });
    const storage = new SqliteRepertoireStorage(async () => db, new MemoryKeyValueStorage());
    await storage.save(buildSnapshot(3, 1));
    unsub();
    assert.ok(seen.includes(StorageKeys.repertoires.key));
    // Projection lives in SQLite kv_docs, not the identity Memory handle.
  });
});
