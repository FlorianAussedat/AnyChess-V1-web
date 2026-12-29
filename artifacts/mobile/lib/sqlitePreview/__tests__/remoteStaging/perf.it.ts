import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, perfLevel } from './env.ts';
import { record, scenario } from './report.ts';
import { stagingWorld } from './world.ts';

const pgn = (i: number) => `[Event "P${i}"]\n[White "W"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 *\n`;

describe('05D.2B remote performance', { skip: !groupEnabled('perf') }, () => {
  it('measures a progressive publication and recovery', async () => {
    const level = perfLevel();
    if (level >= 3 && process.env.ANYCHESS_REMOTE_PERF_ALLOW_MAX !== '1') {
      record({ group: 'perf', name: 'level-3', status: 'not_run', remote: false, ms: 0, detail: 'quota budget not confirmed' });
      return;
    }
    const sizes = level === 1 ? [10, 100] : level === 2 ? [10, 100, 1000, 2000] : [10, 100, 1000, 2000, 5000];
    await scenario('perf', `level-${level}`, true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      for (const n of sizes) {
        const a1 = await w.install(session);
        const a2 = await w.install(session);
        const text = Array.from({ length: n }, (_, i) => pgn(i)).join('\n');
        const imported = await a1.store.importPgnText(text, `n${n}.pgn`);
        assert.equal(imported.imported.length, n);
        const t0 = Date.now();
        await a1.sync({ initialPublication: 'grant' });
        const publishMs = Date.now() - t0;
        const t1 = Date.now();
        await a2.sync({ initialPublication: 'grant' });
        const recoverMs = Date.now() - t1;
        const idle = Date.now();
        await a1.sync({});
        record({
          group: 'perf', name: `games-${n}`, status: 'passed', remote: true, ms: Date.now() - t0,
          detail: JSON.stringify({ publishMs, recoverMs, idleMs: Date.now() - idle, client: 'node-vm' }),
        });
      }
    }));
  });
});
