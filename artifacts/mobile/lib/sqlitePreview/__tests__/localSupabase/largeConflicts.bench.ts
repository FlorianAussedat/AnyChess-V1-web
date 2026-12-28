/** Recovery of 50 large conflicts after a lost push response (A01). */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncPayloadDigest } from '../../sync/outbox.ts';
import { canonicalJson } from '../../sync/payload.ts';
import { SYNC_PROTOCOL_VERSION, type RemoteOp } from '../../sync/remote/contract.ts';
import { remoteOpFromOutbox } from '../../sync/remote/session.ts';
import type { SupabaseSyncExchange } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';
import { createAccount, deleteAccount, signIn, space } from './stack.ts';

const dir = await mkdtemp(join(tmpdir(), 'fat-'));
const account = await createAccount();
const sa = await signIn(account);
const sb = await signIn(account);
const calls: SupabaseSyncExchange[] = [];
let peak = 0, heap = 0;
const sample = () => { const u = process.memoryUsage(); peak = Math.max(peak, u.rss); heap = Math.max(heap, u.heapUsed); };
const raw = sa.transport();
const scope = { protocol: SYNC_PROTOCOL_VERSION, expectedUserId: account.id, appId: 'preview' as const, installId: 'raw-a' };
const o = await raw.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
const at = { ...scope, generation: o.generation };
const snap = await raw.snapshot({ ...at, page: null, limit: 200 });
await raw.completeReconcile({ ...at, cursor: snap.resumeCursor, settledSeq: 0 });

let interrupt = false;
const transport = sb.transport({
  timeoutMs: 120_000,
  observe: (e) => { calls.push(e); sample(); },
  fetch: async (input, init) => {
    const res = await fetch(input, init);
    if (interrupt && String(input).endsWith('_push')) {
      interrupt = false;
      const reader = res.body!.getReader();
      let got = 0;
      const stream = new ReadableStream({
        async pull(c) {
          const { done, value } = await reader.read();
          if (done || got > 5_000_000) { await reader.cancel(); c.error(new Error('cut')); return; }
          got += value.byteLength; c.enqueue(value);
        },
      });
      return new Response(stream, { status: res.status });
    }
    return res;
  },
});
const b = await new Device(join(dir, 'b.db'), account.id, 'sb', transport).open(true);
await b.sync();
for (let i = 0; i < 50; i++) await b.store.createFolder(`f${i}`);
const ops = await b.pending();
const expected = new Map<string, string>();
for (const [i, row] of ops.entries()) {
  const base = remoteOpFromOutbox(row, 2);
  const payload = canonicalJson({ ...JSON.parse(base.payload), name: '\\'.repeat(524_130) });
  const op: RemoteOp = { ...base, opId: `a-${i}`, seq: i + 1, payload, digest: await syncPayloadDigest(payload) };
  expected.set(op.entityId, op.digest);
  const r = await raw.push({ ...at, settledSeq: 0, ops: [op] });
  assert.equal(r.results[0]!.outcome, 'applied');
}
// Hold B's pull so that the conflict is discovered on push.
const held = { ...transport, pull: async (q: Parameters<typeof transport.pull>[0]) => {
  const page = await transport.pull({ ...q, limit: 1 });
  return { ...page, entities: [], cursor: q.cursor, hasMore: false, rangeCount: 0, pageHash: '000000000000' };
} };
b.use(held);
calls.length = 0;
interrupt = true;
await assert.rejects(b.sync({}));
const first = calls.find((c) => c.rpc.endsWith('_push'))!;
assert.equal(space(account.id)!.receipts, 100);
b.use(transport);
await b.restart();
calls.length = 0;
globalThis.gc?.();
const start = process.memoryUsage().rss;
peak = start; heap = 0;
const timer = setInterval(sample, 5);
const t0 = performance.now();
const report = await b.sync({});
const ms = Math.round(performance.now() - t0);
clearInterval(timer); sample();
const by: Record<string, { calls: number; bytes: number }> = {};
for (const c of calls) { const x = (by[c.rpc] ??= { calls: 0, bytes: 0 }); x.calls++; x.bytes += c.responseBytes; }
const remote = (await b.conflicts()).filter((c) => c.origin === 'remote');
for (const [id, digest] of expected) assert.ok(remote.some((c) => c.entity_id === id && c.digest === digest && Number(c.revision) === 1));
console.log(JSON.stringify({
  initialRequest: first.requestBytes, conflicts: report.conflicts, ms, requests: calls.length,
  down: calls.reduce((n, c) => n + c.responseBytes, 0), up: calls.reduce((n, c) => n + c.requestBytes, 0),
  maxResponse: Math.max(...calls.map((c) => c.responseBytes)), by,
  rssStartMiB: Math.round(start / 2 ** 20), rssPeakMiB: Math.round(peak / 2 ** 20), heapPeakMiB: Math.round(heap / 2 ** 20),
  maxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
}));
await b.db.close();
deleteAccount(account);
await removeSqlitePreviewTempRoot(dir);
