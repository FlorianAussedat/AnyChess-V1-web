import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { describe, it } from 'node:test';
import { syncPayloadDigest } from '../../sync/outbox.ts';
import { groupEnabled, perfLevel } from './env.ts';
import { marker } from './registry.ts';
import { record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

const pgn = (n: number, i: number) => `[Event "${marker(`P${n}-${i}`)}"]\n[White "W"]\n[Black "B${i}"]\n[Result "*"]\n\n1. e4 e5 *\n`;

describe('05D.2B remote performance', { skip: !groupEnabled('perf') }, () => {
  it('measures a progressive publication and recovery', async () => {
    const level = perfLevel();
    if (level >= 2 && process.env.ANYCHESS_REMOTE_PERF_ALLOW_LARGE !== '1') {
      record({ group: 'perf', name: `level-${level}`, status: 'not_run', remote: false, ms: 0, detail: 'large remote tiers need separate authorization' });
      return;
    }
    const sizes = level === 1 ? [10, 100] : level === 2 ? [1000, 2000] : [5000, 10000];
    await scenario('perf', `level-${level}`, true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      const a1 = await w.install(session, { slot: 1 });
      const a2 = await w.install(session, { slot: 3 });
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      for (const [index, n] of sizes.entries()) {
        const text = Array.from({ length: n }, (_, i) => pgn(n, i)).join('\n');
        const imported = await a1.store.importPgnText(text, `${marker(`n${n}`)}.pgn`);
        assert.equal(imported.imported.length, n);
        const ids = imported.imported.map((g) => g.id);
        const beforeReq = a1.proxy.requests;
        const beforeOut = a1.proxy.bytesOut;
        const beforeIn = a1.proxy.bytesIn;
        const t0 = Date.now();
        await a1.sync({});
        const publishMs = Date.now() - t0;
        const t1 = Date.now();
        await a2.sync({});
        const recoverMs = Date.now() - t1;
        const sent = await a1.entities();
        const received = await a2.entities();
        assert.deepEqual(received, sent);
        for (const id of ids) {
          const left = await a1.store.getGame(id);
          const right = await a2.store.getGame(id);
          assert.ok(left);
          assert.ok(right);
          assert.equal(right!.moves.map((m) => m.san).join(' '), left!.moves.map((m) => m.san).join(' '));
          assert.equal(await syncPayloadDigest(JSON.stringify(right!.moves)), await syncPayloadDigest(JSON.stringify(left!.moves)));
        }
        assert.equal(new Set(ids).size, n);
        assert.equal((await a1.pending()).length, 0);
        assert.equal((await a2.pending()).length, 0);
        assert.equal((await a1.conflicts()).length, 0);
        assert.equal((await a2.conflicts()).length, 0);
        const idleAt = Date.now();
        const idle = await a1.sync({});
        const idleMs = Date.now() - idleAt;
        assert.equal(idle.pushed, 0);
        const warmAt = Date.now();
        assert.equal((await a1.sync({})).pushed, 0);
        record({
          group: 'perf', name: `games-${n}`, status: 'passed', remote: true, ms: Date.now() - t0,
          detail: JSON.stringify({
            temperature: index === 0 ? 'cold' : 'warm',
            publishMs, recoverMs, idleMs, warmIdleMs: Date.now() - warmAt,
            created: ids.length,
            requests: a1.proxy.requests - beforeReq,
            bytesOut: a1.proxy.bytesOut - beforeOut,
            bytesIn: a1.proxy.bytesIn - beforeIn,
            rss: process.memoryUsage().rss,
            sqliteBytes: statSync(a1.path).size,
            client: 'node-vm',
          }),
        });
      }
    }));
  });
});
