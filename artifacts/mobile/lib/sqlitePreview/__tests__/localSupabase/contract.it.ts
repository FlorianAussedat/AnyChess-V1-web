import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { describe, it } from 'node:test';
import { syncPayloadDigest } from '../../sync/outbox.ts';
import { canonicalJson, encodeDeletePayload } from '../../sync/payload.ts';
import { opRef, SyncTransportError, type RemoteOp, type SyncRequestScope, type SyncTransport } from '../../sync/remote/contract.ts';
import { remoteOpFromOutbox } from '../../sync/remote/session.ts';
import { FEN_PGN, PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { MemorySyncServer } from '../memorySyncServer.ts';
import { code, localWorld, rawInstall } from './fixture.ts';
import { entities, rawRpc, rows, signIn, space, sql, until } from './stack.ts';

const doc = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../../docs/0.1.0/${path}`, import.meta.url)), 'utf8');

/** Replaces values that legitimately differ between two servers. */
function normalize(value: unknown): unknown {
  const text = JSON.stringify(value)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(\d+)\.[0-9a-f]{16}/g, 'E.$1.A')
    .replace(/"spaceEpoch":"[^"]+"/g, '"spaceEpoch":"E"')
    .replace(/"anchor":"[^"]+"/g, '"anchor":"A"');
  const parsed = JSON.parse(text);
  const walk = (v: any) => {
    if (v && typeof v === 'object') {
      if (typeof v.nextPage === 'string') v.nextPage = JSON.parse(v.nextPage);
      Object.values(v).forEach(walk);
    }
  };
  walk(parsed);
  return parsed;
}

async function scenario(t: SyncTransport, user: string, library: RemoteOp[]) {
  const log: unknown[] = [];
  const step = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      const r = await work();
      log.push(normalize(r));
      return r;
    } catch (e) {
      if (!(e instanceof SyncTransportError)) throw e;
      log.push({ error: e.code });
      return undefined as T;
    }
  };
  const scope = (installId: string): SyncRequestScope => ({ protocol: 2, expectedUserId: user, appId: 'preview', installId });
  const join = async (id: string) => {
    const s = scope(id);
    const o = await step(() => t.open({ ...s, restoreEpoch: 0, cursor: null, settledSeq: 0 }));
    const at = { ...s, generation: o.generation };
    let page: string | null = null;
    let cursor = '';
    do {
      const snap: Awaited<ReturnType<SyncTransport['snapshot']>> = await step(() => t.snapshot({ ...at, page, limit: 2 }));
      cursor = snap.resumeCursor;
      page = snap.nextPage;
    } while (page);
    await step(() => t.pull({ ...at, cursor, limit: 5 }));
    await step(() => t.completeReconcile({ ...at, cursor, settledSeq: 0 }));
    return { s, at, cursor };
  };
  const a = await join('a');
  const b = await join('b');
  const [folder, game, note] = library as [RemoteOp, RemoteOp, RemoteOp];
  const op = async (base: RemoteOp, opId: string, seq: number, change: Partial<RemoteOp> = {}): Promise<RemoteOp> => {
    const next = { ...base, opId, seq, ...change };
    return { ...next, digest: await syncPayloadDigest(next.payload) };
  };
  const edit = (base: RemoteOp, patch: Record<string, unknown>) => canonicalJson({ ...JSON.parse(base.payload), ...patch });
  const del = (base: RemoteOp, opId: string, seq: number, rev: number) => op(base, opId, seq, { kind: 'delete', baseRevision: rev, payload: encodeDeletePayload(base.entityId) });

  await step(async () => t.push({ ...a.at, settledSeq: 0, ops: [await op(game, 'x1', 1), await op(note, 'x2', 2)] }));
  const batch = [await op(folder, 'f1', 3), await op(game, 'g1', 4), await op(note, 'n1', 5)];
  await step(() => t.push({ ...a.at, settledSeq: 0, ops: batch }));
  await step(() => t.push({ ...a.at, settledSeq: 0, ops: batch }));
  await step(async () => t.lookup({ ...a.at, ops: [...batch, await op(folder, 'none', 9)] }));
  await step(async () => t.lookup({ ...a.at, ops: [...batch.map(opRef), opRef(await op(folder, 'none', 9))] }));
  await step(async () => t.push({ ...b.at, settledSeq: 0, ops: [
    await op(folder, 'b1', 1),
    await op(folder, 'b2', 2, { payload: edit(folder, { name: 'Autre' }) }),
    await op(game, 'b3', 3, { baseRevision: 1, payload: edit(game, { displayName: 'B' }) }),
    await op(note, 'b4', 4, { baseRevision: 1, payload: edit(note, { target: 'a'.repeat(64) }) }),
    await del(folder, 'b5', 5, 1),
    await op(folder, 'b6', 6, { baseRevision: 1, payload: edit(folder, { parentId: folder.entityId }) }),
    await op(folder, 'b7', 7, { payload: '{"v":2}' }),
    { ...(await op(folder, 'b8', 8)), digest: '0'.repeat(64) },
    await op(folder, 'b9', 9, { entityKind: 'puzzle' }),
    await op(folder, 'b10', 10, { payloadVersion: 3 }),
    await op(folder, 'f1', 11, { baseRevision: 1 }),
  ] }));
  await step(async () => t.push({ ...a.at, settledSeq: 5, ops: [await del(note, 'n2', 6, 1), await op(note, 'n3', 7, { baseRevision: 1, payload: edit(note, { comment: 'x' }) }), await op(note, 'n4', 8, { baseRevision: 2 })] }));
  const item = (o: RemoteOp, revision: number, offset = 0) => ({ entityKind: o.entityKind, entityId: o.entityId, revision, digest: o.digest, offset });
  await step(() => t.content({ ...b.at, items: [item(folder, 1), item(game, 1, 7), item(note, 1), item(folder, 9)] }));
  await step(() => t.pull({ ...a.at, cursor: a.cursor, limit: 5, known: [folder.digest], maxBytes: 65536 }));
  let cursor = a.cursor;
  for (;;) {
    const page = await step(() => t.pull({ ...a.at, cursor, limit: 1 }));
    cursor = page.cursor;
    if (!page.hasMore) break;
  }
  await step(async () => t.push({ ...a.at, settledSeq: 8, ops: [await del(note, 'n5', 9, 3), await del(game, 'g2', 10, 2), await del(game, 'g3', 11, 2), await op(game, 'g4', 12, { baseRevision: 3 })] }));
  await step(() => t.open({ ...a.s, restoreEpoch: 0, cursor, settledSeq: 12 }));
  await step(() => t.open({ ...a.s, restoreEpoch: 1, cursor, settledSeq: 12 }));
  await step(() => t.pull({ ...a.at, cursor, limit: 5 }));
  await join('c');
  await step(() => t.open({ ...b.s, restoreEpoch: 0, cursor: null, settledSeq: 11 }));
  return log;
}

describe('05D.2A contract on local Supabase', () => {
  it('answers like the simulator for v2 payloads', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      const f = await d.store.createFolder('Dossier');
      await d.import(RICH_PGN, f.id);
      const library = (await d.ops()).slice(0, 3).map((o) => remoteOpFromOutbox(o, 2));
      assert.deepEqual(library.map((o) => o.entityKind), ['folder', 'game', 'annotation']);
      const simulated = await scenario(new MemorySyncServer().transport(account.id), account.id, library);
      const real = await scenario(d.transport, account.id, library);
      assert.equal(real.length, simulated.length);
      real.forEach((r, i) => assert.deepEqual(r, simulated[i], `step ${i}`));
      assert.ok(real.length > 20);
    });
  });

  it('refuses opaque version 1 payloads and service_role access', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const r = await rawInstall(s.transport(), account.id);
      const payload = '{"id":"g"}';
      const op: RemoteOp = { opId: 'v1', seq: 1, entityKind: 'game', entityId: 'g', kind: 'upsert', baseRevision: 0, payloadVersion: 1, payload, digest: await syncPayloadDigest(payload) };
      const [res] = (await r.t.push({ ...r.at, settledSeq: 0, ops: [op] })).results;
      assert.deepEqual(res, { opId: 'v1', outcome: 'rejected', code: 'unsupported_payload' });
      assert.deepEqual(entities(account.id), []);
      const grantees = rows<{ grantee: string }>(
        `select distinct pg_get_userbyid(a.grantee) as grantee from pg_proc p, aclexplode(p.proacl) a
         where p.pronamespace = 'public'::regnamespace and p.proname like 'anychess_sync_v1_%' order by 1`,
      );
      assert.deepEqual(grantees.map((g) => g.grantee), ['authenticated', 'postgres']);
    });
  });

  it('removes every server row when an account is deleted', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      await d.import(RICH_PGN);
      await d.sync();
      sql(`delete from auth.users where id = '${account.id}';`);
      for (const t of ['spaces', 'installations', 'entities', 'receipts', 'anchors', 'versions', 'blobs']) {
        assert.equal(sql(`select count(*) from anychess_sync.${t} where user_id = '${account.id}';`), '0');
      }
      await d.import(PLAIN_PGN);
      await assert.rejects(d.sync({}), code('account_deleted'));
      assert.equal((await d.pending()).length, 1);
      assert.equal(space(account.id), undefined);
    });
  });

  it('reconciles an installation absent for more than 180 days', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      const b = await w.install(account);
      const gone = await a.import(PLAIN_PGN);
      const kept = await a.import(RICH_PGN);
      await a.sync();
      await b.sync();
      await a.store.deleteGame(gone.id);
      await a.sync({});
      await a.sync({});
      const bInstall = (await b.db.getFirst<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'install_id'"))!.value;
      sql(`update anychess_sync.installations set last_seen_at = now() - interval '200 days' where user_id = '${account.id}' and install_id = '${bInstall}';
           update anychess_sync.entities set updated_at = now() - interval '200 days' where user_id = '${account.id}' and deleted;
           select anychess_sync.compact();`);
      assert.ok(space(account.id)!.floor > 0);
      const local = await b.import(FEN_PGN);
      const r = await b.sync({});
      assert.equal(r.mode, 'expired');
      assert.equal(await b.store.getGame(gone.id), null);
      assert.ok(await b.store.getGame(kept.id));
      assert.ok(await b.store.getGame(local.id));
      assert.ok((await b.conflicts()).some((c) => c.entity_id === local.id));
    });
  });

  it('supports emergency disable and guarded rollback', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      await d.import(PLAIN_PGN);
      await d.sync();
      const before = space(account.id);
      assert.throws(() => sql(doc('lot05d2a-bis-supabase/anychess_sync_protocol_v2_rollback.sql')), /rollback_refused/);
      assert.throws(() => sql(doc('lot05c-supabase/anychess_sync_v1_rollback.sql')), /rollback_refused/);
      sql(doc('lot05d2a-bis-supabase/anychess_sync_protocol_v2_disable.sql'));
      try {
        await d.import(RICH_PGN);
        await assert.rejects(d.sync({}), code('service_disabled'));
        assert.deepEqual(space(account.id), before);
        assert.ok((await d.pending()).every((o) => o.status === 'pending'));
        assert.equal((await d.client.status()).error?.reason, 'service_disabled');
      } finally {
        sql('update anychess_sync.service set suspended = false;');
      }
      // The historical cut-off, which revokes the functions, reads the same way.
      sql(doc('lot05c-supabase/anychess_sync_v1_disable.sql'));
      try {
        await assert.rejects(d.sync({}), code('service_disabled'));
        assert.deepEqual(space(account.id), before);
        assert.ok((await d.pending()).every((o) => o.status === 'pending'));
      } finally {
        const grants = doc('lot05c-supabase/anychess_sync_v1.sql').match(/grant execute on function (anychess_sync\.open|public\.anychess_sync_v1_open)[^;]+;/g)!;
        assert.equal(grants.length, 2);
        sql(grants.join('\n'));
      }
      await d.sync({});
      assert.deepEqual(await d.pending(), []);

      sql('delete from anychess_sync.spaces;');
      sql(doc('lot05d2a-bis-supabase/anychess_sync_protocol_v2_rollback.sql'));
      sql(doc('lot05c-supabase/anychess_sync_v1_rollback.sql'));
      sql("notify pgrst, 'reload schema';");
      await until(async () => (await rawRpc('open', d.session.auth.token()!, {})).status === 404, 'rollback visible');
      for (const f of ['lot05c-supabase/anychess_sync_v1.sql', 'lot05d1-supabase/anychess_sync_payload_v2.sql', 'lot05d2a-supabase/anychess_sync_hardening.sql', 'lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql']) sql(doc(f));
      sql("notify pgrst, 'reload schema';");
      await until(async () => (await rawRpc('open', d.session.auth.token()!, {})).status === 400, 'reinstall visible');
      const r = await d.sync({});
      assert.equal(r.mode, 'discontinuity');
      assert.equal((await d.store.listGames()).length, 2);
    });
  });
});
