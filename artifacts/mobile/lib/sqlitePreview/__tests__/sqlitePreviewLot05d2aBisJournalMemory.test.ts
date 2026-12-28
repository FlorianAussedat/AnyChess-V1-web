/** 05D.2A bis correction B10: recovery under a constrained V8 heap. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { syncPayloadDigest } from '../sync/outbox.ts';
import { captureSyncStateBeforeRestore, syncReconcileJournalPath, syncReconcileObligationPath } from '../sync/restore.ts';
import { seedConflicts } from './restoreJournalFixture.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { OWNER, paths } from './syncRestoreFixture.ts';

const probe = fileURLToPath(new URL('./restoreJournalCrash.probe.ts', import.meta.url));
const loader = fileURLToPath(new URL('../../../scripts/register-tsx-loader.mjs', import.meta.url));
const run = (dir: string, stage: string, heap: number) =>
  spawnSync(process.execPath, ['--no-warnings', `--max-old-space-size=${heap}`, '--experimental-strip-types', '--import', loader, probe, dir, stage], { encoding: 'utf8', timeout: 180_000 });

describe('B10 recovery under a constrained heap', () => {
  it('captures and resumes 20 large conflicts with a 128 MiB heap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'b10m-'));
    try {
      await seedConflicts(dir, 20);
      const { activeDb, root } = paths(dir);
      const backup = join(dir, 'backup.db');
      const target = createHash('sha256').update(readFileSync(backup)).digest('hex');

      // Historical format, prepared outside the constrained process.
      const db = NodeOpeningsSqlDatabase.open(activeDb);
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.close();
      const record = { version: 1, id: 'legacy', kind: 'local', activeDb, owner: OWNER, hadActive: true, sourceFingerprint: 'x', sourceSha256: 'y', targetSha256: target, at: Date.now() };
      const seal = async (v: object) => { const body = JSON.stringify(v); return `${await syncPayloadDigest(body)}\n${body}`; };
      const legacy = await seal({ ...record, preserved });

      const captured = run(dir, 'before-swap', 128);
      assert.equal(captured.status, 77, captured.stderr);
      copyFileSync(backup, activeDb);
      const resumed = run(dir, 'resume', 128);
      assert.match(resumed.stdout, /outcome:reconciled/, resumed.stderr);

      await createNodeGenerationBackupRuntime().fs.mkdir(root);
      writeFileSync(syncReconcileJournalPath(root), legacy);
      writeFileSync(syncReconcileObligationPath(activeDb), await seal(record));
      copyFileSync(backup, activeDb);
      const old = run(dir, 'resume', 128);
      assert.match(old.stdout, /outcome:reconciled/, old.stderr);
      const check = NodeOpeningsSqlDatabase.open(activeDb);
      assert.equal(Number((await check.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_conflicts'))!.n), 40);
      await check.close();
    } finally {
      await removeSqlitePreviewTempRoot(dir);
    }
  });
});
