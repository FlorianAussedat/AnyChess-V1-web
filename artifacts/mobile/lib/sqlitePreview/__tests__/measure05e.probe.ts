/** Local diagnostic only. Use --max-old-space-size=128 --expose-gc. */
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { world } from './lot05d1Fixture.ts';
import { inspectConflict } from '../sync/conflictResolution.ts';
import { reviewContent, reviewVersions } from '../sync/conflictReview.ts';
import { assertSyncScope, rememberSyncVersion } from '../sync/outbox.ts';

await world(async ({ device }) => {
  const d = await device();
  const { appId } = await assertSyncScope(d.db, d.owner);
  const key = { entity_kind: 'game', entity_id: 'large' };
  for (let i = 1; i <= 100; i++) {
    await rememberSyncVersion(d.db, {
      ...key, owner_id: d.owner, app_id: appId, op_id: null, op_kind: 'update',
      payload: i + '♞'.repeat(320000), local_revision: i,
    }, 'local', 'bench', i);
    if (![1, 10, 50, 100].includes(i)) continue;
    global.gc?.();
    const before = process.memoryUsage();
    const start = performance.now();
    const details = await inspectConflict(d.db, d.owner, 'game', key.entity_id);
    const page = await reviewVersions(d.db, d.owner, key);
    const list = performance.now();
    assert.equal(details.versions.length, i);
    assert.equal(page.length, Math.min(i, 20));
    assert.ok(details.versions.every(v => !('payload' in v)));
    const content = await reviewContent(d.db, d.owner, page[0]!);
    assert.equal(content.length, 320001);
    const end = performance.now();
    const after = process.memoryUsage();
    console.log(JSON.stringify({ versions: i, listMs: list - start, openMs: end - list,
      heapDelta: after.heapUsed - before.heapUsed, rss: after.rss,
      maxRssKiB: process.resourceUsage().maxRSS, fileBytes: (await stat(d.path)).size }));
  }
});
