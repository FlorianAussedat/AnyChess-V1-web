/**
 * SQLite Essai local backup and restore.
 * Builds on the PR #248 generation protocol and the vc6 guest database.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_GENERATION } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  catalogState,
  publishGenerationBackup,
  resumeInterruptedPublication,
  resumeInterruptedRestore,
  restoreGenerationToActive,
  restoreGenerationToQuarantine,
} from '../generationBackup.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import {
  createGuestGenerationBackup,
  restoreGuestGenerationBackup,
  setGuestBackupRebindForTests,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

async function guestDb(spaceId: string) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-bak-'));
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
  assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
  const db = NodeOpeningsSqlDatabase.open(dbPath);
  await writeSyntheticGuestBusiness(db, spaceId);
  await db.run(
    `INSERT INTO kv_docs (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ['anychess.preferences.user.v1', JSON.stringify({ language: 'fr' })],
  );
  await db.close();
  return { root, dbPath };
}

describe('SQLite preview local backup and restore', () => {
  it('publishes a verified generation that includes openings, games, and documents', async () => {
    const { root, dbPath } = await guestDb('guest-full');
    const backupRoot = join(root, 'backups');
    try {
      const started = Date.now();
      const manifest = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-full',
        generation: SQLITE_PREVIEW_GENERATION,
        owner: 'guest',
        id: 'gen-1',
      });
      const elapsed = Date.now() - started;
      assert.equal(manifest.owner, 'guest');
      assert.equal(manifest.origin, 'native_blank_v1');
      const snap = new DatabaseSync(join(backupRoot, 'gen-1', 'snapshot.db'), { readOnly: true });
      const folder = snap.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
      const game = snap.prepare("SELECT id FROM games WHERE id = 'game-essai'").get() as { id: string };
      const prefs = snap
        .prepare("SELECT value FROM kv_docs WHERE key = 'anychess.preferences.user.v1'")
        .get() as { value: string };
      snap.close();
      assert.equal(folder.name, 'Dossier Essai');
      assert.equal(game.id, 'game-essai');
      assert.match(prefs.value, /fr/);
      assert.equal(elapsed < 2000, true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps the previous generation when a later snapshot is truncated before publication', async () => {
    const { root, dbPath } = await guestDb('guest-trunc-candidate');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-trunc-candidate',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const { readdir } = await import('node:fs/promises');
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: backupRoot,
            sourceDb: dbPath,
            spaceId: 'guest-trunc-candidate',
            generation: '1',
        owner: 'guest',
            id: 'gen-2',
            faults: {
              afterSnapshot: async () => {
                const names = await readdir(backupRoot);
                const candidate = names.find((name) => name.startsWith('candidate-gen-2-'));
                assert.ok(candidate);
                await writeFile(join(backupRoot, candidate, 'snapshot.db'), 'truncated');
              },
            },
          }),
        /sqlitepreview_backup_integrity|sqlitepreview_backup_empty|file is not a database|malformed/,
      );
      const catalog = await catalogState(backupRoot);
      assert.equal(catalog.currentId, 'gen-1');
      assert.equal((await readFile(join(backupRoot, 'gen-1', 'snapshot.db'))).length > 0, true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses an openings file whose folder is missing', async () => {
    const { root, dbPath } = await guestDb('guest-orphan-file');
    const raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec(
      `INSERT INTO files (id, folder_id, filename, imported_at, summary_json, pgn_text)
       VALUES ('file-orphan', 'missing-folder', 'x.pgn', '1', '{}', '1. e4')`,
    );
    raw.close();
    try {
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: join(root, 'backups'),
            sourceDb: dbPath,
            spaceId: 'guest-orphan-file',
            generation: '1',
        owner: 'guest',
            id: 'gen-orphan',
          }),
        /sqlitepreview_backup_foreign_keys|sqlitepreview_backup_business_mismatch/,
      );
      assert.equal((await catalogState(join(root, 'backups'))).currentId, null);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('restores WAL sidecars with the previous active database after a failed switch', async () => {
    const { root, dbPath } = await guestDb('guest-wal-restore');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-wal-restore',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec('PRAGMA journal_mode = WAL');
      live.exec("UPDATE folders SET name = 'Dossier vivant' WHERE id = 'folder-essai'");
      live.close();
      await writeFile(`${dbPath}-wal`, 'wal-marker');
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: backupRoot,
            backupId: 'gen-1',
            activeDb: dbPath,
            expectedSpaceId: 'guest-wal-restore',
            expectedGeneration: '1',
            expectedOwner: 'guest',
            faults: {
              afterActiveMoved: () => {
                throw new Error('cut_after_active_moved');
              },
            },
          }),
        /cut_after_active_moved/,
      );
      const check = new DatabaseSync(dbPath, { readOnly: true });
      const row = check.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
      check.close();
      assert.equal(row.name, 'Dossier vivant');
      assert.equal(await readFile(`${dbPath}-wal`, 'utf8'), 'wal-marker');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rolls back an interrupted restore before the guest database is reopened', async () => {
    const { root, dbPath } = await guestDb('guest-restore-cut');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-restore-cut',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Avant coupure' WHERE id = 'folder-essai'");
      live.close();
      await writeFile(
        join(backupRoot, 'restore.journal.json'),
        `${JSON.stringify({
          backupId: 'gen-1',
          phase: 'active-moved',
          activeDb: dbPath,
          quarantineDb: `${dbPath}.quarantine-cut`,
          rollbackDb: `${dbPath}.pre-restore`,
          hadActive: true,
          expectedSpaceId: 'guest-restore-cut',
          expectedGeneration: '1',
          expectedOwner: 'guest',
        })}\n`,
      );
      const { rename } = await import('node:fs/promises');
      await rename(dbPath, `${dbPath}.pre-restore`);
      const resumed = await resumeInterruptedRestore(backupRoot, dbPath, {
        owner: 'guest',
        spaceId: 'guest-restore-cut',
        generation: '1',
      });
      assert.equal(resumed, 'rolled-back');
      const check = new DatabaseSync(dbPath, { readOnly: true });
      const row = check.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
      check.close();
      assert.equal(row.name, 'Avant coupure');
      assert.equal(
        await resumeInterruptedRestore(backupRoot, dbPath, {
          owner: 'guest',
          spaceId: 'guest-restore-cut',
          generation: '1',
        }),
        'idle',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a historical personal backup file', async () => {
    const { root, dbPath } = await guestDb('guest-legacy');
    try {
      await publishGenerationBackup({
        root: join(root, 'backups'),
        sourceDb: dbPath,
        spaceId: 'guest-legacy',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await assert.rejects(
        () =>
          restoreGenerationToQuarantine({
            root: join(root, 'backups'),
            backupId: 'legacy.anychess',
            quarantineDb: join(root, 'q.db'),
          }),
        /sqlitepreview_backup_id_invalid|sqlitepreview_restore_legacy_refused/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('creates and restores a generation through the guest session without reopening a closed handle', async () => {
    const { root, dbPath } = await guestDb('guest-session');
    const backupRoot = join(root, 'backups');
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-session',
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
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-session',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
    });
    try {
      const manifest = await createGuestGenerationBackup();
      const live = NodeOpeningsSqlDatabase.open(dbPath);
      await live.run("UPDATE folders SET name = ? WHERE id = 'folder-essai'", ['Après sauvegarde']);
      await live.close();
      await closeGuestDatabaseForTests();
      await restoreGuestGenerationBackup(manifest.id);
      const check = new DatabaseSync(dbPath, { readOnly: true });
      const row = check.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
      check.close();
      assert.equal(row.name, 'Dossier Essai');
    } finally {
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('wires Android Online Backup and keeps cloud sync closed', () => {
    const native = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeBackupRuntime.ts'), 'utf8');
    const expo = readFileSync(join(mobileRoot, 'lib/openingsSqlite/ExpoSqlDatabase.ts'), 'utf8');
    const boot = readFileSync(join(mobileRoot, 'lib/sqlitePreview/boot.ts'), 'utf8');
    const mesDonnees = readFileSync(join(mobileRoot, 'sqlitePreview/app/mes-donnees.tsx'), 'utf8');
    assert.match(expo, /backupDatabaseAsync/);
    assert.match(native, /backupAdmittedOwnerDatabase/);
    assert.match(expo, /backupInto/);
    assert.match(boot, /resumeSqlitePreviewBackupState/);
    assert.match(mesDonnees, /ClosedAccountScreen/);
    assert.doesNotMatch(native, /AsyncStorage/);
    assert.doesNotMatch(native, /\.anychess/);
  });

  it('still resumes a publication interrupted after the catalog candidate was renamed', async () => {
    const { root, dbPath } = await guestDb('guest-pub-resume');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-pub-resume',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: backupRoot,
            sourceDb: dbPath,
            spaceId: 'guest-pub-resume',
            generation: '1',
        owner: 'guest',
            id: 'gen-2',
            faults: {
              afterPublish: () => {
                throw new Error('cut_after_publish');
              },
            },
          }),
        /cut_after_publish/,
      );
      const resumed = await resumeInterruptedPublication(backupRoot);
      assert.equal(resumed.currentId, 'gen-2');
      assert.equal(resumed.previousId, 'gen-1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
