import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { publishGenerationBackup } from '../../generationBackupProtocol.ts';
import { acquireGuestDatabase, admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../../guestAccess.ts';
import { restoreGuestGenerationBackup, setGuestBackupRebindForTests, setGuestBackupRuntimeForTests } from '../../guestBackupSession.ts';
import { validateGuestSnapshot } from '../../guestSnapshotValidate.ts';
import { createNodeGenerationBackupRuntime } from '../../nodeBackupRuntime.ts';
import { requireActiveOwnerSession, resetOwnerSessionForTests } from '../../ownerSessionContext.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../../sqliteCloudBackupSession.ts';
import { assertSyncFoundationScope, readSyncMeta } from '../../sync/migrate.ts';
import { listSyncConflictVersions, readSyncInstallId } from '../../sync/outbox.ts';
import { LibrarySyncClient } from '../../sync/remote/libraryClient.ts';
import { SYNC_META_RESTORE_EPOCH } from '../../sync/schema.ts';
import { FEN_PGN, PLAIN_PGN, replaceLine, RICH_PGN } from '../lot05d1Fixture.ts';
import { bindCloud, bindLocal, bootRecovery, OWNER, paths, USER } from '../syncRestoreFixture.ts';
import { code, converged, localWorld, pgn, settle, trio, Installation, type LocalWorld } from './fixture.ts';
import { backupSpace, createAccount, deleteAccount, entities, entity, FaultProxy, signIn, space, sql, type Account } from './stack.ts';

async function unbind() {
  setSqliteCloudBackupContextForTests(null);
  setGuestBackupRuntimeForTests(null);
  setGuestBackupRebindForTests(null);
  await closeGuestDatabaseForTests();
  setGuestDatabaseOpenerForTests(null);
  admitGuestAccessForTests(null);
  resetOwnerSessionForTests();
}
afterEach(unbind);

type Kind = 'local' | 'cloud';

/** An installation whose database sits where the product backup flows expect it. */
async function withBackups(run: (ctx: {
  w: LocalWorld; account: Account; a: Installation; b: Installation;
  backup: (kind: Kind) => Promise<string>;
  restore: (kind: Kind, id: string) => Promise<void>;
  crash: (kind: Kind, id: string, mode: string) => Promise<string>;
}) => Promise<void>) {
  await localWorld(async (w) => {
    const account = await createAccount(USER);
    const dir = join(w.dir, 'product');
    await mkdir(dir);
    const session = await signIn(account);
    const proxy = await FaultProxy.start();
    const a = new Installation(paths(dir).activeDb, account.id, 'space-a', session.transport());
    a.session = session;
    a.proxy = proxy;
    await a.open();
    a.connect();
    const b = await w.install(account);
    await a.sync();
    await b.sync();
    let n = 0;
    const closed = async <T>(work: () => Promise<T>) => {
      await a.db.close();
      try {
        return await work();
      } finally {
        await unbind();
        await a.open();
        a.connect();
      }
    };
    try {
      await run({
        w, account, a, b,
        backup: (kind) => closed(async () => {
          const runtime = createNodeGenerationBackupRuntime();
          if (kind === 'local') {
            return (await publishGenerationBackup(runtime, { root: paths(dir).root, sourceDb: a.path, spaceId: a.space, generation: '1', owner: OWNER, id: `gen-${++n}` })).id;
          }
          bindCloud(dir, runtime, a.space);
          return (await createSqliteCloudBackup()).meta.id;
        }),
        restore: (kind, id) => closed(async () => {
          const runtime = createNodeGenerationBackupRuntime();
          if (kind === 'local') {
            bindLocal(dir, runtime, OWNER, a.space);
            await restoreGuestGenerationBackup(id);
          } else {
            bindCloud(dir, runtime, a.space);
            await restoreSqliteCloudBackup(id);
          }
        }),
        crash: (kind, id, mode) => closed(async () => {
          const child = spawnSync(process.execPath, [
            '--experimental-strip-types', '--import', fileURLToPath(new URL('../../../../scripts/register-tsx-loader.mjs', import.meta.url)),
            fileURLToPath(new URL('../syncReconcileCrash.probe.ts', import.meta.url)), dir, kind, mode, id, OWNER, a.space,
          ], { encoding: 'utf8', timeout: 60_000 });
          assert.equal(child.status, 77, child.stderr);
          return bootRecovery(dir, OWNER, a.space);
        }),
      });
      await assertSyncFoundationScope(a.db, a.owner);
    } finally {
      await a.db.close().catch(() => undefined);
      await proxy.close();
      deleteAccount(account);
    }
  });
}

const checkpoint = (d: Installation) => d.db.getFirst<{ pull_cursor: string; invalidated: number }>('SELECT pull_cursor, invalidated FROM sync_checkpoint');

describe('05D.2A backups and restore', () => {
  for (const kind of ['local', 'cloud'] as const) {
    it(`${kind}: restores an old backup and returns to the current server state`, async () => {
      await withBackups(async ({ account, a, b, backup, restore }) => {
        const game = await a.import(RICH_PGN);
        await settle([a, b]);
        const install = await readSyncInstallId(a.db);
        const id = await backup(kind);
        await b.store.renameGame(game.id, 'Après');
        const added = await b.import(PLAIN_PGN);
        await settle([b, a]);
        const head = space(account.id)!.head;
        await restore(kind, id);
        assert.equal(await readSyncInstallId(a.db), install);
        assert.equal(await readSyncMeta(a.db, SYNC_META_RESTORE_EPOCH), '1');
        assert.equal(Number((await checkpoint(a))!.invalidated), 1);
        assert.equal(await a.store.getGame(added.id), null);
        const r = await a.sync({});
        assert.equal(r.mode, 'restore');
        assert.equal(r.pushed, 0);
        assert.equal(space(account.id)!.head, head);
        assert.equal(Number((await checkpoint(a))!.invalidated), 0);
        await converged([a, b]);
      });
    });

    it(`${kind}: keeps every outbox state across a restore`, async () => {
      await withBackups(async ({ account, a, b, backup, restore }) => {
        const games: string[] = [];
        for (let i = 0; i < 5; i++) games.push((await a.import(pgn(i))).id);
        await settle([a, b]);
        const [conflicted, retried, flying, pending, acked] = games as [string, string, string, string, string];

        await b.store.renameGame(conflicted, 'B');
        await b.sync({});
        await a.store.renameGame(conflicted, 'A');
        await a.sync({});
        await a.store.renameGame(retried, 'retry');
        a.proxy.fault('push', { kind: 'drop-before' });
        await assert.rejects(a.sync({}), code('unavailable'));
        await a.store.renameGame(flying, 'flying');
        const flyingOp = (await a.pending()).find((o) => o.entity_id === flying)!;
        await a.db.run("UPDATE sync_outbox SET status = 'in_flight', attempt_count = 1 WHERE op_id = ?", [flyingOp.op_id]);
        await a.store.renameGame(pending, 'pending');
        const states = new Set((await a.ops()).map((o) => o.status));
        assert.deepEqual([...states].sort(), ['acked', 'conflict', 'in_flight', 'pending', 'retry']);
        const before = await a.ops();
        const id = await backup(kind);

        await a.store.renameGame(acked, 'later');
        await restore(kind, id);
        const after = await a.ops();
        for (const op of before) assert.ok(after.some((o) => o.op_id === op.op_id), op.status);
        for (const op of before.filter((o) => o.status === 'acked')) {
          assert.equal(after.find((o) => o.op_id === op.op_id)!.ack_proof, op.ack_proof);
        }
        const head = space(account.id)!.head;
        const r = await a.sync({});
        assert.equal(r.mode, 'restore');
        // Only the unsent operation present unchanged on both sides may still be published.
        assert.equal(r.pushed, 1);
        assert.equal(space(account.id)!.head, head + 1);
        assert.equal(JSON.parse(entity(account.id, 'game', pending)!.payload).displayName, 'pending');
        for (const [g, text] of [[conflicted, '"A"'], [retried, 'retry'], [flying, 'flying'], [acked, 'later']] as const) {
          const kept = (await listSyncConflictVersions(a.db, a.owner, 'game', g)).map((v) => v.payload).join('\n');
          assert.ok(kept.includes(text), text);
        }
        assert.equal(JSON.parse(entity(account.id, 'game', conflicted)!.payload).displayName, 'B');
        assert.equal(entity(account.id, 'game', retried)!.revision, 1);
        assert.equal(entity(account.id, 'game', flying)!.revision, 1);
        assert.equal(entity(account.id, 'game', acked)!.revision, 1);
        await a.restart();
        const again = await a.sync({});
        assert.equal(again.pushed, 0);
        await validateGuestSnapshot(a.db, a.space, '1', a.owner);
      });
    });

    it(`${kind}: preserves divergent operations and resumes an interrupted restore`, async () => {
      await withBackups(async ({ account, a, b, backup, crash }) => {
        const game = await a.import(PLAIN_PGN);
        await settle([a, b]);
        await a.store.renameGame(game.id, 'sauvegarde');
        const id = await backup(kind);
        await a.store.renameGame(game.id, 'courant');
        const head = space(account.id)!.head;
        await crash(kind, id, 'during-reconcile');
        const kept = (await listSyncConflictVersions(a.db, a.owner, 'game', game.id)).map((v) => v.payload).join('\n');
        assert.match(kept, /sauvegarde/);
        assert.match(kept, /courant/);
        a.proxy.fault('snapshot', { kind: 'drop-after' });
        await assert.rejects(a.sync({}), code('unavailable'));
        await a.restart();
        const r = await a.sync({});
        assert.equal(r.mode, 'restore');
        assert.equal(r.pushed, 0);
        assert.equal(space(account.id)!.head, head);
        await validateGuestSnapshot(a.db, a.space, '1', a.owner);
      });
    });
  }

  it('refuses a response that arrives after a restore', async () => {
    await withBackups(async ({ w, account, a, b, backup }) => {
      await b.import(RICH_PGN);
      await b.sync({});
      const id = await backup('local');
      await a.db.close();
      const dir = join(w.dir, 'product');
      bindLocal(dir, createNodeGenerationBackupRuntime(), OWNER, a.space);
      const session = requireActiveOwnerSession();
      const db = await acquireGuestDatabase(session);
      const client = new LibrarySyncClient({ db, ownerId: OWNER, transport: a.session.transport({ url: a.proxy.url }), session });
      a.proxy.fault('pull', { kind: 'after', run: async () => void (await restoreGuestGenerationBackup(id)) });
      await assert.rejects(client.sync(), /stale_session/);
      await unbind();
      await a.open();
      a.connect();
      assert.equal((await a.store.listGames()).length, 0);
      assert.equal((await a.sync({})).mode, 'restore');
      assert.equal(space(account.id)!.head, 3);
      await converged([a, b]);
    });
  });

  it('rebuilds pending dependencies after a restore', async () => {
    await withBackups(async ({ a, b, backup, restore }) => {
      const { id } = await b.import('1. d4 d5 2. c4 {old} *');
      await settle([b, a]);
      await replaceLine(b, id, '1. d4 Nf6 2. Nc3 {new} *');
      b.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(b.sync({}), code('unavailable'));
      assert.equal((await a.sync({})).dependencies, 1);
      const saved = await backup('local');
      await restore('local', saved);
      const r = await a.sync({});
      assert.equal(r.mode, 'restore');
      assert.equal(r.dependencies, 1);
      assert.equal(r.conflicts, 0);
      await settle([b, a]);
      await converged([a, b]);
      assert.equal((await a.store.getGame(id))!.moves[2]!.comment, 'new');
    });
  });

  it('keeps local data when the server is rolled back', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c } = await trio(w);
      const game = await a.import(RICH_PGN);
      await settle([a, b, c]);
      const rollback = backupSpace(account.id);
      await a.store.renameGame(game.id, 'Récent');
      const added = await a.import(PLAIN_PGN);
      await settle([a, b]);
      rollback();
      const pending = await a.import(FEN_PGN);
      const head = space(account.id)!.head;
      for (const d of [a, b]) {
        const r = await d.sync({});
        assert.equal(r.mode, 'discontinuity');
        assert.equal(r.pushed, 0);
        assert.equal((await d.store.getGame(game.id))!.displayName, 'Récent');
        assert.ok(await d.store.getGame(added.id));
        assert.ok((await d.conflicts()).some((v) => v.reason === 'remote_discontinuity'));
        await validateGuestSnapshot(d.db, d.space, '1', d.owner);
      }
      assert.ok(await a.store.getGame(pending.id));
      assert.equal(space(account.id)!.head, head);
      // C never saw the lost changes and continues normally.
      assert.equal((await c.sync({})).mode, null);
    });
  });

  it('detects a rolled back server that moved past the local cursor', async () => {
    await localWorld(async (w) => {
      const { account, a, b } = await trio(w);
      await a.import(PLAIN_PGN);
      await settle([a, b]);
      const rollback = backupSpace(account.id);
      const mine = await a.import(RICH_PGN);
      await a.sync({});
      rollback();
      for (let i = 0; i < 5; i++) await b.import(pgn(i));
      await b.sync({});
      assert.ok(space(account.id)!.head > 4);
      const r = await a.sync({});
      assert.equal(r.mode, 'discontinuity');
      assert.equal(r.pushed, 0);
      assert.ok(await a.store.getGame(mine.id));
      assert.equal((await a.store.listGames()).length, 7);
    });
  });

  it('keeps local data when the server space is replaced', async () => {
    await localWorld(async (w) => {
      const { account, a, b } = await trio(w);
      const game = await a.import(RICH_PGN);
      await settle([a, b]);
      const epoch = space(account.id)!.space_epoch;
      sql(`delete from anychess_sync.spaces where user_id = '${account.id}';`);
      await b.store.renameGame(game.id, 'local');
      a.proxy.fault('snapshot', { kind: 'drop-before' });
      await assert.rejects(a.sync({}), code('unavailable'));
      await a.restart();
      for (const d of [a, b]) {
        const r = await d.sync({});
        assert.equal(r.mode, 'discontinuity');
        assert.equal(r.pushed, 0);
        assert.ok(await d.store.getGame(game.id));
        assert.equal((await d.sync({})).pushed, 0);
      }
      assert.notEqual(space(account.id)!.space_epoch, epoch);
      assert.deepEqual(entities(account.id), []);
    });
  });

  it('stays conservative when a local restore meets a rolled back server', async () => {
    await withBackups(async ({ account, a, b, backup, restore }) => {
      const rollback = backupSpace(account.id);
      const game = await a.import(RICH_PGN);
      await settle([a, b]);
      const id = await backup('local');
      await restore('local', id);
      rollback();
      const r = await a.sync({});
      assert.equal(r.mode, 'discontinuity');
      assert.equal(r.pushed, 0);
      assert.ok(await a.store.getGame(game.id));
      assert.deepEqual(entities(account.id), []);
    });
  });
});
