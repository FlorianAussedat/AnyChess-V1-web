import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  syncAckProof,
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
      const proof = syncAckProof(gameOps[0]!);
      await acknowledgeSyncOp(reader, gameOps[0]!.op_id, proof);
      const acked = await reader.getFirst<{ status: string; ack_proof: string }>(
        `SELECT status, ack_proof FROM sync_outbox WHERE op_id = ?`,
        [gameOps[0]!.op_id],
      );
      assert.equal(acked?.status, 'acked');
      assert.equal(acked?.ack_proof, proof);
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
           digest, payload, status, created_at, updated_at, attempt_count, origin_install_id)
         VALUES ('op-pending', 'guest', 'preview', 1, 'game', 'game_1', 'update', 2, 1,
           'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{"id":"game_1"}', 'pending', 1, 1, 0, 'install')`,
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
      assert.equal(checkpoint?.invalidated, 1);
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
      const guest = await listPendingSyncOps(db, 'guest');
      assert.equal(guest.length, 1);
      await assert.rejects(() => listPendingSyncOps(db, 'acct-b'), /sqlitepreview_sync_owner_mismatch/);
    });
  });
});
