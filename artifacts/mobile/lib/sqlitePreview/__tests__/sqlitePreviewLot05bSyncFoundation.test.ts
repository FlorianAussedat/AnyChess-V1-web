import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { ensureOpeningsSchema } from '../../openingsSqlite/installOpeningsDdl.ts';
import { ensureGameLibrarySchema } from '../../gameLibrary/sqlite/ensureGameLibrarySchema.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
} from '../constants.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { readNativeIdentity } from '../schemaGuard.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';
import { migrateSqlitePreviewSchema, setSyncMigrationFaultsForTests } from '../sync/migrate.ts';
import {
  acknowledgeSyncOp,
  armLocalSyncFoundation,
  isLocalSyncArmed,
  listPendingSyncOps,
  markSyncOpInFlight,
  readSyncInstallId,
  setSyncMutationFaultForTests,
} from '../sync/outbox.ts';
import {
  captureSyncStateBeforeRestore,
  reconcileSyncStateAfterRestore,
} from '../sync/restore.ts';
import { SYNC_FOUNDATION_TABLES } from '../sync/schema.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { admitGuestAccessForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { publishOwnerSession, resetOwnerSessionForTests } from '../ownerSessionContext.ts';

const COMMENTED = `[Event "Lot 05B"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 {Centre} e5 *
`;

async function withDb(run: (db: NodeOpeningsSqlDatabase, path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'lot05b-'));
  const path = join(root, 'probe.db');
  const db = NodeOpeningsSqlDatabase.open(path);
  try {
    await run(db, path);
  } finally {
    setSyncMigrationFaultsForTests(null);
    setSyncMutationFaultForTests(null);
    await db.close().catch(() => undefined);
    await removeSqlitePreviewTempRoot(root);
  }
}

async function stampV1(db: NodeOpeningsSqlDatabase, spaceId: string) {
  await ensureOpeningsSchema(db);
  await ensureGameLibrarySchema(db);
  const rows: Array<[string, string]> = [
    [SQLITE_PREVIEW_META.origin, SQLITE_PREVIEW_ORIGIN],
    [SQLITE_PREVIEW_META.spaceId, spaceId],
    [SQLITE_PREVIEW_META.owner, SQLITE_PREVIEW_OWNER],
    [SQLITE_PREVIEW_META.generation, '1'],
    [SQLITE_PREVIEW_META.schema, '1'],
    ['library.active_backend', 'sqlite_v1'],
  ];
  for (const [key, value] of rows) {
    await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, value]);
  }
}

describe('Lot 05B local sync foundation', () => {
  it('creates a blank database at schema 2 with empty sync tables', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot05b-blank-'));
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
      createSpaceId: () => 'guest-05b',
    };
    try {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      const identity = await readNativeIdentity(db);
      assert.equal(identity.schema, SQLITE_PREVIEW_SCHEMA);
      assert.equal(await isLocalSyncArmed(db), false);
      for (const table of SYNC_FOUNDATION_TABLES) {
        const row = await db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
        if (table === 'sync_meta') assert.ok(Number(row?.n) >= 4);
        else assert.equal(Number(row?.n), 0);
      }
      await db.close();
      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.spaceId, 'guest-05b');
    } finally {
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('migrates a filled vc5 schema 1 database and keeps user rows', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-v1');
      await db.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES ('space-v1', 1, 'folder_keep', 'Conservé', NULL, NULL, NULL, 1, 1, 1)`,
      );
      const result = await migrateSqlitePreviewSchema(db);
      assert.equal(result, 'migrated');
      const again = await migrateSqlitePreviewSchema(db);
      assert.equal(again, 'unchanged');
      const folder = await db.getFirst<{ name: string }>(`SELECT name FROM game_folders WHERE id = 'folder_keep'`);
      assert.equal(folder?.name, 'Conservé');
      const schema = await db.getFirst<{ value: string }>(
        `SELECT value FROM meta WHERE key = ?`,
        [SQLITE_PREVIEW_META.schema],
      );
      assert.equal(schema?.value, '2');
      const columns = await db.getAll<{ name: string }>('PRAGMA table_info(game_annotations)');
      assert.ok(columns.some((column) => column.name === 'revision'));
    });
  });

  it('rolls back an interrupted migration and refuses a failed migration without emptying the database', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-fail');
      await db.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES ('space-fail', 1, 'folder_keep', 'Intact', NULL, NULL, NULL, 1, 1, 1)`,
      );
      setSyncMigrationFaultsForTests({
        beforeCommit: () => {
          throw new Error('interrupted');
        },
      });
      await assert.rejects(() => migrateSqlitePreviewSchema(db), /interrupted/);
      setSyncMigrationFaultsForTests(null);
      const schema = await db.getFirst<{ value: string }>(
        `SELECT value FROM meta WHERE key = ?`,
        [SQLITE_PREVIEW_META.schema],
      );
      assert.equal(schema?.value, '1');
      const folder = await db.getFirst<{ name: string }>(`SELECT name FROM game_folders WHERE id = 'folder_keep'`);
      assert.equal(folder?.name, 'Intact');
      const sync = await db.getFirst<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_outbox'`,
      );
      assert.equal(sync, null);

      setSyncMigrationFaultsForTests({ failWith: new Error('database or disk is full') });
      await assert.rejects(() => migrateSqlitePreviewSchema(db), /sqlitepreview_storage_full/);
      setSyncMigrationFaultsForTests(null);
      const still = await db.getFirst<{ value: string }>(
        `SELECT value FROM meta WHERE key = ?`,
        [SQLITE_PREVIEW_META.schema],
      );
      assert.equal(still?.value, '1');
    });
  });

  it('records folder, game and persisted comment in the same transaction when armed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot05b-lib-'));
    const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
    try {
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
        createSpaceId: () => 'guest-lib-05b',
      };
      const space = await openOrCreateGuestSpace(deps);
      assert.equal(space.status, 'created');
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: space.spaceId,
        owner: 'guest',
        origin: SQLITE_PREVIEW_ORIGIN,
        generation: '1',
        reason: null,
        empty: true,
      });
      const session = publishOwnerSession({
        owner: 'guest',
        spaceId: space.spaceId!,
        generation: '1',
        epoch: 1,
      });
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await armLocalSyncFoundation(db);
      await db.close();

      const store = createGuestGameLibraryStore(session);
      const folder = await store.createFolder('Ouvertures');
      const imported = await store.importPgnText(COMMENTED, 'lot05b.pgn', { folderId: folder.id });
      assert.equal(imported.imported.length, 1);
      const game = imported.imported[0]!;
      assert.match(game.moves[0]?.comment ?? '', /Centre/);

      const reader = NodeOpeningsSqlDatabase.open(dbPath);
      const annotation = await reader.getFirst<{ payload_json: string; revision: number }>(
        `SELECT payload_json, revision FROM game_annotations WHERE game_id = ? AND kind = 'move-comment:1'`,
        [game.id],
      );
      assert.match(annotation?.payload_json ?? '', /Centre/);
      const pending = await listPendingSyncOps(reader, 'guest');
      assert.ok(pending.some((op) => op.entity_kind === 'folder' && op.entity_id === folder.id));
      assert.ok(pending.some((op) => op.entity_kind === 'game' && op.entity_id === game.id));
      assert.ok(pending.some((op) => op.entity_kind === 'annotation'));
      const firstGameOp = pending.find((op) => op.entity_kind === 'game')!;
      await store.renameGame(game.id, 'Partie annotée');
      const afterRename = await listPendingSyncOps(reader, 'guest');
      const gameOps = afterRename.filter((op) => op.entity_kind === 'game' && op.entity_id === game.id);
      assert.equal(gameOps.length, 1);
      assert.equal(gameOps[0]?.op_id, firstGameOp.op_id);
      assert.match(gameOps[0]?.payload ?? '', /Partie annotée/);

      await markSyncOpInFlight(reader, gameOps[0]!.op_id);
      await store.moveGame(game.id, null);
      const afterMove = await listPendingSyncOps(reader, 'guest');
      assert.equal(afterMove.filter((op) => op.entity_id === game.id && op.entity_kind === 'game').length, 2);

      await assert.rejects(() => acknowledgeSyncOp(reader, gameOps[0]!.op_id, ''), /sqlitepreview_sync_ack_unproven/);
      await acknowledgeSyncOp(reader, gameOps[0]!.op_id, gameOps[0]!.digest);
      const acked = await reader.getFirst<{ status: string; ack_proof: string }>(
        `SELECT status, ack_proof FROM sync_outbox WHERE op_id = ?`,
        [gameOps[0]!.op_id],
      );
      assert.equal(acked?.status, 'acked');
      assert.equal(acked?.ack_proof, gameOps[0]!.digest);
      await reader.close();

      const reopened = NodeOpeningsSqlDatabase.open(dbPath);
      const still = await listPendingSyncOps(reopened, 'guest');
      assert.ok(still.length >= 1);
      await reopened.close();
    } finally {
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      resetOwnerSessionForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('rolls back the business write when the outbox insert fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot05b-atomic-'));
    const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
    try {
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
        createSpaceId: () => 'guest-atomic',
      };
      const space = await openOrCreateGuestSpace(deps);
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: space.spaceId,
        owner: 'guest',
        origin: SQLITE_PREVIEW_ORIGIN,
        generation: '1',
        reason: null,
        empty: true,
      });
      const session = publishOwnerSession({
        owner: 'guest',
        spaceId: space.spaceId!,
        generation: '1',
        epoch: 1,
      });
      const arm = NodeOpeningsSqlDatabase.open(dbPath);
      await armLocalSyncFoundation(arm);
      await arm.close();
      setSyncMutationFaultForTests('outbox');
      const store = createGuestGameLibraryStore(session);
      await assert.rejects(() => store.createFolder('Doit échouer'), /sqlitepreview_sync_outbox_failed/);
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      const folder = await db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM game_folders WHERE name = 'Doit échouer'`,
      );
      const ops = await db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_outbox`);
      assert.equal(Number(folder?.n), 0);
      assert.equal(Number(ops?.n), 0);
      await db.close();
    } finally {
      setSyncMutationFaultForTests(null);
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      resetOwnerSessionForTests();
      await removeSqlitePreviewTempRoot(root);
    }
  });

  it('keeps pending operations and the local install id across a restore reconciliation', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-restore');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const install = await readSyncInstallId(db);
      await db.run(
        `INSERT INTO sync_outbox
          (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
           digest, payload, status, created_at, updated_at, attempt_count)
         VALUES ('op-pending', 'guest', 'preview', 1, 'game', 'game_1', 'update', 2, 1,
           'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{"id":"game_1"}', 'pending', 1, 1, 0)`,
      );
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run(`DELETE FROM sync_outbox`);
      await db.run(`UPDATE sync_meta SET value = 'install-other-device' WHERE key = 'install_id'`);
      await reconcileSyncStateAfterRestore(db, preserved);
      assert.equal(await readSyncInstallId(db), install);
      const restored = await db.getFirst<{ status: string; payload: string }>(
        `SELECT status, payload FROM sync_outbox WHERE op_id = 'op-pending'`,
      );
      assert.equal(restored?.status, 'conflict');
      assert.match(restored?.payload ?? '', /game_1/);
      const checkpoint = await db.getFirst<{ invalidated: number }>(
        `SELECT invalidated FROM sync_checkpoint WHERE owner_id = 'guest'`,
      );
      assert.equal(checkpoint, null);
    });
  });

  it('does not change the logical digest when only technical sync rows change', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-digest');
      await migrateSqlitePreviewSchema(db);
      const before = await sqliteCloudLogicalDigest(db);
      await armLocalSyncFoundation(db);
      await db.run(
        `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at)
         VALUES ('guest', 'preview', '9', 3, 0, 1)`,
      );
      const after = await sqliteCloudLogicalDigest(db);
      assert.equal(after, before);
      await db.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES ('space-digest', 1, 'folder_biz', 'Métier', NULL, NULL, NULL, 1, 1, 1)`,
      );
      const business = await sqliteCloudLogicalDigest(db);
      assert.notEqual(business, before);
    });
  });

  it('isolates outbox rows by owner and does not record while disarmed', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-iso');
      await migrateSqlitePreviewSchema(db);
      assert.equal(await isLocalSyncArmed(db), false);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      const skipped = await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_a',
        opKind: 'create',
        localRevision: 1,
        payload: '{}',
      });
      assert.equal(skipped, null);
      await armLocalSyncFoundation(db);
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_a',
        opKind: 'create',
        localRevision: 1,
        payload: '{"owner":"guest"}',
      });
      await assert.rejects(
        () =>
          recordSyncMutation(db, {
            ownerId: 'acct-b',
            entityKind: 'folder',
            entityId: 'folder_a',
            opKind: 'create',
            localRevision: 1,
            payload: '{"owner":"b"}',
          }),
        /sqlitepreview_sync_owner_mismatch/,
      );
      await db.run(
        `INSERT INTO sync_outbox
          (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
           digest, payload, status, created_at, updated_at, attempt_count)
         VALUES ('op-b', 'acct-b', 'preview', 9, 'folder', 'folder_a', 'create', 1, 0,
           'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '{"owner":"b"}', 'pending', 1, 1, 0)`,
      );
      const guest = await listPendingSyncOps(db, 'guest');
      const other = await listPendingSyncOps(db, 'acct-b');
      assert.equal(guest.length, 1);
      assert.equal(other.length, 1);
      assert.notEqual(guest[0]?.payload, other[0]?.payload);
    });
  });

  it('migrates a schema 1 backup before reconciling preserved operations', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-v1-restore');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_v1',
        opKind: 'create',
        localRevision: 1,
        payload: '{"id":"folder_v1"}',
      });
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run(`UPDATE meta SET value = '1' WHERE key = ?`, [SQLITE_PREVIEW_META.schema]);
      await db.exec('DROP TABLE sync_outbox');
      await reconcileSyncStateAfterRestore(db, preserved);
      const schema = await db.getFirst<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        SQLITE_PREVIEW_META.schema,
      ]);
      assert.equal(schema?.value, '2');
      const row = await db.getFirst<{ status: string; payload: string }>(
        `SELECT status, payload FROM sync_outbox WHERE entity_id = 'folder_v1'`,
      );
      assert.equal(row?.status, 'conflict');
      assert.match(row?.payload ?? '', /folder_v1/);
    });
  });

  it('keeps both coalesced versions when restore meets the same op_id', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-coalesce');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      const opId = await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_1',
        opKind: 'update',
        localRevision: 1,
        payload: '{"rev":1}',
      });
      const backup = await db.getFirst<{ payload: string; local_revision: number }>(
        `SELECT payload, local_revision FROM sync_outbox WHERE op_id = ?`,
        [opId],
      );
      assert.equal(backup?.local_revision, 1);
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_1',
        opKind: 'update',
        localRevision: 2,
        payload: '{"rev":2}',
      });
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run(`UPDATE sync_outbox SET local_revision = 1, payload = '{"rev":1}' WHERE op_id = ?`, [opId]);
      await reconcileSyncStateAfterRestore(db, preserved);
      const row = await db.getFirst<{ status: string; payload: string }>(
        `SELECT status, payload FROM sync_outbox WHERE op_id = ?`,
        [opId],
      );
      assert.equal(row?.status, 'conflict');
      assert.match(row?.payload ?? '', /"rev":1/);
      const conflict = await db.getFirst<{ local_payload: string; remote_payload: string }>(
        `SELECT local_payload, remote_payload FROM sync_conflicts WHERE entity_id = 'folder_1'`,
      );
      assert.match(conflict?.local_payload ?? '', /"rev":2/);
      assert.match(conflict?.remote_payload ?? '', /"rev":1/);
    });
  });

  it('advances sequences after restore so later mutations stay unique', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-seq');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'game',
        entityId: 'game_1',
        opKind: 'update',
        localRevision: 1,
        payload: '{"id":"game_1"}',
      });
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_2',
        opKind: 'create',
        localRevision: 1,
        payload: '{"id":"folder_2"}',
      });
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run(`DELETE FROM sync_outbox WHERE entity_id = 'folder_2'`);
      await db.run(`UPDATE sync_meta SET value = '2' WHERE key = 'next_seq'`);
      await reconcileSyncStateAfterRestore(db, preserved);
      const folder = await db.getFirst<{ seq: number; status: string }>(
        `SELECT seq, status FROM sync_outbox WHERE entity_id = 'folder_2'`,
      );
      assert.equal(folder?.status, 'conflict');
      for (let index = 0; index < 3; index += 1) {
        await recordSyncMutation(db, {
          ownerId: 'guest',
          entityKind: 'folder',
          entityId: `folder_new_${index}`,
          opKind: 'create',
          localRevision: 1,
          payload: `{"n":${index}}`,
        });
      }
      const seqs = await db.getAll<{ seq: number }>(`SELECT seq FROM sync_outbox WHERE owner_id = 'guest'`);
      assert.equal(new Set(seqs.map((row) => row.seq)).size, seqs.length);
      const next = await db.getFirst<{ value: string }>(`SELECT value FROM sync_meta WHERE key = 'next_seq'`);
      assert.ok(Number(next?.value) > Math.max(...seqs.map((row) => row.seq)));
    });
  });

  it('renumbers two operations that share a sequence', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-dup');
      await migrateSqlitePreviewSchema(db);
      await db.exec('DROP INDEX IF EXISTS idx_sync_outbox_owner_status_seq');
      await db.run(
        `INSERT INTO sync_outbox
          (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
           digest, payload, status, created_at, updated_at, attempt_count)
         VALUES ('op-a', 'guest', 'preview', 1, 'game', 'game_a', 'update', 1, 0,
           'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{}', 'pending', 1, 1, 0)`,
      );
      await db.exec(`
        CREATE TABLE sync_outbox_dup AS SELECT * FROM sync_outbox;
        DROP TABLE sync_outbox;
        ALTER TABLE sync_outbox_dup RENAME TO sync_outbox;
      `);
      await db.run(
        `INSERT INTO sync_outbox
          (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
           digest, payload, status, created_at, updated_at, attempt_count)
         VALUES ('op-b', 'guest', 'preview', 1, 'folder', 'folder_b', 'create', 1, 0,
           'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '{}', 'pending', 1, 1, 0)`,
      );
      const { repairSyncSequences } = await import('../sync/restore.ts');
      await repairSyncSequences(db);
      const seqs = await db.getAll<{ seq: number }>(`SELECT seq FROM sync_outbox ORDER BY op_id`);
      assert.equal(new Set(seqs.map((row) => row.seq)).size, 2);
      await armLocalSyncFoundation(db);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'game',
        entityId: 'game_c',
        opKind: 'create',
        localRevision: 1,
        payload: '{}',
      });
    });
  });

  it('refuses to leave an unresolved conflict or rewrite a sent operation', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-life');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const outbox = await import('../sync/outbox.ts');
      const opId = await outbox.recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'game',
        entityId: 'game_1',
        opKind: 'update',
        localRevision: 1,
        payload: '{"v":1}',
      });
      await outbox.markSyncOpInFlight(db, opId!);
      const sent = await db.getFirst<{ payload: string; digest: string }>(
        `SELECT payload, digest FROM sync_outbox WHERE op_id = ?`,
        [opId],
      );
      await outbox.recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'game',
        entityId: 'game_1',
        opKind: 'update',
        localRevision: 2,
        payload: '{"v":2}',
      });
      const still = await db.getFirst<{ payload: string; status: string }>(
        `SELECT payload, status FROM sync_outbox WHERE op_id = ?`,
        [opId],
      );
      assert.equal(still?.payload, sent?.payload);
      assert.equal(still?.status, 'in_flight');
      await outbox.acknowledgeSyncOp(db, opId!, sent!.digest);
      await assert.rejects(() => outbox.markSyncOpRetry(db, opId!, 'late'), /sqlitepreview_sync_transition_refused/);
      await assert.rejects(() => outbox.markSyncOpInFlight(db, opId!), /sqlitepreview_sync_transition_refused/);
      await db.run(`UPDATE sync_outbox SET status = 'conflict' WHERE entity_id = 'game_1' AND status = 'pending'`);
      const before = await db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM sync_outbox WHERE entity_id = 'game_1' AND status = 'pending'`,
      );
      await outbox.recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'game',
        entityId: 'game_1',
        opKind: 'update',
        localRevision: 3,
        payload: '{"v":3}',
      });
      const pending = await db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM sync_outbox WHERE entity_id = 'game_1' AND status = 'pending'`,
      );
      assert.equal(Number(pending?.n), Number(before?.n));
      const conflict = await db.getFirst<{ status: string }>(
        `SELECT status FROM sync_outbox WHERE entity_id = 'game_1' AND status = 'conflict'`,
      );
      assert.equal(conflict?.status, 'conflict');
    });
  });

  it('records a tombstone recreation as a conflict', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-tomb');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const { recordSyncMutation } = await import('../sync/outbox.ts');
      await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_gone',
        opKind: 'delete',
        localRevision: 2,
        payload: '{"deleted":true}',
      });
      await db.run(`UPDATE sync_outbox SET status = 'acked', ack_proof = digest WHERE entity_id = 'folder_gone'`);
      const created = await recordSyncMutation(db, {
        ownerId: 'guest',
        entityKind: 'folder',
        entityId: 'folder_gone',
        opKind: 'create',
        localRevision: 3,
        payload: '{"id":"folder_gone"}',
      });
      const row = await db.getFirst<{ status: string }>(`SELECT status FROM sync_outbox WHERE op_id = ?`, [created]);
      assert.equal(row?.status, 'conflict');
      const tomb = await db.getFirst<{ entity_id: string }>(
        `SELECT entity_id FROM sync_tombstones WHERE entity_id = 'folder_gone'`,
      );
      assert.equal(tomb?.entity_id, 'folder_gone');
    });
  });

  it('refuses a mutation when the runtime variant does not match the database', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-env');
      await migrateSqlitePreviewSchema(db);
      await armLocalSyncFoundation(db);
      const previous = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'dev';
      try {
        const { recordSyncMutation } = await import('../sync/outbox.ts');
        await assert.rejects(
          () =>
            recordSyncMutation(db, {
              ownerId: 'guest',
              entityKind: 'folder',
              entityId: 'folder_env',
              opKind: 'create',
              localRevision: 1,
              payload: '{}',
            }),
          /sqlitepreview_sync_app_mismatch/,
        );
      } finally {
        if (previous == null) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
        else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previous;
      }
    });
  });

  it('classifies every schema 2 table for the logical digest', async () => {
    await withDb(async (db) => {
      await stampV1(db, 'space-cover');
      await migrateSqlitePreviewSchema(db);
      const { SQLITE_CLOUD_DIGEST_EXCLUDED_TABLES } = await import('../sqliteCloudLogicalDigest.ts');
      const tables = await db.getAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
      );
      const business = new Set([
        'meta',
        'folders',
        'files',
        'kv_docs',
        'game_library_meta',
        'game_folders',
        'games',
        'game_sources',
        'game_annotations',
        'game_deleted_entities',
        'sync_deleted',
        'migration_operations',
      ]);
      for (const table of tables) {
        const excluded = (SQLITE_CLOUD_DIGEST_EXCLUDED_TABLES as readonly string[]).includes(table.name);
        assert.ok(business.has(table.name) || excluded, table.name);
        const columns = await db.getAll<{ name: string }>(`PRAGMA table_info(${table.name})`);
        assert.ok(columns.length > 0, table.name);
      }
      const annotation = await db.getAll<{ name: string }>('PRAGMA table_info(game_annotations)');
      assert.ok(annotation.some((column) => column.name === 'revision'));
      const before = await sqliteCloudLogicalDigest(db);
      await db.exec('PRAGMA foreign_keys = OFF');
      await db.run(
        `INSERT INTO game_annotations (workspace_id, generation, game_id, kind, payload_json, updated_at, revision)
         VALUES ('space-cover', 1, 'game_x', 'note', '{}', 1, 4)`,
      );
      const changed = await sqliteCloudLogicalDigest(db);
      assert.notEqual(changed, before);
      await db.run(`UPDATE game_annotations SET revision = 5 WHERE game_id = 'game_x'`);
      const revised = await sqliteCloudLogicalDigest(db);
      assert.notEqual(revised, changed);
    });
  });

  it('resumes local and cloud reconciliation after process death, twice', async () => {
    const probe = join(dirname(fileURLToPath(import.meta.url)), 'syncReconcileCrash.probe.ts');
    for (const mode of ['after-capture', 'after-swap', 'after-reconcile'] as const) {
      for (const pathName of ['local', 'cloud'] as const) {
        const root = await mkdtemp(join(tmpdir(), `lot05b-${pathName}-${mode}-`));
        const activeDb = join(root, 'live.db');
        const backupDb = join(root, 'backup.db');
        try {
          const live = NodeOpeningsSqlDatabase.open(activeDb);
          await stampV1(live, `space-${pathName}`);
          await migrateSqlitePreviewSchema(live);
          await armLocalSyncFoundation(live);
          const { recordSyncMutation } = await import('../sync/outbox.ts');
          await recordSyncMutation(live, {
            ownerId: 'guest',
            entityKind: 'folder',
            entityId: 'folder_keep',
            opKind: 'update',
            localRevision: 1,
            payload: '{"rev":1}',
          });
          await live.close();
          await copyFile(activeDb, backupDb);
          const later = NodeOpeningsSqlDatabase.open(activeDb);
          await recordSyncMutation(later, {
            ownerId: 'guest',
            entityKind: 'folder',
            entityId: 'folder_keep',
            opKind: 'update',
            localRevision: 2,
            payload: '{"rev":2}',
          });
          await later.close();

          const crashed = spawnSync(
            process.execPath,
            ['--experimental-strip-types', '--import', './scripts/register-tsx-loader.mjs', probe, activeDb, backupDb, mode],
            { cwd: join(dirname(fileURLToPath(import.meta.url)), '../../..'), encoding: 'utf8' },
          );
          assert.equal(crashed.status, 77, crashed.stderr || crashed.stdout);

          for (let restart = 0; restart < 2; restart += 1) {
            const resumed = spawnSync(
              process.execPath,
              [
                '--experimental-strip-types',
                '--import',
                './scripts/register-tsx-loader.mjs',
                probe,
                activeDb,
                backupDb,
                'resume',
              ],
              { cwd: join(dirname(fileURLToPath(import.meta.url)), '../../..'), encoding: 'utf8' },
            );
            assert.equal(resumed.status, 0, resumed.stderr || resumed.stdout);
          }

          const check = NodeOpeningsSqlDatabase.open(activeDb);
          const conflict = await check.getFirst<{ local_payload: string; remote_payload: string }>(
            `SELECT local_payload, remote_payload FROM sync_conflicts WHERE entity_id = 'folder_keep'`,
          );
          const row = await check.getFirst<{ status: string; payload: string }>(
            `SELECT status, payload FROM sync_outbox WHERE entity_id = 'folder_keep'`,
          );
          await check.close();
          if (mode === 'after-capture') {
            assert.match(row?.payload ?? '', /"rev":2/);
            assert.equal(row?.status, 'pending');
          } else {
            assert.equal(row?.status, 'conflict');
            assert.match(conflict?.local_payload ?? '', /"rev":2/);
            assert.match(conflict?.remote_payload ?? '', /"rev":1/);
          }
        } finally {
          await removeSqlitePreviewTempRoot(root);
        }
      }
    }
  });
});
