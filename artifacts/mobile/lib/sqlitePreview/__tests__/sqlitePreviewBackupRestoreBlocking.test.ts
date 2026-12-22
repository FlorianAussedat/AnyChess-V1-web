/**
 * Permanent counterexamples for the PR #257 blocking defects B1 to B5.
 * Each case keeps a recoverable guest database and the last readable generation.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { SQLITE_PREVIEW_SYNTHETIC_PGN, writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import { saveReaderGameToLibrary } from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { emptyReaderGame } from '../../gameReader/parseReaderPgn.ts';
import { defaultUserPreferences } from '../../preferences/PreferencesStore.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { ensureGuestLibrary } from '../guestLibrary.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  catalogState,
  publishGenerationBackup as publishWithRuntime,
  readPublishedBackup as readWithRuntime,
  resumeInterruptedRestore as resumeWithRuntime,
  restoreGenerationToActive as restoreWithRuntime,
} from '../generationBackupProtocol.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  guestRestoreInProgress,
  readGuestDocument,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import {
  restoreGuestGenerationBackup,
  setGuestBackupRebindForTests,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';

const nodeRuntime = createNodeGenerationBackupRuntime();

function publishGenerationBackup(input: {
  root: string;
  sourceDb: string;
  spaceId: string;
  generation: string;
  owner: string;
  id: string;
}) {
  return publishWithRuntime(nodeRuntime, input);
}

function readPublishedBackup(root: string, id: string) {
  return readWithRuntime(nodeRuntime, root, id);
}

function catalogStateOf(root: string) {
  return catalogState(nodeRuntime, root);
}

async function resumeInterruptedRestore(root: string, activeDb?: string) {
  let spaceId = 'guest';
  try {
    const journal = JSON.parse(await readFile(join(root, 'restore.journal.json'), 'utf8')) as { expectedSpaceId?: string };
    if (journal.expectedSpaceId) spaceId = journal.expectedSpaceId;
  } catch {
    spaceId = 'guest';
  }
  return resumeWithRuntime(nodeRuntime, root, activeDb, {
    owner: 'guest',
    spaceId,
    generation: '1',
  });
}

function restoreGenerationToActive(input: {
  root: string;
  backupId: string;
  activeDb: string;
  expectedSpaceId: string;
  expectedGeneration: string;
  expectedOwner: string;
  faults?: { afterActiveMoved?: () => void };
}) {
  return restoreWithRuntime(nodeRuntime, input);
}
async function guestDb(spaceId: string) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-b-'));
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

function folderName(dbPath: string): string {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string };
    return row.name;
  } finally {
    db.close();
  }
}

function preference(dbPath: string): string {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT value FROM kv_docs WHERE key = 'anychess.preferences.user.v1'").get() as {
      value: string;
    };
    return row.value;
  } finally {
    db.close();
  }
}

describe('SQLite preview backup restore blocking defects', () => {
  it('B1 keeps the active database when the first restore rename fails', async () => {
    const { root, dbPath } = await guestDb('guest-b1-rename');
    const backupRoot = join(root, 'backups');
    const runtime = nodeRuntime;
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b1-rename',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Avant rename' WHERE id = 'folder-essai'");
      live.close();
      const original = runtime.fs.rename.bind(runtime.fs);
      runtime.fs.rename = async (from, to) => {
        if (from === dbPath) throw new Error('EIO');
        return original(from, to);
      };
      try {
        await assert.rejects(
          () =>
            restoreGenerationToActive({
              root: backupRoot,
              backupId: 'gen-1',
              activeDb: dbPath,
              expectedSpaceId: 'guest-b1-rename',
              expectedGeneration: '1',
            expectedOwner: 'guest',
            }),
          /EIO/,
        );
      } finally {
        runtime.fs.rename = original;
      }
      assert.equal(existsSync(dbPath), true);
      assert.equal(folderName(dbPath), 'Avant rename');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B1 resumes twice after a crash that left the restore journal, without deleting the active copy', async () => {
    const { root, dbPath } = await guestDb('guest-b1-resume');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b1-resume',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Avant journal' WHERE id = 'folder-essai'");
      live.close();
      await writeFile(
        join(backupRoot, 'restore.journal.json'),
        `${JSON.stringify({
          backupId: 'gen-1',
          phase: 'quarantine',
          activeDb: dbPath,
          quarantineDb: `${dbPath}.quarantine-cut`,
          rollbackDb: `${dbPath}.pre-restore`,
          hadActive: true,
          expectedSpaceId: 'guest-b1-resume',
          expectedGeneration: '1',
          expectedOwner: 'guest',
          sha256: '00',
        })}\n`,
      );
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'rolled-back');
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'idle');
      assert.equal(folderName(dbPath), 'Avant journal');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B1 keeps a WAL-only commit when the WAL rename fails during restore', async () => {
    const { root, dbPath } = await guestDb('guest-b1-wal');
    const backupRoot = join(root, 'backups');
    const runtime = nodeRuntime;
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b1-wal',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      spawnSync(process.execPath, [
        '-e',
        `const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
         db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO kv_docs(key,value) VALUES ('mark','WALonly')");
         process.exit(0);`,
        dbPath,
      ]);
      const original = runtime.fs.rename.bind(runtime.fs);
      runtime.fs.rename = async (from, to) => {
        if (from === `${dbPath}-wal`) throw new Error('EIO');
        return original(from, to);
      };
      try {
        await assert.rejects(
          () =>
            restoreGenerationToActive({
              root: backupRoot,
              backupId: 'gen-1',
              activeDb: dbPath,
              expectedSpaceId: 'guest-b1-wal',
              expectedGeneration: '1',
            expectedOwner: 'guest',
            }),
          /EIO/,
        );
      } finally {
        runtime.fs.rename = original;
      }
      assert.equal(existsSync(dbPath), true);
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare("SELECT value FROM kv_docs WHERE key = 'mark'").get() as { value: string };
      db.close();
      assert.equal(row.value, 'WALonly');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B1 rolls back an active-moved interruption and a second resume leaves the original', async () => {
    const { root, dbPath } = await guestDb('guest-b1-moved');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b1-moved',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Copie origine' WHERE id = 'folder-essai'");
      live.close();
      const { rename } = await import('node:fs/promises');
      await rename(dbPath, `${dbPath}.pre-restore`);
      await writeFile(
        join(backupRoot, 'restore.journal.json'),
        `${JSON.stringify({
          backupId: 'gen-1',
          phase: 'active-moved',
          activeDb: dbPath,
          quarantineDb: `${dbPath}.quarantine-cut`,
          rollbackDb: `${dbPath}.pre-restore`,
          hadActive: true,
          expectedSpaceId: 'guest-b1-moved',
          expectedGeneration: '1',
          expectedOwner: 'guest',
          sha256: '00',
        })}\n`,
      );
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'rolled-back');
      assert.equal(folderName(dbPath), 'Copie origine');
      await writeFile(join(backupRoot, 'restore.journal.json'), '{');
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'idle');
      assert.equal(folderName(dbPath), 'Copie origine');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B2 refuses a guest read during restore and reloads the restored preference afterwards', async () => {
    const { root, dbPath } = await guestDb('guest-b2-session');
    const backupRoot = join(root, 'backups');
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-b2-session',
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
        spaceId: 'guest-b2-session',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
    });
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b2-session',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE kv_docs SET value = 'old' WHERE key = 'anychess.preferences.user.v1'");
      live.close();
      const restore = restoreGuestGenerationBackup('gen-1');
      await new Promise((resolve) => setTimeout(resolve, 5));
      await assert.rejects(() => readGuestDocument('anychess.preferences.user.v1'), /sqlitepreview_restore_in_progress/);
      await restore;
      const restoredPreference = await readGuestDocument('anychess.preferences.user.v1');
      assert.match(restoredPreference ?? '', /"language":"fr"/);
      assert.doesNotMatch(restoredPreference ?? '', /old/);
      assert.match(preference(dbPath), /fr/);
    } finally {
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B2 rolls back when the swapped database no longer matches the validated digest', async () => {
    const { root, dbPath } = await guestDb('guest-b2-digest');
    const backupRoot = join(root, 'backups');
    const runtime = nodeRuntime;
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b2-digest',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Avant swap' WHERE id = 'folder-essai'");
      live.close();
      const original = runtime.fs.rename.bind(runtime.fs);
      runtime.fs.rename = async (from, to) => {
        await original(from, to);
        if (to === dbPath && from.includes('.quarantine-')) {
          const mutated = new DatabaseSync(dbPath);
          mutated.exec("UPDATE folders SET name = 'changed-after-hash' WHERE id = 'folder-essai'");
          mutated.close();
        }
      };
      try {
        await assert.rejects(
          () =>
            restoreGenerationToActive({
              root: backupRoot,
              backupId: 'gen-1',
              activeDb: dbPath,
              expectedSpaceId: 'guest-b2-digest',
              expectedGeneration: '1',
            expectedOwner: 'guest',
            }),
          /sqlitepreview_restore_digest_mismatch|sqlitepreview_backup_business_mismatch/,
        );
      } finally {
        runtime.fs.rename = original;
      }
      assert.equal(folderName(dbPath), 'Avant swap');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B3 allows a second restore after the first rollback copy is retained', async () => {
    const { root, dbPath } = await guestDb('guest-b3-second');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b3-second',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Deuxieme' WHERE id = 'folder-essai'");
      live.close();
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b3-second',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      await restoreGenerationToActive({
        root: backupRoot,
        backupId: 'gen-1',
        activeDb: dbPath,
        expectedSpaceId: 'guest-b3-second',
        expectedGeneration: '1',
            expectedOwner: 'guest',
      });
      assert.equal(folderName(dbPath), 'Dossier Essai');
      assert.equal(existsSync(`${dbPath}.pre-restore`), true);
      await restoreGenerationToActive({
        root: backupRoot,
        backupId: 'gen-2',
        activeDb: dbPath,
        expectedSpaceId: 'guest-b3-second',
        expectedGeneration: '1',
            expectedOwner: 'guest',
      });
      assert.equal(folderName(dbPath), 'Deuxieme');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B4 refuses a truncated manifest and a truncated catalog without losing the previous generation', async () => {
    const { root, dbPath } = await guestDb('guest-b4-meta');
    const backupRoot = join(root, 'backups');
    const runtime = nodeRuntime;
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-meta',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-meta',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      const original = runtime.fs.writeExclusive.bind(runtime.fs);
      runtime.fs.writeExclusive = async (path, data) => {
        if (path.endsWith('manifest.json') && typeof data === 'string') {
          return original(path, data.slice(0, 4));
        }
        return original(path, data);
      };
      try {
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-b4-meta',
              generation: '1',
        owner: 'guest',
              id: 'gen-3',
            }),
          /sqlitepreview_backup_manifest_unreadable|sqlitepreview_backup_metadata_truncated/,
        );
      } finally {
        runtime.fs.writeExclusive = original;
      }
      assert.equal((await catalogStateOf(backupRoot)).currentId, 'gen-2');
      assert.equal((await readPublishedBackup(backupRoot, 'gen-1')).id, 'gen-1');

      runtime.fs.writeExclusive = async (path, data) => {
        if (path.endsWith('.tmp') && typeof data === 'string' && data.includes('currentId')) {
          return original(path, data.slice(0, 4));
        }
        return original(path, data);
      };
      try {
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-b4-meta',
              generation: '1',
              owner: 'guest',
              id: 'gen-4',
            }),
          /sqlitepreview_backup_metadata_truncated|sqlitepreview_backup_catalog_unknown/,
        );
      } finally {
        runtime.fs.writeExclusive = original;
      }
      assert.equal((await catalogStateOf(backupRoot)).currentId, 'gen-2');
      assert.equal((await readPublishedBackup(backupRoot, 'gen-2')).id, 'gen-2');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B4 keeps the previous generation readable when the current snapshot is corrupt', async () => {
    const { root, dbPath } = await guestDb('guest-b4-prev');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-prev',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-prev',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      await writeFile(join(backupRoot, 'gen-2', 'snapshot.db'), 'broken');
      const catalog = await catalogStateOf(backupRoot);
      assert.equal(catalog.currentId, 'gen-2');
      assert.equal(catalog.previousId, 'gen-1');
      await assert.rejects(() => readPublishedBackup(backupRoot, 'gen-2'), /sqlitepreview_backup_digest_mismatch|file is not a database|malformed/);
      assert.equal((await readPublishedBackup(backupRoot, 'gen-1')).id, 'gen-1');
      const next = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-prev',
        generation: '1',
        owner: 'guest',
        id: 'gen-3',
      });
      assert.equal(next.previousId, 'gen-1');
      assert.equal((await catalogStateOf(backupRoot)).previousId, 'gen-1');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B4 ignores an unreadable restore journal when the active database is intact', async () => {
    const { root, dbPath } = await guestDb('guest-b4-journal');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-journal',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await writeFile(join(backupRoot, 'restore.journal.json'), '{');
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'idle');
      assert.equal(folderName(dbPath), 'Dossier Essai');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B5 refuses truncated preferences, invalid moves, non-PGN text, annotations, attempts, and statistics', async () => {
    const cases: Array<{ name: string; sql: string }> = [
      { name: 'prefs', sql: "UPDATE kv_docs SET value = '{' WHERE key = 'anychess.preferences.user.v1'" },
      { name: 'moves', sql: "UPDATE games SET moves_json = '['" },
      { name: 'pgn', sql: "UPDATE files SET pgn_text = 'not a game'; UPDATE game_sources SET raw_pgn = 'not a game'" },
      {
        name: 'annotation',
        sql: `INSERT INTO game_annotations (workspace_id, generation, game_id, kind, payload_json, updated_at)
              VALUES ('guest-b5', 1, 'game-essai', 'comment', '{', 1)`,
      },
      {
        name: 'mastery',
        sql: `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingLineMastery.v1', '{"attempts":3}')`,
      },
      {
        name: 'stats',
        sql: `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingStats.meta.v1', '{"total":9}')`,
      },
    ];
    for (const item of cases) {
      const { root, dbPath } = await guestDb('guest-b5');
      const backupRoot = join(root, 'backups');
      try {
        await publishGenerationBackup({
          root: backupRoot,
          sourceDb: dbPath,
          spaceId: 'guest-b5',
          generation: '1',
        owner: 'guest',
          id: 'gen-1',
        });
        const live = new DatabaseSync(dbPath);
        live.exec(item.sql);
        live.close();
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-b5',
              generation: '1',
        owner: 'guest',
              id: `gen-${item.name}`,
            }),
          /sqlitepreview_backup_business_mismatch/,
        );
        assert.equal((await catalogStateOf(backupRoot)).currentId, 'gen-1');
        assert.equal((await readFile(join(backupRoot, 'gen-1', 'snapshot.db'))).length > 0, true);
      } finally {
        await removeSqlitePreviewTempRoot(root);
      }
    }
  });

  it('B5 accepts a versioned mastery document and a PGN comment', async () => {
    const { root, dbPath } = await guestDb('guest-b5-ok');
    const backupRoot = join(root, 'backups');
    try {
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE game_sources SET raw_pgn = replace(raw_pgn, 'e4', 'e4 {note}')");
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingLineMastery.v1', '{"version":1,"lines":{}}')`,
      );
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingStats.meta.v1', '{"schemaVersion":1,"batchMonths":[],"tombstones":[],"updatedAt":"t"}')`,
      );
      live.close();
      const manifest = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b5-ok',
        generation: '1',
        owner: 'guest',
        id: 'gen-ok',
      });
      assert.equal(manifest.id, 'gen-ok');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('completes a swapped restore when the active database still matches the backup', async () => {
    const { root, dbPath } = await guestDb('guest-step-swapped');
    const backupRoot = join(root, 'backups');
    try {
      const manifest = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-step-swapped',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Avant swap journal' WHERE id = 'folder-essai'");
      live.close();
      const { rename, copyFile } = await import('node:fs/promises');
      await rename(dbPath, `${dbPath}.pre-restore`);
      await copyFile(join(backupRoot, 'gen-1', 'snapshot.db'), dbPath);
      await writeFile(
        join(backupRoot, 'restore.journal.json'),
        `${JSON.stringify({
          backupId: 'gen-1',
          phase: 'swapped',
          activeDb: dbPath,
          quarantineDb: `${dbPath}.quarantine-cut`,
          rollbackDb: `${dbPath}.pre-restore`,
          hadActive: true,
          expectedSpaceId: 'guest-step-swapped',
          expectedGeneration: '1',
          expectedOwner: 'guest',
          sha256: manifest.sha256,
        })}\n`,
      );
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'completed');
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'idle');
      assert.equal(folderName(dbPath), 'Dossier Essai');
      assert.equal(existsSync(`${dbPath}.pre-restore`), true);
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B2 does not reinstall a handle opened before restore once the database has been replaced', async () => {
    const { root, dbPath } = await guestDb('guest-b2-stale');
    const backupRoot = join(root, 'backups');
    await publishGenerationBackup({
      root: backupRoot,
      sourceDb: dbPath,
      spaceId: 'guest-b2-stale',
      generation: '1',
        owner: 'guest',
      id: 'gen-1',
    });
    const live = new DatabaseSync(dbPath);
    live.exec("UPDATE kv_docs SET value = 'old' WHERE key = 'anychess.preferences.user.v1'");
    live.close();

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalOpened: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
      signalOpened = resolve;
    });
    let firstOpen = true;
    setGuestDatabaseOpenerForTests(async () => {
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await db.getFirst("SELECT value FROM kv_docs WHERE key = 'anychess.preferences.user.v1'");
      if (firstOpen) {
        firstOpen = false;
        signalOpened();
        await gate;
      }
      return db;
    });
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-b2-stale',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    setGuestBackupRuntimeForTests({
      runtime: nodeRuntime,
      root: backupRoot,
      activeDb: dbPath,
    });
    setGuestBackupRebindForTests(async () => {
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-b2-stale',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
    });
    try {
      await closeGuestDatabaseForTests();
      const pending = acquireGuestDatabase();
      await opened;
      const restore = restoreGuestGenerationBackup('gen-1');
      const started = Date.now();
      while (!guestRestoreInProgress()) {
        if (Date.now() - started > 2000) throw new Error('restore did not join the acquisition barrier');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.match(preference(dbPath), /old/);
      release();
      await assert.rejects(() => pending, /sqlitepreview_restore_in_progress/);
      await restore;
      const restoredPreference = await readGuestDocument('anychess.preferences.user.v1');
      assert.match(restoredPreference ?? '', /"language":"fr"/);
      assert.doesNotMatch(restoredPreference ?? '', /old/);
      assert.match(preference(dbPath), /fr/);
    } finally {
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B2 negative control: an acquisition without restore still reads the live preference', async () => {
    const { root, dbPath } = await guestDb('guest-b2-live');
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-b2-live',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    try {
      assert.equal(await readGuestDocument('anychess.preferences.user.v1'), JSON.stringify({ language: 'fr' }));
    } finally {
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B4 rediscovers the two latest valid generations when the published catalog is truncated', async () => {
    const { root, dbPath } = await guestDb('guest-b4-discover');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-discover',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-discover',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      await writeFile(join(backupRoot, 'catalog.json'), '{');
      const catalog = await catalogStateOf(backupRoot);
      assert.equal(catalog.currentId, 'gen-2');
      assert.equal(catalog.previousId, 'gen-1');
      assert.equal((await readPublishedBackup(backupRoot, catalog.currentId!)).id, 'gen-2');
      assert.equal((await readPublishedBackup(backupRoot, catalog.previousId!)).id, 'gen-1');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B4 negative control: a readable catalog keeps its recorded generations', async () => {
    const { root, dbPath } = await guestDb('guest-b4-catalog');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-catalog',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b4-catalog',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      const catalog = await catalogStateOf(backupRoot);
      assert.equal(catalog.currentId, 'gen-2');
      assert.equal(catalog.previousId, 'gen-1');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('B5 refuses illegal SAN, illegal PGN, PGN history mismatch, and impossible counters', async () => {
    const cases: Array<{ name: string; sql: string }> = [
      { name: 'illegal-san', sql: `UPDATE games SET moves_json = '["e4","e4"]'` },
      {
        name: 'illegal-pgn',
        sql: "UPDATE files SET pgn_text = '1. e4 e4 1-0'; UPDATE game_sources SET raw_pgn = '1. e4 e4 1-0'",
      },
      { name: 'history', sql: `UPDATE games SET moves_json = '["d4","d5"]'` },
      {
        name: 'counters',
        sql: `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingLineMastery.v1', '{"version":1,"lines":{"file-essai:line":{"recent":["success"],"totalAttempts":1,"totalSuccesses":9,"lastRevisionAt":"t"}}}')`,
      },
    ];
    for (const item of cases) {
      const { root, dbPath } = await guestDb('guest-b5-strict');
      const backupRoot = join(root, 'backups');
      try {
        await publishGenerationBackup({
          root: backupRoot,
          sourceDb: dbPath,
          spaceId: 'guest-b5-strict',
          generation: '1',
        owner: 'guest',
          id: 'gen-1',
        });
        const live = new DatabaseSync(dbPath);
        live.exec(item.sql);
        live.close();
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-b5-strict',
              generation: '1',
        owner: 'guest',
              id: 'gen-2',
            }),
          /sqlitepreview_backup_business_mismatch/,
        );
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-b5-strict',
              generation: '1',
              owner: 'guest',
              id: 'gen-3',
            }),
          /sqlitepreview_backup_business_mismatch/,
        );
        const catalog = await catalogStateOf(backupRoot);
        assert.equal(catalog.currentId, 'gen-1');
        assert.equal(catalog.previousId, null);
      } finally {
        await removeSqlitePreviewTempRoot(root);
      }
    }
  });

  it('B5 accepts documents and histories produced by the vc6 preference, mastery, and game import paths', async () => {
    const { root, dbPath } = await guestDb('guest-b5-vc6');
    const backupRoot = join(root, 'backups');
    try {
      const imported = importPgnGames(SQLITE_PREVIEW_SYNTHETIC_PGN).imported[0];
      assert.ok(imported);
      const live = new DatabaseSync(dbPath);
      live
        .prepare('UPDATE games SET moves_json = ?, initial_fen = ?, headers_json = ? WHERE id = ?')
        .run(JSON.stringify(imported.moves), imported.initialFen, JSON.stringify(imported.headers), 'game-essai');
      live
        .prepare(`UPDATE files SET pgn_text = ? WHERE id = 'file-essai'`)
        .run('[Event "Essai"]\n\n1. e4 e5 (1... c5) {sicilienne} 2. Nf3 Nc6 *\n');
      live
        .prepare(
          `INSERT INTO kv_docs (key, value) VALUES ('anychess.preferences.user.v1', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run(JSON.stringify({ language: 'fr', preferencesOrigin: 'manual', manualFields: ['language'] }));
      live
        .prepare(
          `INSERT INTO kv_docs (key, value) VALUES ('anychess.preferences.user.v1', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run(JSON.stringify(defaultUserPreferences()));
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingLineMastery.v1', '{"version":1,"lines":{"file-essai:main":{"recent":["success"],"totalAttempts":1,"totalSuccesses":1,"lastRevisionAt":"2026-12-19T00:00:00.000Z"}}}')`,
      );
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('sqlitepreview.opening-mastery.v1', '{"histories":{"file-essai:main":["success"]}}')`,
      );
      live.exec(`INSERT INTO kv_docs (key, value) VALUES ('sqlitepreview.language.v1', 'fr')`);
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('sqlitepreview.progress.v1', '{"openingAttempts":1,"openingSuccesses":1,"classicGames":0}')`,
      );
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('anychess.activitySessions.v1', '{"version":1,"sessions":{}}')`,
      );
      live.exec(
        `INSERT INTO kv_docs (key, value) VALUES ('anychess.openingStats.meta.v1', '{"schemaVersion":1,"batchMonths":[],"tombstones":[],"updatedAt":"2026-12-19T00:00:00.000Z"}')`,
      );
      live.close();
      const manifest = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-b5-vc6',
        generation: '1',
        owner: 'guest',
        id: 'gen-vc6',
      });
      assert.equal(manifest.id, 'gen-vc6');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('saves, backs up, and restores FEN positions produced by the vc6 reader library path', async () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const { root, dbPath } = await guestDb('guest-fen-empty');
    const backupRoot = join(root, 'backups');
    const seed = NodeOpeningsSqlDatabase.open(dbPath);
    await ensureGuestLibrary(seed, 'guest-fen-empty');
    await seed.close();
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened',
      spaceId: 'guest-fen-empty',
      owner: 'guest',
      origin: 'native_blank_v1',
      generation: '1',
      reason: null,
      empty: false,
    });
    try {
      const store = createGuestGameLibraryStore();
      const custom = await saveReaderGameToLibrary({
        game: emptyReaderGame(fen),
        store,
        displayName: 'FEN',
      });
      const start = await saveReaderGameToLibrary({
        game: emptyReaderGame(),
        store,
        displayName: 'Depart',
      });
      assert.equal(custom?.moves.length, 0);
      assert.equal(custom?.initialFen, fen);
      assert.equal(start?.moves.length, 0);
      assert.match(custom?.source.rawPgn ?? '', /\[FEN "/);
      await closeGuestDatabaseForTests();

      const manifest = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-fen-empty',
        generation: '1',
        owner: 'guest',
        id: 'gen-fen',
      });
      assert.equal(manifest.id, 'gen-fen');

      const live = new DatabaseSync(dbPath);
      live.exec(`DELETE FROM game_sources WHERE game_id = '${custom!.id}'`);
      live.exec(`DELETE FROM games WHERE id = '${custom!.id}'`);
      live.close();

      await restoreGenerationToActive({
        root: backupRoot,
        backupId: 'gen-fen',
        activeDb: dbPath,
        expectedSpaceId: 'guest-fen-empty',
        expectedGeneration: '1',
            expectedOwner: 'guest',
      });

      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-fen-empty',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      const restored = createGuestGameLibraryStore();
      const restoredCustom = await restored.getGame(custom!.id);
      const restoredStart = await restored.getGame(start!.id);
      assert.equal(restoredCustom?.initialFen, fen);
      assert.equal(restoredCustom?.moves.length, 0);
      assert.equal(restoredStart?.moves.length, 0);
      assert.equal(restoredStart?.initialFen, emptyReaderGame().initialFen);
    } finally {
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('refuses an empty history whose FEN is illegal, mismatched, or paired with moves', async () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const cases: Array<{ name: string; mutate: (db: DatabaseSync, gameId: string) => void }> = [
      {
        name: 'illegal-fen',
        mutate: (db, gameId) => {
          db.prepare('UPDATE games SET initial_fen = ? WHERE id = ?').run('not-a-fen', gameId);
          db.prepare('UPDATE game_sources SET raw_pgn = ? WHERE game_id = ?').run(
            '[SetUp "1"]\n[FEN "not-a-fen"]\n\n*\n',
            gameId,
          );
        },
      },
      {
        name: 'fen-mismatch',
        mutate: (db, gameId) => {
          db.prepare('UPDATE games SET initial_fen = ? WHERE id = ?').run(
            'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
            gameId,
          );
        },
      },
      {
        name: 'pgn-has-move',
        mutate: (db, gameId) => {
          db.prepare('UPDATE game_sources SET raw_pgn = ? WHERE game_id = ?').run(
            `[SetUp "1"]\n[FEN "${fen}"]\n\n1... c5 *\n`,
            gameId,
          );
        },
      },
      {
        name: 'stored-move',
        mutate: (db, gameId) => {
          db.prepare('UPDATE games SET moves_json = ? WHERE id = ?').run('["e4"]', gameId);
        },
      },
    ];
    for (const item of cases) {
      const { root, dbPath } = await guestDb('guest-fen-negative');
      const backupRoot = join(root, 'backups');
      const seed = NodeOpeningsSqlDatabase.open(dbPath);
      await ensureGuestLibrary(seed, 'guest-fen-negative');
      await seed.close();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-fen-negative',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      try {
        const saved = await saveReaderGameToLibrary({
          game: emptyReaderGame(fen),
          store: createGuestGameLibraryStore(),
          displayName: 'FEN',
        });
        assert.ok(saved);
        await closeGuestDatabaseForTests();
        await publishGenerationBackup({
          root: backupRoot,
          sourceDb: dbPath,
          spaceId: 'guest-fen-negative',
          generation: '1',
        owner: 'guest',
          id: 'gen-1',
        });
        const live = new DatabaseSync(dbPath);
        item.mutate(live, saved!.id);
        live.close();
        await assert.rejects(
          () =>
            publishGenerationBackup({
              root: backupRoot,
              sourceDb: dbPath,
              spaceId: 'guest-fen-negative',
              generation: '1',
        owner: 'guest',
              id: 'gen-2',
            }),
          /sqlitepreview_backup_business_mismatch/,
        );
        assert.equal((await catalogStateOf(backupRoot)).currentId, 'gen-1');
      } finally {
        setGuestDatabaseOpenerForTests(null);
        admitGuestAccessForTests(null);
        await closeGuestDatabaseForTests();
        await removeSqlitePreviewTempRoot(root);
      }
    }
  });

  it('rolls back a restore interrupted after the active database was moved', async () => {
    const { root, dbPath } = await guestDb('guest-step-moved');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-step-moved',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE folders SET name = 'Etape deplacement' WHERE id = 'folder-essai'");
      live.close();
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: backupRoot,
            backupId: 'gen-1',
            activeDb: dbPath,
            expectedSpaceId: 'guest-step-moved',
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
      assert.equal(folderName(dbPath), 'Etape deplacement');
      assert.equal(await resumeInterruptedRestore(backupRoot, dbPath), 'idle');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });
});
