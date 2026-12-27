import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { describe, it } from 'node:test';
import { validateGuestSnapshot } from '../../guestSnapshotValidate.ts';
import { listSyncConflictVersions, syncPayloadDigest } from '../../sync/outbox.ts';
import { canonicalJson } from '../../sync/payload.ts';
import { SYNC_LIMITS, type PushResponse, type RemoteOp } from '../../sync/remote/contract.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { code, converged, localWorld, pgn, rawInstall, settle, trio, type Installation } from './fixture.ts';
import { container, docker, entities, entity, localToken, PgConnection, rawHttp, setQuota, signIn, space, sql, stack, until, waitingLocks } from './stack.ts';

async function folderOp(opId: string, seq: number, id: string, name: string, baseRevision = 0): Promise<RemoteOp> {
  const payload = canonicalJson({ v: 2, id, name, parentId: null, systemKey: null, sortIndex: null, createdAt: 1, updatedAt: 1 });
  return { opId, seq, entityKind: 'folder', entityId: id, kind: 'upsert', baseRevision, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) };
}

/** Holds the space lock until `count` requests queue behind it, then releases them together. */
async function race<T>(user: string, count: number, start: () => Promise<T>): Promise<T> {
  const holder = new PgConnection();
  try {
    await holder.run(`begin; select 1 from anychess_sync.spaces where user_id = '${user}' for update;`);
    const running = start();
    running.catch(() => undefined);
    await until(() => waitingLocks() >= count, `${count} queued requests`);
    await holder.run('commit;');
    return await running;
  } finally {
    holder.close();
  }
}

/** Runs both cycles so that their pushes are sent from the same starting state. */
async function simultaneousPush(x: Installation, y: Installation) {
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const meet = async () => {
    if (++arrived === 2) release();
    await gate;
  };
  x.proxy.fault('push', { kind: 'before', run: meet });
  y.proxy.fault('push', { kind: 'before', run: meet });
  return Promise.all([x.sync({}), y.sync({})]);
}

async function valid(d: Installation) {
  await validateGuestSnapshot(d.db, d.space, '1', d.owner);
}

describe('05D.2A concurrency and incidents', () => {
  it('serialises two publications on independent PostgreSQL connections', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const one = await rawInstall(s.transport(), account.id, 'preview', 'one');
      const two = await rawInstall(s.transport(), account.id, 'preview', 'two');
      const c1 = new PgConnection();
      const c2 = new PgConnection();
      try {
        await c1.run('begin;');
        await c2.run('begin;');
        const first = await c1.rpc<PushResponse>(account.id, 'push', { ...one.at, settledSeq: 0, ops: [await folderOp('o1', 1, 'f', 'un')] });
        const second = c2.rpc<PushResponse>(account.id, 'push', { ...two.at, settledSeq: 0, ops: [await folderOp('o2', 1, 'f', 'deux'), await folderOp('o3', 2, 'g', 'trois')] });
        await until(() => Number(sql(`select count(*) from pg_stat_activity where usename = 'postgres' and wait_event_type = 'Lock';`)) === 1, 'blocked connection');
        await c1.run('commit;');
        const result = await second;
        await c2.run('commit;');
        assert.equal(first.results[0]!.outcome, 'applied');
        assert.deepEqual(result.results.map((r) => r.outcome), ['conflict', 'applied']);
        assert.equal(space(account.id)!.head, 2);

        // A rolled back publication leaves nothing behind.
        await c1.run('begin;');
        await c1.rpc(account.id, 'push', { ...one.at, settledSeq: 0, ops: [await folderOp('o4', 2, 'h', 'x')] });
        await c1.run('rollback;');
        assert.equal(entity(account.id, 'folder', 'h'), null);
        assert.equal(space(account.id)!.receipts, 3);
      } finally {
        c1.close();
        c2.close();
      }
    });
  });

  it('accepts concurrent HTTP publications without gaps or duplicates', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const installs = await Promise.all([0, 1, 2, 3].map((i) => rawInstall(s.transport(), account.id, 'preview', `i${i}`)));
      const batches = await Promise.all(installs.map((_, i) => Promise.all(Array.from({ length: 20 }, (_, j) => folderOp(`i${i}-${j}`, j + 1, j === 0 ? 'shared' : `i${i}-${j}`, `n${i}`)))));
      const results = await race(account.id, 4, () => Promise.all(installs.map((r, i) => r.t.push({ ...r.at, settledSeq: 0, ops: batches[i]! }))));
      const outcomes = results.flatMap((r) => r.results);
      assert.equal(outcomes.filter((o) => o.outcome === 'conflict').length, 3);
      assert.deepEqual(entities(account.id).map((e) => e.changeSeq), Array.from({ length: 77 }, (_, i) => i + 1));
      // The same batch sent twice at once is applied once.
      const r = installs[0]!;
      const op = await folderOp('dup', 100, 'dup', 'dup');
      const both = await race(account.id, 2, () => Promise.all([0, 1].map(() => r.t.push({ ...r.at, settledSeq: 0, ops: [op] }))));
      assert.deepEqual(both.map((b) => b.results[0]!.outcome === 'applied' && b.results[0]!.replayed).sort(), [false, true]);
      assert.equal(entity(account.id, 'folder', 'dup')!.revision, 1);
    });
  });

  it('keeps both versions of concurrent edits of one entity', async () => {
    await localWorld(async (w) => {
      const { account, a, b, c } = await trio(w);
      const game = await a.import(PLAIN_PGN);
      await settle([a, b, c]);
      await a.store.renameGame(game.id, 'Version A');
      await b.store.renameGame(game.id, 'Version B');
      const [ra, rb] = await simultaneousPush(a, b);
      assert.equal(ra!.conflicts + rb!.conflicts, 1);
      const loser = ra!.conflicts ? a : b;
      const winner = loser === a ? b : a;
      const kept = (await listSyncConflictVersions(loser.db, loser.owner, 'game', game.id)).map((v) => v.payload).join('\n');
      assert.match(kept, /Version A/);
      assert.match(kept, /Version B/);
      await settle([a, b, c]);
      assert.equal(entity(account.id, 'game', game.id)!.revision, 2);
      assert.equal((await c.store.getGame(game.id))!.displayName, (await winner.store.getGame(game.id))!.displayName);
      assert.equal((await loser.store.getGame(game.id))!.displayName, loser === a ? 'Version A' : 'Version B');
      assert.ok((await loser.conflicts()).length >= 2);
    });
  });

  it('preserves an edit made while the game is deleted', async () => {
    for (let round = 0; round < 2; round++) {
      await localWorld(async (w) => {
        const { account, a, b, c } = await trio(w);
        const game = await a.import(RICH_PGN);
        await settle([a, b, c]);
        await a.store.deleteGame(game.id);
        await b.store.renameGame(game.id, 'Gardée');
        await (round ? simultaneousPush(b, a) : simultaneousPush(a, b));
        await settle([a, b, c]);
        assert.equal((await b.store.getGame(game.id))!.displayName, 'Gardée');
        const remote = entity(account.id, 'game', game.id)!;
        const holder = remote.deleted ? b : a;
        assert.ok((await holder.conflicts()).some((v) => v.entity_id === game.id));
        for (const d of [a, b, c]) await valid(d);
      });
    }
  });

  it('preserves a move into a folder deleted at the same time', async () => {
    for (let round = 0; round < 2; round++) {
      await localWorld(async (w) => {
        const { account, a, b, c } = await trio(w);
        const folder = await a.store.createFolder('Cible');
        const game = await a.import(PLAIN_PGN);
        await settle([a, b, c]);
        await a.store.deleteFolder(folder.id);
        await b.store.moveGame(game.id, folder.id);
        await (round ? simultaneousPush(b, a) : simultaneousPush(a, b));
        await settle([a, b, c]);
        assert.equal((await b.store.getGame(game.id))!.folderId, folder.id);
        assert.ok(await b.store.getFolder(folder.id));
        const remoteFolder = entity(account.id, 'folder', folder.id)!;
        const remoteGame = JSON.parse(entity(account.id, 'game', game.id)!.payload);
        assert.ok(!(remoteFolder.deleted && remoteGame.folderId === folder.id));
        assert.ok((await a.conflicts()).length + (await b.conflicts()).length > 0);
        for (const d of [a, b, c]) await valid(d);
      });
    }
  });

  it('resumes an in_flight operation left by a dead process', async () => {
    for (const when of ['before', 'after']) {
      await localWorld(async (w) => {
        const { account, a, all } = await trio(w);
        const game = await a.import(RICH_PGN);
        await a.db.close();
        const child = spawnSync(process.execPath, [
          '--experimental-strip-types', '--import', fileURLToPath(new URL('../../../../scripts/register-tsx-loader.mjs', import.meta.url)),
          fileURLToPath(new URL('./crash.probe.ts', import.meta.url)), a.path, JSON.stringify(account), when,
        ], { encoding: 'utf8', timeout: 60_000 });
        assert.equal(child.status, 77, child.stderr);
        await a.open();
        a.connect();
        assert.equal((await a.pending())[0]!.status, 'in_flight');
        assert.equal(space(account.id)!.head, when === 'after' ? 1 : 0);
        await settle(all);
        assert.equal(entity(account.id, 'game', game.id)!.revision, 1);
        assert.equal(space(account.id)!.head, 3);
        await converged(all);
      });
    }
  });

  it('resumes after an interruption during the first fetch', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      for (let i = 0; i < 6; i++) await a.import(pgn(i, 'n'));
      await a.sync();
      const b = await w.install(account);
      let pages = 0;
      const cut = async () => {
        if (++pages === 3) b.proxy.fault('snapshot', { kind: 'truncate' });
        else b.proxy.fault('snapshot', { kind: 'after', run: cut });
      };
      b.proxy.fault('snapshot', { kind: 'after', run: cut });
      await assert.rejects(b.sync({ pageSize: 2 }), code('unavailable'));
      await b.restart();
      b.proxy.fault('completeReconcile', { kind: 'drop-after' });
      await assert.rejects(b.sync({ pageSize: 2 }), code('unavailable'));
      await b.restart();
      await b.sync({ pageSize: 2 });
      await converged([a, b]);
    });
  });

  it('finishes a request whose session expires while it runs', async () => {
    await localWorld(async (w) => {
      const { account, a, all } = await trio(w);
      const game = await a.import(PLAIN_PGN);
      const holder = new PgConnection();
      let short: string | null = null;
      a.connect({
        fetch: (input, init) => {
          const headers = { ...(init!.headers as Record<string, string>) };
          if (short) headers.Authorization = `Bearer ${short}`;
          return fetch(input, init);
        },
      });
      try {
        a.proxy.fault('push', {
          kind: 'before',
          run: async () => {
            await holder.run(`begin; select 1 from anychess_sync.spaces where user_id = '${account.id}' for update;`);
            void (async () => {
              await until(() => waitingLocks() === 1, 'queued push');
              await new Promise((r) => setTimeout(r, 4000));
              await holder.run('commit;');
            })();
          },
        });
        // PostgREST tolerates 30 seconds of clock skew.
        a.proxy.fault('open', { kind: 'after', run: async () => void (short = localToken(account.id, -27)) });
        const r = await a.sync({});
        assert.equal(r.pushed, 1);
        const expired = await rawHttp('/rest/v1/rpc/anychess_sync_v1_open', { token: short!, body: { p_request: {} } });
        assert.equal(expired.status, 401);
      } finally {
        holder.close();
        a.connect();
      }
      await settle(all);
      assert.equal(entity(account.id, 'game', game.id)!.revision, 1);
      await converged(all);
    });
  });

  it('defers what exceeds the quota and publishes it once space returns', async () => {
    await localWorld(async (w) => {
      const { account, a, b, all } = await trio(w);
      const first = await a.import(pgn(1));
      await a.sync({});
      const used = space(account.id)!.bytes_used;
      setQuota(account.id, used + Math.floor(used * 1.5));
      const ids = [await a.import(pgn(2)), await a.import(pgn(3)), await a.import(pgn(4))].map((g) => g.id);
      const r = await a.sync({});
      assert.equal(r.pushed, 1);
      assert.equal(r.deferred, 2);
      assert.ok((await a.pending()).every((o) => o.status === 'retry' && o.last_error === 'quota_exceeded'));
      assert.ok(space(account.id)!.bytes_used <= space(account.id)!.quota_bytes);
      await b.sync({});
      assert.equal((await b.store.listGames()).length, 2);
      // Deleting frees space within the same cycle.
      await a.store.deleteGame(first.id);
      const freed = await a.sync({});
      assert.equal(freed.deferred, 1);
      setQuota(account.id, SYNC_LIMITS.spaceBytes);
      await settle(all);
      await converged(all);
      for (const id of ids) assert.ok(await b.store.getGame(id));
    });
  });

  it('recovers after a temporary server error', async () => {
    await localWorld(async (w) => {
      const { a, b, all } = await trio(w);
      await a.import(RICH_PGN);
      a.proxy.fault('open', { kind: 'status', status: 503, body: '{"code":"PGRST002","message":"x"}' });
      await assert.rejects(a.sync({}), code('unavailable'));
      a.proxy.fault('push', { kind: 'status', status: 500, body: '{"code":"40P01","message":"deadlock detected"}' });
      await assert.rejects(a.sync({}), code('unavailable'));
      await a.sync({});
      b.proxy.fault('pull', { kind: 'status', status: 502, body: 'bad gateway' });
      await assert.rejects(b.sync({}), code('unavailable'));
      await settle(all);
      await converged(all);
    });
  });

  it('survives a restart of the local server', async () => {
    await localWorld(async (w) => {
      const { account, a, all } = await trio(w);
      await a.import(RICH_PGN);
      await settle(all);
      const before = space(account.id)!;
      const game = await a.import(PLAIN_PGN);
      docker('stop', container('rest'));
      try {
        await assert.rejects(a.sync({}), code('unavailable'));
      } finally {
        docker('start', container('rest'));
      }
      docker('restart', container('db'), container('auth'), container('rest'), container('kong'));
      await until(async () => (await rawHttp('/auth/v1/health').catch(() => ({ status: 0 }))).status === 200, 'auth', 60_000);
      await until(async () => (await rawHttp('/rest/v1/rpc/anychess_sync_v1_open', { token: stack.anonKey, body: { p_request: {} } }).catch(() => ({ status: 0 }))).status === 401, 'rest', 60_000);
      assert.deepEqual(space(account.id), before);
      await settle(all);
      assert.ok(entity(account.id, 'game', game.id));
      await converged(all);
    });
  });
});
