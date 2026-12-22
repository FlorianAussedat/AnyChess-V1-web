/**
 * Pixel vc7 follow-up: restored guest data must be readable immediately,
 * and backup cards must not use generation ids as their main labels.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  bindOpeningsSqliteDatabase,
  resetOpeningsSqliteSingletonForTests,
} from '../../openingsSqlite/openingsDbSingleton.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { readGuestBackupInventory } from '../guestSnapshotValidate.ts';
import { backupSavedAtMs, formatBackupWhen } from '../guestBackupPresentation.ts';
import {
  guestProductReloadEpoch,
  publishGuestProductReload,
  subscribeGuestProductReload,
} from '../guestProductReload.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import {
  createGuestGenerationBackup,
  readGuestBackupCard,
  restoreGuestGenerationBackup,
  setGuestBackupRebindForTests,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';
import { repertoireService } from '../../repertoire/RepertoireService.ts';
import { setActiveGameLibraryStore } from '../../gameLibrary/activeLibraryStore.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';

async function guestDb(spaceId: string) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-refresh-'));
  const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const deps = {
    fs: createNodeSqlitePreviewFs(join(root, 'markers')),
    databasePresence: async () => {
      try {
        await stat(dbPath);
        return 'present' as const;
      } catch {
        return 'absent' as const;
      }
    },
    openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
    createSpaceId: () => spaceId,
  };
  const opened = await openOrCreateGuestSpace(deps);
  assert.equal(opened.status, 'created');
  const db = NodeOpeningsSqlDatabase.open(dbPath);
  await writeSyntheticGuestBusiness(db, spaceId);
  await db.close();
  return { root, dbPath };
}

describe('SQLite preview restore refresh and backup cards', { concurrency: false }, () => {
  it('reads backup date from the generation stamp and hides the technical id', () => {
    const stamped = Date.UTC(2026, 11, 21, 8, 2, 0);
    assert.equal(backupSavedAtMs(`gen-${stamped}-abc123`, null), stamped);
    assert.equal(backupSavedAtMs('gen-1', 1_700_000_000_000), 1_700_000_000_000);
    const label = formatBackupWhen(stamped, 'fr', 'Date indisponible');
    assert.doesNotMatch(label, /gen-/);
    assert.match(label, /2026/);
  });

  it('notifies mounted screens when restored product data is published', () => {
    const before = guestProductReloadEpoch();
    let seen = before;
    const stop = subscribeGuestProductReload(() => {
      seen = guestProductReloadEpoch();
    });
    publishGuestProductReload();
    stop();
    assert.equal(seen, before + 1);
  });

  it('describes a published generation with inventory and without treating the id as the label', async () => {
    const { root, dbPath } = await guestDb('guest-card');
    const backupRoot = join(root, 'backups');
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-card',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    setGuestBackupRuntimeForTests({
      runtime: createNodeGenerationBackupRuntime(),
      root: backupRoot,
      activeDb: dbPath,
      readSnapshotInventory: async (snapshotPath) => {
        const db = NodeOpeningsSqlDatabase.open(snapshotPath);
        try {
          return await readGuestBackupInventory(db);
        } finally {
          await db.close();
        }
      },
    });
    setGuestBackupRebindForTests(async () => {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    });
    try {
      const manifest = await createGuestGenerationBackup();
      const card = await readGuestBackupCard(manifest.id);
      assert.equal(card.valid, true);
      assert.ok(card.savedAtMs);
      assert.ok((card.inventory?.gameCount ?? 0) >= 1);
      assert.ok((card.inventory?.fileCount ?? 0) >= 1);
      assert.equal(card.manifest?.bytes, manifest.bytes);
      const label = formatBackupWhen(card.savedAtMs, 'fr', 'Date indisponible');
      assert.doesNotMatch(label, /^gen-/);
    } finally {
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reloads the openings cache from the restored database before the next screen read', async () => {
    const { root, dbPath } = await guestDb('guest-reload');
    const backupRoot = join(root, 'backups');
    const openGuest = async () => {
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      bindOpeningsSqliteDatabase(db);
      return db;
    };
    setGuestDatabaseOpenerForTests(openGuest);
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-reload',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    setGuestBackupRuntimeForTests({
      runtime: createNodeGenerationBackupRuntime(),
      root: backupRoot,
      activeDb: dbPath,
    });
    setGuestBackupRebindForTests(async () => {
      bindOpeningsSqliteDatabase(NodeOpeningsSqlDatabase.open(dbPath));
      setActiveGameLibraryStore(createGuestGameLibraryStore());
    });
    const epochBefore = guestProductReloadEpoch();
    try {
      bindOpeningsSqliteDatabase(NodeOpeningsSqlDatabase.open(dbPath));
      const manifest = await createGuestGenerationBackup();
      const live = NodeOpeningsSqlDatabase.open(dbPath);
      await live.run("UPDATE folders SET name = ? WHERE id = 'folder-essai'", ['Après sauvegarde']);
      await live.close();
      repertoireService.discardCachedSnapshot();
      const stale = await repertoireService.ensureLoaded();
      assert.equal(stale.folders.find((folder) => folder.id === 'folder-essai')?.name, 'Après sauvegarde');
      await closeGuestDatabaseForTests();
      await restoreGuestGenerationBackup(manifest.id);
      assert.ok(guestProductReloadEpoch() > epochBefore);
      const restored = await repertoireService.ensureLoaded();
      assert.equal(restored.folders.find((folder) => folder.id === 'folder-essai')?.name, 'Dossier Essai');
    } finally {
      repertoireService.discardCachedSnapshot();
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      setActiveGameLibraryStore(null);
      await closeGuestDatabaseForTests();
      await resetOpeningsSqliteSingletonForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('puts the previous database back when reopening after restore fails', async () => {
    const { root, dbPath } = await guestDb('guest-rebind-fail');
    const backupRoot = join(root, 'backups');
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-rebind-fail',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    setGuestBackupRuntimeForTests({
      runtime: createNodeGenerationBackupRuntime(),
      root: backupRoot,
      activeDb: dbPath,
    });
    setGuestBackupRebindForTests(async () => {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    });
    try {
      const manifest = await createGuestGenerationBackup();
      const live = NodeOpeningsSqlDatabase.open(dbPath);
      await live.run("UPDATE folders SET name = ? WHERE id = 'folder-essai'", ['Avant restauration']);
      await live.close();
      await closeGuestDatabaseForTests();
      setGuestBackupRebindForTests(async () => {
        throw new Error('rebind_failed');
      });
      await assert.rejects(() => restoreGuestGenerationBackup(manifest.id), /rebind_failed/);
      const check = new DatabaseSync(dbPath, { readOnly: true });
      const row = check.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
      check.close();
      assert.equal(row.name, 'Avant restauration');
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-rebind-fail',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      const reopened = NodeOpeningsSqlDatabase.open(dbPath);
      const again = await reopened.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-essai'");
      await reopened.close();
      assert.equal(again?.name, 'Avant restauration');
    } finally {
      repertoireService.discardCachedSnapshot();
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      setActiveGameLibraryStore(null);
      await closeGuestDatabaseForTests();
      await resetOpeningsSqliteSingletonForTests();
      await rm(root, { recursive: true, force: true });
    }
  });
});
