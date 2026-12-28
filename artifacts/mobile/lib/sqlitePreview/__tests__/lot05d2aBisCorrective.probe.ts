/**
 * Reproduces the B01 and B02 findings of the second 05D.2A bis counter-audit.
 * With ANYCHESS_LOCAL_SUPABASE_ENV it runs against local Supabase, otherwise the simulator.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entityWireBytes, SYNC_LIMITS, SyncTransportError, type SyncTransport } from '../sync/remote/contract.ts';
import { checkPull, checkSnapshot } from '../sync/remote/validate.ts';
import { decodeCursor } from '../sync/remote/contract.ts';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { blind, largeRivals, raw } from './lot05d2aBisFixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';

let backend: { transport: (u: string) => SyncTransport; close?: () => Promise<void> } = new MemorySyncServer();
const local = Boolean(process.env.ANYCHESS_LOCAL_SUPABASE_ENV);
if (local) {
  const { ReplayBackend } = await import('./localSupabase/replayBackend.ts');
  backend = await ReplayBackend.create();
}
const dir = await mkdtemp(join(tmpdir(), 'corrective-'));
const out: Record<string, unknown> = { backend: local ? 'local-supabase' : 'simulator' };
const devices: Device[] = [];
const device = async (user: string) => {
  const d = await new Device(join(dir, `${devices.length}.db`), user, `s${devices.length}`, backend.transport(user)).open();
  devices.push(d);
  await d.sync();
  return d;
};
const contract = (entities: any[]) => entities.reduce((n, e) => n + entityWireBytes(e), SYNC_LIMITS.envelopeBytes as number);
const verdict = async (f: () => Promise<unknown>) => { try { await f(); return 'accepted'; } catch (e: any) { return e.detail ?? e.code; } };

try {
  const t = backend.transport(USER_A);
  const writers = await Promise.all([0, 1, 2, 3].map((i) => raw(t, `w${i}`)));
  const batches = await Promise.all(writers.map((w, i) => Promise.all(Array.from({ length: 50 }, (_, j) => w.folder(`folder-${i}-${j}`, `F${i}-${j}`)))));
  await Promise.all(writers.map((w, i) => w.push(...batches[i]!)));
  const known = batches.flat().map((o) => o.digest);
  const w = writers[0]!;
  const budget = { maxBytes: 65536, known };
  const pull = await t.pull({ ...w.at, cursor: w.cursor, limit: 200, ...budget });
  const o = await t.open({ ...w.scope, installId: 'snap', restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const snap = await t.snapshot({ ...w.scope, installId: 'snap', generation: o.generation, page: null, limit: 200, ...budget });
  out.b01 = {
    pull: { rows: pull.entities.length, json: Buffer.byteLength(JSON.stringify(pull)), contract: contract(pull.entities), client: await verdict(() => checkPull(pull, decodeCursor(w.cursor)!, 200, budget)) },
    snapshot: { rows: snap.entities.length, json: Buffer.byteLength(JSON.stringify(snap)), contract: contract(snap.entities), client: await verdict(() => checkSnapshot(snap, o.spaceEpoch, o.generation, 200, null, null, budget)) },
  };

  const { USER_B } = await import('./lot05d1Fixture.ts');
  const d = await device(USER_B);
  const r = await raw(backend.transport(USER_B), 'rival', USER_B);
  for (let i = 0; i < 24; i++) await d.store.createFolder(`c${i}`);
  await r.push(...(await largeRivals(d, 'rival')));
  const base = d.transport;
  const sent: Array<{ bytes: number; items: number; maxBytes: number }> = [];
  let pushes = 0;
  const limited: SyncTransport = {
    ...base,
    push: (q) => { pushes++; return base.push(q); },
    content: async (q) => {
      const bytes = Buffer.byteLength(JSON.stringify({ p_request: q }));
      sent.push({ bytes, items: q.items.length, maxBytes: q.maxBytes ?? SYNC_LIMITS.responseBytes });
      if (bytes > 2100) throw new SyncTransportError('batch_too_large');
      return base.content(q);
    },
  };
  d.use(blind(limited));
  const cycles: unknown[] = [];
  for (let i = 0; i < 3; i++) {
    cycles.push(await verdict(() => d.sync({})));
    await d.restart();
    d.use(limited);
  }
  out.b02 = { cycles, first: sent[0], attempts: sent.slice(0, 8), last: sent[sent.length - 1], versions: (await d.conflicts()).length, pushes };
  console.log(JSON.stringify(out));
} finally {
  for (const d of devices) await d.db.close().catch(() => undefined);
  await backend.close?.();
  await rm(dir, { recursive: true, force: true });
}
