// Run with Node 24 --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs
import { device, populate, large } from '../lib/storage/__tests__/vc30Fixture.ts';
import { startLocalWorkspace, readRescuePage } from '../lib/storage/runStorageMigrations.ts';
import { PreferencesStore } from '../lib/preferences/PreferencesStore.ts';
import { PERSONAL_RESTORE_JOURNAL_KEY as journal } from '../lib/personalBackup/restoreJournal.ts';
for (const count of [100, 1000, 5000]) {
  const d = await device();
  await d.inspect();
  await populate(d, 'bench');
  const library = await large(d, count);
  for (const mode of ['normal', 'rescue', 'resume']) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      if (mode === 'resume')
        await d.raw.setItem(
          journal,
          JSON.stringify({
            version: 1,
            ownerId: 'guest',
            phase: 'completed',
            backupId: 'test',
            previousDocsDigest: 'before',
            targetDocsDigest: 'after',
            holdPersisted: true,
          }),
        );
      d.raw.reads = d.metrics.queries = d.raw.compressed = 0;
      global.gc();
      const before = process.memoryUsage();
      const start = performance.now();
      let ready = null;
      if (mode === 'rescue') await readRescuePage(0, d.raw, d.db);
      else
        await startLocalWorkspace({
          inspect: d.inspect,
          recover: async () => {
            if (mode === 'resume') await d.raw.removeItem(journal);
            return { status: 'ready' };
          },
          load: async () => new PreferencesStore(d.store).loadForStartup(),
          cancelled: () => false,
          enable: () => {
            ready = performance.now() - start;
          },
        });
      const elapsed = performance.now() - start;
      const after = process.memoryUsage();
      runs.push([
        elapsed,
        ready,
        (after.heapUsed - before.heapUsed) / 1048576,
        (after.rss - before.rss) / 1048576,
        d.metrics.queries,
        d.raw.reads,
        d.raw.compressed,
      ]);
    }
    console.log(
      count,
      library.length,
      mode,
      runs[0]
        .map((v, k) =>
          v === null
            ? null
            : +runs
                .map((r) => r[k])
                .sort((a, b) => a - b)[1]
                .toFixed(2),
        )
        .join(' '),
    );
  }
  await d.db.close();
}
