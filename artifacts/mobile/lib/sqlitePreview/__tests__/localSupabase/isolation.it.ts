import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace } from '../../accountSpace.ts';
import { acquireGuestDatabase, admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../../guestAccess.ts';
import { createGuestGameLibraryStore, type GuestLibraryStore } from '../../guestLibraryStore.ts';
import { requireActiveOwnerSession, resetOwnerSessionForTests } from '../../ownerSessionContext.ts';
import { ownerIdFromSupabaseUser } from '../../remoteOwner.ts';
import { assertSyncFoundationScope } from '../../sync/migrate.ts';
import { armLocalSyncFoundation } from '../../sync/outbox.ts';
import { LibrarySyncClient } from '../../sync/remote/libraryClient.ts';
import { remoteOpFromOutbox } from '../../sync/remote/session.ts';
import { FEN_PGN, PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { code, converged, localWorld, rawInstall, settle } from './fixture.ts';
import { entities, localToken, rawHttp, rawRpc, rows, signIn, space, sql } from './stack.ts';

afterEach(async () => {
  delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
  await closeGuestDatabaseForTests();
  setGuestDatabaseOpenerForTests(null);
  admitGuestAccessForTests(null);
  resetOwnerSessionForTests();
});

async function dump(db: NodeOpeningsSqlDatabase) {
  const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  const out: string[] = [];
  for (const { name } of tables) out.push(JSON.stringify(await db.getAll(`SELECT * FROM "${name}"`)));
  return out.join('\n');
}

describe('05D.2A account isolation', () => {
  it('keeps two accounts apart across several installations', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const B = await w.account();
      const a1 = await w.install(A);
      const a2 = await w.install(A);
      const b1 = await w.install(B);
      const b2 = await w.install(B);
      const fa = await a1.store.createFolder('SECRET-A');
      const ga = await a1.import(RICH_PGN, fa.id);
      await a1.store.updateGameMoveComment(ga.id, 2, 'NOTE-A');
      const gone = await a1.import(PLAIN_PGN);
      const gb = await b1.import(FEN_PGN);
      await b1.store.renameGame(gb.id, 'SECRET-B');
      await Promise.all([a1.sync(), b1.sync()]);
      await a1.store.deleteGame(gone.id);
      await settle([a1, a2, b1, b2]);
      await converged([a1, a2]);
      await converged([b1, b2]);
      const opA = (await a1.ops())[0]!;
      for (const d of [b1, b2]) {
        const all = await dump(d.db);
        for (const leak of [ga.id, fa.id, gone.id, 'SECRET-A', 'NOTE-A', opA.op_id, opA.ack_proof!, opA.origin_install_id, space(A.id)!.space_epoch]) {
          assert.ok(!all.includes(leak), leak);
        }
      }
      for (const d of [a1, a2]) assert.ok(!(await dump(d.db)).includes('SECRET-B'));
      assert.notEqual(space(A.id)!.space_epoch, space(B.id)!.space_epoch);
    });
  });

  it('refuses cross-account requests at the server and hides the private schema', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const B = await w.account();
      const a = await w.install(A);
      await a.import(RICH_PGN);
      const op = remoteOpFromOutbox((await a.ops())[0]!, 2);
      await a.sync();
      const installA = (await a.ops())[0]!.origin_install_id;
      const cursorA = (await a.db.getFirst<{ pull_cursor: string }>('SELECT pull_cursor FROM sync_checkpoint'))!.pull_cursor;
      const sb = await signIn(B);
      const token = sb.auth.token()!;
      const forged = { protocol: 2, expectedUserId: A.id, appId: 'preview', installId: installA, generation: 1, cursor: cursorA, limit: 10, ops: [op], settledSeq: 0, restoreEpoch: 0, page: null,
        items: [{ entityKind: op.entityKind, entityId: op.entityId, revision: 1, digest: op.digest, offset: 0 }] };
      for (const m of ['open', 'push', 'lookup', 'pull', 'snapshot', 'completeReconcile', 'content'] as const) {
        const res = await rawRpc(m, token, forged);
        assert.equal(res.json.message, 'anychess_sync:owner_mismatch', m);
      }
      // Same installation id and operation id under B's own identity.
      const rb = await rawInstall(sb.transport(), B.id, 'preview', installA);
      assert.deepEqual((await rb.t.lookup({ ...rb.at, ops: [op] })).results, [null]);
      assert.deepEqual((await rb.t.content({ ...rb.at, items: forged.items })).chunks, [{ ...forged.items[0], missing: true }]);
      await assert.rejects(rb.t.pull({ ...rb.at, cursor: cursorA, limit: 10 }), code('cursor_expired'));
      assert.equal((await rb.t.pull({ ...rb.at, cursor: rb.cursor, limit: 10 })).entities.length, 0);
      const [own] = (await rb.t.push({ ...rb.at, settledSeq: 0, ops: [op] })).results;
      assert.equal(own!.outcome === 'applied' && own.replayed, false);

      for (const table of ['spaces', 'installations', 'entities', 'receipts', 'anchors', 'entity_kinds', 'versions', 'blobs', 'service']) {
        assert.equal((await rawHttp(`/rest/v1/${table}`, { token, headers: { 'Accept-Profile': 'anychess_sync' } })).status, 406);
        assert.equal((await rawHttp(`/rest/v1/${table}`, { token })).status, 404);
      }
      const openapi = await rawHttp('/rest/v1/', { token });
      assert.ok(!openapi.text.includes('anychess_sync.'));
      const grants = rows<{ grantee: string }>(`select grantee from information_schema.role_table_grants where table_schema = 'anychess_sync' and grantee not in ('postgres', 'anychess_sync_writer')`);
      assert.deepEqual(grants, []);
      assert.equal(sql(`select count(*) from pg_class where relnamespace = 'anychess_sync'::regnamespace and relkind = 'r' and not relrowsecurity;`), '0');
      // Row security still bounds the privileged writer role.
      const visible = sql(`begin; select set_config('request.jwt.claims', '{"sub":"${B.id}"}', true); set local role anychess_sync_writer; select count(distinct user_id) || ':' || min(user_id::text) from anychess_sync.entities; rollback;`);
      assert.ok(visible.endsWith(`1:${B.id}`), visible);
      const fns = rows<{ proname: string }>(`select proname from pg_proc where pronamespace = 'anychess_sync'::regnamespace and has_function_privilege('authenticated', oid, 'execute') order by 1`);
      assert.deepEqual(fns.map((f) => f.proname), ['complete_reconcile', 'content', 'lookup', 'open', 'pull', 'push', 'snapshot']);
      assert.equal(sql(`select count(*) from pg_proc where proname like 'anychess_sync_v1_%' and has_function_privilege('anon', oid, 'execute');`), '0');
    });
  });

  it('separates Preview and Dev for the same account', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const preview = await w.install(A);
      const g = await preview.import(RICH_PGN);
      await preview.sync();
      process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'dev';
      await assert.rejects(preview.sync({}), /app_mismatch/);
      const dev = await w.install(A, { app: 'dev' });
      await dev.sync();
      assert.equal((await dev.store.listGames()).length, 0);
      const d = await dev.import(PLAIN_PGN);
      await dev.sync({});
      const dev2 = await w.install(A, { app: 'dev' });
      await dev2.sync();
      assert.ok(await dev2.store.getGame(d.id));
      await assert.rejects(dev.session.transport({ appId: 'preview' }).open({ protocol: 2, expectedUserId: A.id, appId: 'dev', installId: 'x', restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unsupported_app'));
      const cursorPreview = (await preview.db.getFirst<{ pull_cursor: string }>('SELECT pull_cursor FROM sync_checkpoint'))!.pull_cursor;
      const rd = await rawInstall(dev.transport, A.id, 'dev', 'raw-dev');
      await assert.rejects(rd.t.pull({ ...rd.at, cursor: cursorPreview, limit: 5 }), code('cursor_expired'));
      assert.deepEqual(entities(A.id, 'dev').map((e) => e.entityId), [d.id]);
      assert.ok(entities(A.id, 'preview').some((e) => e.entityId === g.id));
      assert.ok(!entities(A.id, 'preview').some((e) => e.entityId === d.id));
      for (const x of [dev, dev2]) await assertSyncFoundationScope(x.db, x.owner);
      delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      await assert.rejects(dev.sync({}), /app_mismatch/);
      await preview.sync({});
      assert.equal(await preview.store.getGame(d.id), null);
    });
  });

  it('keeps work local through an expired session and resumes after reconnection', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const a = await w.install(A);
      const b = await w.install(A);
      await a.sync();
      await b.sync();
      const game = await a.import(RICH_PGN);
      // The server revokes the session while the client still holds a token.
      sql(`delete from auth.sessions where user_id = '${A.id}';`);
      await a.session.hydrate({ ...a.session.saved!, accessToken: localToken(A.id, -10) });
      a.connect();
      await assert.rejects(a.sync({}), code('unauthenticated'));
      assert.equal(space(A.id)!.head, 0);
      await a.restart();
      await a.session.signIn();
      await a.sync({});
      await b.sync({});
      assert.ok(await b.store.getGame(game.id));
      await converged([a, b]);
    });
  });

  it('discards responses after a sign-out during a cycle', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const a = await w.install(A);
      const b = await w.install(A);
      await a.sync();
      await b.sync();
      const game = await a.import(RICH_PGN);
      a.proxy.fault('push', { kind: 'after', run: () => a.session.auth.signOut() });
      await assert.rejects(a.sync({}), code('unauthenticated'));
      assert.equal((await a.pending())[0]!.status, 'retry');
      await a.session.signIn();
      await a.sync({});
      b.proxy.fault('pull', { kind: 'after', run: () => b.session.auth.signOut() });
      await assert.rejects(b.sync({}), code('unauthenticated'));
      assert.equal(await b.store.getGame(game.id), null);
      await b.session.signIn();
      await b.sync({});
      await converged([a, b]);
    });
  });

  it('never sends or applies data across an account switch', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const B = await w.account();
      const a = await w.install(A);
      const other = await w.install(B);
      await other.import(FEN_PGN);
      await other.sync();
      await a.sync();
      const game = await a.import(RICH_PGN);
      // The shared auth client switches to B while A's push is on the wire.
      a.proxy.fault('push', { kind: 'after', run: async () => void (await a.session.auth.signIn(B.email, B.password)) });
      await assert.rejects(a.sync({}), code('owner_mismatch'));
      const before = space(B.id)!;
      a.meter.reset();
      await assert.rejects(a.sync({}), code('owner_mismatch'));
      assert.equal(a.meter.requests, 0);
      assert.deepEqual(space(B.id), before);
      assert.ok(!entities(B.id).some((e) => e.entityId === game.id));

      // A transport for B cannot drive A's database.
      await assert.rejects(new LibrarySyncClient({ db: a.db, ownerId: a.owner, transport: other.transport }).sync(), code('owner_mismatch'));
      await assert.rejects(new LibrarySyncClient({ db: a.db, ownerId: other.owner, transport: other.transport }).sync(), /owner_mismatch/);
      assert.ok((await a.pending()).length > 0);

      await a.session.signIn();
      await a.sync({});
      assert.deepEqual(await a.pending(), []);
      assert.ok(entities(A.id).some((e) => e.entityId === game.id));
    });
  });

  it('drops responses when the product owner session changes mid-cycle', async () => {
    await localWorld(async (w) => {
      const A = await w.account();
      const B = await w.account();
      const source = await w.install(A);
      await source.import(RICH_PGN);
      await source.sync();
      const target = await w.install(B);
      const path = join(w.dir, 'product.db');
      const owner = ownerIdFromSupabaseUser(A.id);
      const seed = NodeOpeningsSqlDatabase.open(path);
      const admitted = await createAccountSpace(seed, owner, 'product');
      await armLocalSyncFoundation(seed);
      await seed.close();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(path));
      admitGuestAccessForTests(admitted);
      const session = requireActiveOwnerSession();
      const store = createGuestGameLibraryStore(session) as GuestLibraryStore;
      const db = await acquireGuestDatabase(session);
      const auth = await signIn(A);
      const proxy = source.proxy;
      const client = new LibrarySyncClient({ db, ownerId: owner, transport: auth.transport({ url: proxy.url }), session });
      proxy.fault('snapshot', { kind: 'after', run: async () => admitGuestAccessForTests({ ...admitted, owner: target.owner, spaceId: target.space }) });
      await assert.rejects(client.sync(), /stale_session/);
      await assert.rejects(store.listGames(), /stale_session/);
      await assert.rejects(client.sync(), /stale_session/);
      await closeGuestDatabaseForTests();
      const check = NodeOpeningsSqlDatabase.open(path);
      assert.equal(Number((await check.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM games'))!.n), 0);
      await check.close();

      admitGuestAccessForTests(admitted);
      const again = requireActiveOwnerSession();
      const resumed = new LibrarySyncClient({ db: await acquireGuestDatabase(again), ownerId: owner, transport: auth.transport(), session: again });
      await resumed.sync();
      assert.equal((await (createGuestGameLibraryStore(again) as GuestLibraryStore).listGames()).length, 1);
    });
  });
});
