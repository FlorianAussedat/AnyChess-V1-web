/** Replays the 05D.2A bis corrective scenarios against local Supabase and direct PostgreSQL. */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { decodeCursor, entityWireBytes, SYNC_LIMITS, type PullResponse, type SnapshotResponse } from '../../sync/remote/contract.ts';
import { checkPull, checkSnapshot } from '../../sync/remote/validate.ts';
import { useWorldBackend } from '../lot05d1Fixture.ts';
import { raw } from '../lot05d2aBisFixture.ts';
import { localWorld } from './fixture.ts';
import { ReplayBackend } from './replayBackend.ts';
import { PgConnection, resetSpaces, signIn } from './stack.ts';

let current: ReplayBackend | null = null;
useWorldBackend(async () => {
  await current?.close();
  current = await ReplayBackend.create();
  return current.asServer();
});
after(async () => {
  await current?.close();
  resetSpaces();
});

await import('../sqlitePreviewLot05d2aBisPaging.test.ts');
await import('../sqlitePreviewLot05d2aBisRequestSize.test.ts');

describe('B01 on direct PostgreSQL', () => {
  it('returns pages that satisfy the client contract', async () => localWorld(async (w) => {
    const account = await w.account();
    const t = (await signIn(account)).transport();
    const writers = await Promise.all([0, 1, 2, 3].map((i) => raw(t, `w${i}`, account.id)));
    const batches = await Promise.all(writers.map((r, i) => Promise.all(Array.from({ length: 50 }, (_, j) => r.folder(`f-${i}-${j}`, `F${i}-${j}`)))));
    await Promise.all(writers.map((r, i) => r.push(...batches[i]!)));
    const known = batches.flat().map((o) => o.digest);
    const r = writers[0]!;
    const pg = new PgConnection();
    try {
      for (const maxBytes of [65536, 131072, 1048576]) {
        const budget = { maxBytes, known };
        await pg.run('begin;');
        const pull = await pg.rpc<PullResponse>(account.id, 'pull', { ...r.at, cursor: r.cursor, limit: 200, ...budget });
        await checkPull(pull, decodeCursor(r.cursor)!, 200, budget);
        assert.ok(pull.entities.reduce((n, e) => n + entityWireBytes(e), SYNC_LIMITS.envelopeBytes as number) <= maxBytes);
        const scope = { ...r.scope, installId: `snap-${maxBytes}` };
        const o = await pg.rpc<{ generation: number; spaceEpoch: string }>(account.id, 'open', { ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
        const snap = await pg.rpc<SnapshotResponse>(account.id, 'snapshot', { ...scope, generation: o.generation, page: null, limit: 200, ...budget });
        await checkSnapshot(snap, o.spaceEpoch, o.generation, 200, null, null, budget);
        await pg.run('commit;');
      }
    } finally {
      pg.close();
    }
  }));
});
