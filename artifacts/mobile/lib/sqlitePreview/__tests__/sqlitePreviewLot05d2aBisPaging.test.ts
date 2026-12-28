/** 05D.2A bis correction B01: every page representation respects the response budget. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSyncMeta, writeSyncMeta } from '../sync/migrate.ts';
import { decodeCursor, entityWireBytes, SYNC_LIMITS, SyncTransportError, type PageBudget, type RemoteOp, type SyncTransport, type WireEntity } from '../sync/remote/contract.ts';
import { checkPull, checkSnapshot, type SnapshotPosition } from '../sync/remote/validate.ts';
import { META } from '../sync/technical.ts';
import { USER_A, world, type Device, type World } from './lot05d1Fixture.ts';
import { blind, code, largeRivals, raw, spy } from './lot05d2aBisFixture.ts';

const BUDGETS = [64 * 1024, 128 * 1024, 1024 * 1024];
const contract = (entities: WireEntity[]) => entities.reduce((n, e) => n + entityWireBytes(e), SYNC_LIMITS.envelopeBytes as number);

async function publish(t: SyncTransport, id: (i: number) => string, name: (i: number) => string = (i) => `F${i}`) {
  const writers = await Promise.all([0, 1, 2, 3].map((w) => raw(t, `w${w}`)));
  const batches = await Promise.all(writers.map((w, i) => Promise.all(Array.from({ length: 50 }, (_, j) => w.folder(id(i * 50 + j), name(i * 50 + j))))));
  const results = await Promise.all(writers.map((w, i) => w.push(...batches[i]!)));
  assert.ok(results.flat().every((r) => r.outcome === 'applied'));
  return { writer: writers[0]!, ops: batches.flat() as RemoteOp[] };
}

async function walk(t: SyncTransport, writer: Awaited<ReturnType<typeof raw>>, budget: PageBudget, install: string) {
  const pulled: WireEntity[] = [];
  let cursor = writer.cursor;
  let pages = 0;
  for (;;) {
    const page = await t.pull({ ...writer.at, cursor, limit: 200, ...budget });
    await checkPull(page, decodeCursor(cursor)!, 200, budget);
    assert.ok(contract(page.entities) <= budget.maxBytes!);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= budget.maxBytes!);
    pulled.push(...page.entities);
    pages++;
    cursor = page.cursor;
    if (!page.hasMore) break;
    assert.ok(pages <= 200);
  }
  const scope = { ...writer.scope, installId: install };
  const o = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const snapped: WireEntity[] = [];
  let page: string | null = null;
  let position: SnapshotPosition | null = null;
  let resume: string | null = null;
  do {
    const s: Awaited<ReturnType<SyncTransport['snapshot']>> = await t.snapshot({ ...scope, generation: o.generation, page, limit: 200, ...budget });
    position = await checkSnapshot(s, o.spaceEpoch, o.generation, 200, position, resume, budget);
    assert.ok(contract(s.entities) <= budget.maxBytes!);
    assert.ok(Buffer.byteLength(JSON.stringify(s)) <= budget.maxBytes!);
    snapped.push(...s.entities);
    resume = s.resumeCursor;
    page = s.nextPage;
  } while (page);
  return { pulled, snapped, pages };
}

/** A device whose `n` folders are in conflict with remote versions it has not pulled yet. */
async function conflicted(w: World, n: number, fill = 'rival') {
  const d = await w.device();
  await d.sync();
  const r = await raw(w.server.transport(USER_A), 'rival');
  for (let i = 0; i < n; i++) await d.store.createFolder(`c${i}`);
  const rivals = await largeRivals(d, fill);
  for (let i = 0; i < rivals.length; i += 50) await r.push(...rivals.slice(i, i + 50));
  const base = d.transport;
  d.use(blind(base));
  assert.equal((await d.sync({})).conflicts, n);
  d.use(base);
  return { d, r, rivals, base };
}

const cursorOf = async (d: Device) => decodeCursor((await d.db.getFirst<{ pull_cursor: string }>('SELECT pull_cursor FROM sync_checkpoint'))!.pull_cursor)!.seq;

describe('B01 paging of known references', () => {
  it('bounds pull and snapshot pages for every budget and mix of representations', async () => world(async (w) => {
    const t = w.server.transport(USER_A);
    const { writer, ops } = await publish(t, (i) => (i % 3 === 0 ? `${i}` : i % 3 === 1 ? `dossier-é♞😀-${i}` : `folder-${i}`), (i) => (i % 5 ? `F${i}` : `${i}`.padEnd(3000, '"')));
    const digests = ops.map((o) => o.digest);
    const mixes = [digests, digests.filter((_, i) => i % 2), digests.slice(0, 150), []];
    let n = 0;
    for (const maxBytes of BUDGETS) {
      for (const known of mixes) {
        const { pulled, snapped } = await walk(t, writer, { maxBytes, ...(known.length ? { known } : {}) }, `s${n++ % 10}`);
        for (const list of [pulled, snapped]) {
          assert.equal(list.length, 200);
          assert.equal(new Set(list.map((e) => e.entityId)).size, 200);
          const held = new Set(known);
          for (const e of list) assert.equal(e.content === 'held', held.has(e.digest));
        }
      }
    }
  }));

  it('bounds pages of long Unicode identifiers', async () => world(async (w) => {
    const t = w.server.transport(USER_A);
    const { writer, ops } = await publish(t, (i) => `${'😀"\\'.repeat(60)}${i}`);
    const { pulled, snapped, pages } = await walk(t, writer, { maxBytes: 65536, known: ops.map((o) => o.digest) }, 'u');
    assert.equal(pulled.length, 200);
    assert.equal(snapped.length, 200);
    assert.ok(pages > 1);
  }));

  it('advances a client holding 200 known references under a persisted 64 KiB limit', async () => world(async (w) => {
    const { d, base } = await conflicted(w, 200);
    const before = await d.conflicts();
    await writeSyncMeta(d.db, META.limits, JSON.stringify({ page: { value: 65536, at: Date.now() } }));
    await d.restart();
    const head = w.server.space(USER_A, 'preview')!.head;
    const s = spy(base);
    d.use(s.transport);
    const report = await d.sync({});
    assert.equal(report.pulled, 200);
    assert.equal(await cursorOf(d), head);
    assert.ok(s.of('pull').length > 1);
    assert.equal(s.of('pull')[0]!.request.known.length, 200);
    assert.equal(s.of('push').length, 0);
    assert.deepEqual(await d.conflicts(), before);
  }));

  it('resumes interrupted and lost pages across several closures', async () => world(async (w) => {
    const { d, base } = await conflicted(w, 150);
    const more = await raw(w.server.transport(USER_A), 'more');
    for (let i = 0; i < 50; i++) assert.equal((await more.push(await more.folder(`extra-${i}`, `E${i}`.padEnd(4000, 'x'))))[0]!.outcome, 'applied');
    const limits = { page: 65536 };
    let pages = 0;
    d.use({ ...base, pull: async (q) => {
      const page = await base.pull(q);
      if (++pages % 2 === 0) throw new SyncTransportError('unavailable');
      return page;
    } });
    let cursor = await cursorOf(d);
    for (let i = 0; i < 2; i++) {
      await assert.rejects(d.sync({ limits }), code('unavailable'));
      await d.restart();
      const now = await cursorOf(d);
      assert.ok(now > cursor);
      cursor = now;
    }
    const s = spy(base);
    d.use(s.transport);
    await d.sync({ limits });
    assert.equal(await cursorOf(d), w.server.space(USER_A, 'preview')!.head);
    assert.equal(s.of('push').length, 0);
    assert.equal((await d.conflicts()).length, 300);
    assert.ok(await d.store.getFolder('extra-49'));
  }));

  it('lets independent installations snapshot and pull the same references', async () => world(async (w) => {
    const { d, base } = await conflicted(w, 200);
    const other = await w.device();
    const third = await w.device();
    await third.sync({ limits: { page: 128 * 1024 } });
    await Promise.all([d.sync({ limits: { page: 65536 } }), other.sync({ limits: { page: 65536 } })]);
    assert.deepEqual(await other.entities(), await third.entities());
    // A restore-like reconciliation snapshots with the known references.
    await writeSyncMeta(d.db, 'remote_repair', '1');
    const s = spy(base);
    d.use(s.transport);
    await d.sync({ limits: { page: 65536 } });
    assert.ok(s.of('snapshot').length > 1);
    assert.ok(s.of('snapshot').every((e) => e.response.entities.every((x: WireEntity) => x.content === 'held')));
    assert.equal(s.of('push').length, 0);
    assert.equal((await d.conflicts()).length, 400);
    assert.equal(await readSyncMeta(d.db, 'remote_repair'), null);
  }));
});
