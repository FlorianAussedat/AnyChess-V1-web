import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { statSync } from 'node:fs';
import { sourceKey } from '../lib/gameLibrary/sqlite/migrationSource.ts';
import assert from 'node:assert/strict';
for (const n of [0, 100, 1000, 10000, 50000]) {
  const d = await lab(n);
  const initial = statSync(d.path).size;
  const input = Buffer.byteLength(await d.kv.getItem(sourceKey));
  global.gc();
  const begin = performance.now();
  const rss = process.memoryUsage().rss;
  let peak = rss,
    batches = 0;
  const observe = async (phase) => {
    peak = Math.max(peak, process.memoryUsage().rss);
    if (phase === 'after_commit') batches++;
  };
  await d.run(observe);
  const ms = performance.now() - begin,
    sql = d.metrics.sql;
  const restart = performance.now();
  await d.db.close();
  d.kv.unreadable = true;
  assert.equal((await d.run()).backend, 'sqlite_v1');
  const recovery = performance.now() - restart;
  assert.equal(d.kv.writes, 0);
  assert.equal((await d.db.getFirst('SELECT COUNT(*) n FROM games')).n, n);
  console.log(
    JSON.stringify({
      n,
      input,
      ms: Math.round(ms),
      sql,
      batches,
      deltaRSS: peak - rss,
      sqlBytes: statSync(d.path).size - initial,
      journal: d.metrics.journal,
      reopenMs: +recovery.toFixed(2),
    }),
  );
  await d.db.close();
}

const partial = await lab(1000);
await assert.rejects(
  partial.run(async (stage, cursor) => {
    if (stage === 'after_commit' && cursor === 500) throw Error('interrupted');
  }),
  /interrupted/,
);
await partial.db.close();
partial.metrics.sql = 0;
const resume = performance.now();
let remaining = 0;
await partial.run(async (stage) => {
  if (stage === 'after_commit') remaining++;
});
assert.equal(remaining, 6);
assert.equal(partial.kv.writes, 0);
console.log({
  resumeMs: Math.round(performance.now() - resume),
  remaining,
  sql: partial.metrics.sql,
});
await partial.db.close();
