/** 05D.2A bis: sliced and resumable reconciliation (A04). */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { openAccountSpace } from '../accountSpace.ts';
import { acquireGuestDatabase, admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { readSyncMeta } from '../sync/migrate.ts';
import { armLocalSyncFoundation } from '../sync/outbox.ts';
import { decidePublicationConsent } from '../sync/remote/consent.ts';
import { LibrarySyncClient } from '../sync/remote/libraryClient.ts';
import type { SyncMeasure } from '../sync/remote/metrics.ts';
import { META, metaCount } from '../sync/technical.ts';
import { Device, PLAIN_PGN, RICH_PGN, USER_A, USER_B, world, type World } from './lot05d1Fixture.ts';
import { backupOf, converged, restoreInto, spy } from './lot05d2aBisFixture.ts';
import { game } from './syncVolumeGames.ts';

const slice = { rows: 8, ms: 10_000 };

async function library(w: World, n = 60) {
  const a = await w.device(USER_A, false);
  const f1 = await a.store.createFolder('Un');
  const f2 = await a.store.createFolder('Deux');
  await a.store.addGames(Array.from({ length: n }, (_, i) => game(i, f1.id)));
  await armLocalSyncFoundation(a.db);
  return { a, f1, f2 };
}

const progress = async (d: Device) => JSON.parse((await readSyncMeta(d.db, META.reconcile)) ?? 'null');

describe('A04 sliced reconciliation', () => {
  it('publishes in bounded slices and lets local work through', async () => world(async (w) => {
    const { a, f1, f2 } = await library(w);
    const measures: SyncMeasure[] = [];
    let scans = 0;
    const seeded: number[] = [];
    const report = await a.sync({ initialPublication: 'grant', slice, measure: (m) => measures.push(m), between: async (phase) => {
      if (phase !== 'scan') return;
      scans++;
      seeded.push((await a.ops()).length);
      assert.ok(await a.store.getGame('game_bench_0'));
      if (scans === 2) {
        await a.store.renameGame('game_bench_0', 'Renommée tôt');
        await a.store.renameGame('game_bench_59', 'Renommée tard');
        await a.store.moveGame('game_bench_1', f2.id);
        await a.store.moveGame('game_bench_58', f2.id);
        await a.store.deleteGame('game_bench_2');
        await a.store.deleteGame('game_bench_57');
        await a.store.addGames([game(100, f1.id), { ...game(101, f1.id), id: 'aaa_before_cursor' }]);
        await a.store.renameFolder(f1.id, 'Un bis');
        await a.store.updateGameMoveComment('game_bench_3', 1, 'note');
        await a.store.updateGameMoveComment('game_bench_56', 1, 'note');
      }
    } });
    assert.ok(scans >= 5);
    for (let i = 1; i < seeded.length; i++) assert.ok(seeded[i]! - seeded[i - 1]! <= 40, String(seeded));
    assert.equal(report.conflicts, 0);
    assert.equal(report.status!.state, 'synced');
    assert.ok(measures.some((m) => m.kind === 'transaction'));
    assert.equal(await progress(a), null);
    assert.equal(await metaCount(a.db, META.seen), 0);
    const b = await w.device();
    await b.sync();
    await converged(a, b);
    assert.equal((await b.store.getGame('game_bench_59'))!.displayName, 'Renommée tard');
    assert.equal(await b.store.getGame('game_bench_57'), null);
    assert.ok(await b.store.getGame('aaa_before_cursor'));
  }));

  it('stops when consent is withdrawn during the scan and resumes after a new grant', async () => world(async (w) => {
    const { a } = await library(w);
    let scans = 0;
    const report = await a.sync({ initialPublication: 'grant', slice, between: async (phase) => {
      if (phase === 'scan' && ++scans === 2) await decidePublicationConsent(a.db, a.owner, 'defer');
    } });
    assert.equal(report.consent, 'deferred');
    assert.equal(report.pushed, 0);
    assert.equal(w.server.space(USER_A, 'preview')!.head, 0);
    assert.equal(report.status!.state, 'consent_deferred');
    const saved = await progress(a);
    assert.equal(saved.phase, 'scan');
    await a.restart();
    assert.equal((await a.sync({})).pushed, 0);
    const done = await a.sync({ initialPublication: 'grant', slice });
    assert.equal(done.status!.state, 'synced');
    const ids = (await a.ops()).map((o) => `${o.entity_kind}/${o.entity_id}`);
    assert.equal(new Set(ids).size, ids.length);
  }));

  for (const point of ['snapshot', 'catchup', 'scan', 'orphans', 'finalize', 'push']) {
    it(`resumes after an abrupt stop at ${point}`, async () => world(async (w) => {
      const other = await w.device();
      for (let i = 0; i < 12; i++) await other.store.createFolder(`o${i}`);
      await other.sync();
      const { a } = await library(w, 40);
      await a.db.close();
      const snap = join(w.dir, 'server.bin');
      await writeFile(snap, serialize(w.server.backup()));
      const child = spawnSync(process.execPath, [
        '--import', fileURLToPath(new URL('../../../scripts/register-tsx-loader.mjs', import.meta.url)),
        fileURLToPath(new URL('./lot05d2aBisCrash.probe.ts', import.meta.url)), a.path, a.space, snap, point,
      ], { encoding: 'utf8' });
      assert.equal(child.status, 77, child.stderr);
      w.server.restore(deserialize(await readFile(snap)));
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await a.restart();
      const s = spy(a.transport);
      a.use(s.transport);
      const report = await a.sync({ slice });
      if (point === 'snapshot') assert.notEqual(s.of('snapshot')[0]!.request.page, null);
      if (point !== 'snapshot') assert.equal(s.of('snapshot').length, 0);
      assert.equal(report.conflicts, 0);
      assert.equal(report.status!.state, 'synced');
      const ids = (await a.ops()).map((o) => `${o.entity_kind}/${o.entity_id}`);
      assert.equal(new Set(ids).size, ids.length);
      await converged(a, other);
    }));
  }

  it('resumes after several interruptions', async () => world(async (w) => {
    const { a } = await library(w, 80);
    await decidePublicationConsent(a.db, a.owner, 'grant');
    let last = '';
    for (let i = 0; i < 3; i++) {
      await assert.rejects(a.sync({ slice, between: async (p) => { if (p === 'scan') throw new Error('stop'); } }), /stop/);
      await a.restart();
      const now = (await progress(a)).after;
      assert.notEqual(now, last);
      last = now;
    }
    const report = await a.sync({ slice });
    assert.equal(report.status!.state, 'synced');
  }));

  it('keeps the last committed slice when the disk is full', async () => world(async (w) => {
    const { a } = await library(w, 60);
    let scans = 0;
    await assert.rejects(a.sync({ initialPublication: 'grant', slice, between: async (p) => {
      if (p === 'scan' && ++scans === 2) {
        const pages = (await a.db.getFirst<{ page_count: number }>('PRAGMA page_count'))!.page_count;
        await a.db.exec(`PRAGMA max_page_count = ${pages}`);
      }
    } }), /storage_full/);
    await a.restart();
    assert.equal((await progress(a)).phase, 'scan');
    const report = await a.sync({ slice });
    assert.equal(report.status!.state, 'synced');
  }));

  it('discards interrupted progress after a restore', async () => world(async (w) => {
    const a = await w.device();
    const b = await w.device();
    await a.sync();
    await b.sync();
    const g = await a.import(RICH_PGN);
    await converged(a, b);
    const backup = await backupOf(a, w.dir);
    await b.import(PLAIN_PGN);
    await b.store.renameGame(g.id, 'Distant');
    await b.sync({});
    w.server.advanceDays(200);
    w.server.compact();
    await assert.rejects(a.sync({ slice: { rows: 1 }, between: async (p) => { if (p === 'scan') throw new Error('stop'); } }), /stop/);
    assert.ok(await progress(a));
    await restoreInto(a, backup);
    assert.equal(await progress(a), null);
    assert.equal(await metaCount(a.db, META.seen), 0);
    const report = await a.sync({});
    assert.equal(report.mode, 'restore');
    assert.equal(report.pushed, 0);
    await converged(a, b);
  }));

  it('stops between slices when the account changes', async () => world(async (w) => {
    const path = join(w.dir, 'session.db');
    const owner = ownerIdFromSupabaseUser(USER_A);
    const seed = await new Device(path, USER_A, 'space-session', w.server.transport(USER_A)).open(false);
    const f = await seed.store.createFolder('F');
    await seed.store.addGames(Array.from({ length: 30 }, (_, i) => game(i, f.id)));
    await armLocalSyncFoundation(seed.db);
    const space = await openAccountSpace(seed.db, owner);
    await seed.db.close();
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(path));
    admitGuestAccessForTests(space);
    try {
      const session = requireActiveOwnerSession();
      const db = await acquireGuestDatabase(session);
      const client = new LibrarySyncClient({ db, ownerId: owner, transport: w.server.transport(USER_A), session });
      let scans = 0;
      await assert.rejects(client.sync({ initialPublication: 'grant', slice, between: async (p) => {
        if (p === 'scan' && ++scans === 1) admitGuestAccessForTests({ ...space, owner: ownerIdFromSupabaseUser(USER_B), spaceId: 'other' });
      } }), /stale_session/);
      assert.equal(scans, 1);
      assert.equal(w.server.space(USER_A, 'preview')!.head, 0);
    } finally {
      await closeGuestDatabaseForTests();
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
    }
  }));
});
