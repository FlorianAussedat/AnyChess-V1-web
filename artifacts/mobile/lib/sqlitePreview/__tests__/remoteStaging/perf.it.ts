import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, perfLevel } from './env.ts';
import { marker } from './registry.ts';
import { record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

const pgn = (i: number) => `[Event "${marker(`P${i}`)}"]\n[White "W"]\n[Black "B${i}"]\n[Result "*"]\n\n1. e4 e5 *\n`;

describe('05D.2B remote performance', { skip: !groupEnabled('perf') }, () => {
  it('measures a progressive publication and recovery', async () => {
    const level = perfLevel();
    if (level >= 2 && process.env.ANYCHESS_REMOTE_PERF_ALLOW_LARGE !== '1') {
      record({ campaignId: '', group: 'perf', name: `level-${level}`, status: 'not_run', remote: false, ms: 0, detail: 'large remote tiers need separate authorization' });
      return;
    }
    const sizes = level === 1 ? [10, 100] : level === 2 ? [1000, 2000] : [5000];
    await scenario('perf', `level-${level}`, true, async () => stagingWorld(async (w) => {
      const session = await w.session('B');
      for (const n of sizes) {
        const a1 = await w.install(session, { slot: 1 });
        const a2 = await w.install(session, { slot: 2 });
        await a1.sync({ initialPublication: 'grant' });
        await a2.sync({ initialPublication: 'grant' });
        const text = Array.from({ length: n }, (_, i) => pgn(i)).join('\n');
        const imported = await a1.store.importPgnText(text, `${marker(`n${n}`)}.pgn`);
        assert.equal(imported.imported.length, n);
        const ids = imported.imported.map((g) => g.id);
        const t0 = Date.now();
        await a1.sync({});
        const publishMs = Date.now() - t0;
        const t1 = Date.now();
        await a2.sync({});
        const recoverMs = Date.now() - t1;
        for (const id of ids) {
          assert.ok(await a1.store.getGame(id));
          assert.ok(await a2.store.getGame(id));
        }
        assert.equal((await a1.pending()).length, 0);
        assert.equal((await a2.pending()).length, 0);
        assert.equal((await a1.conflicts()).length, 0);
        const idleAt = Date.now();
        const idle = await a1.sync({});
        assert.equal(idle.pushed, 0);
        record({
          campaignId: '', group: 'perf', name: `games-${n}`, status: 'passed', remote: true, ms: Date.now() - t0,
          detail: JSON.stringify({ publishMs, recoverMs, idleMs: Date.now() - idleAt, created: ids.length, client: 'node-vm' }),
        });
      }
    }));
  });
});
