/**
 * Child process for the block reconciliation journal. It dies with 77 at the named stage.
 * node ... restoreJournalCrash.probe.ts <dir> <stage>
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal, setSyncReconcileFaultsForTests } from '../sync/restore.ts';
import { OWNER, paths } from './syncRestoreFixture.ts';

const [, , dir, stage] = process.argv as [string, string, string, string];
const { activeDb, root } = paths(dir);
const backup = join(dir, 'backup.db');
const die = () => process.exit(77);
const runtime = createNodeGenerationBackupRuntime();
const fs = runtime.fs;
const { writeExclusive, writeText, remove } = fs;
let blocks = 0;
fs.writeExclusive = async (path, data) => {
  await writeExclusive(path, data);
  if (stage === 'during-capture' && path.endsWith('.blk') && ++blocks === 2) die();
};
fs.writeText = async (path, body) => {
  if (stage === 'before-publication' && path.endsWith('sync-reconcile.journal.json.tmp')) die();
  if (stage === 'during-migration' && path.endsWith('sync-reconcile.journal.json.tmp')) { await writeText(path, body.slice(0, 40)); die(); }
  await writeText(path, body);
};
fs.remove = async (path, options) => {
  if (stage === 'before-marker-removal' && path.endsWith('.sync-required')) die();
  await remove(path, options);
};
let slices = 0;
setSyncReconcileFaultsForTests({
  afterJournal: stage === 'after-manifest' ? die : undefined,
  afterCapture: stage === 'before-swap' ? die : undefined,
  duringReconcile: stage === 'during-reconcile' ? () => { if (slices >= 1) die(); } : undefined,
  afterSlice: stage === 'after-slice' ? die : stage === 'during-reconcile' ? () => { slices++; } : undefined,
  afterReconcile: stage === 'after-reconcile' ? die : undefined,
  afterClear: stage === 'after-finalization' ? die : undefined,
});

if (['during-capture', 'before-publication', 'after-manifest', 'before-swap', 'after-swap', 'during-reconcile', 'after-slice', 'after-reconcile', 'before-marker-removal', 'after-finalization'].includes(stage)) {
  const targetSha256 = createHash('sha256').update(readFileSync(backup)).digest('hex');
  await beginSyncReconcile(runtime, { root, activeDb, owner: OWNER, kind: 'local', targetSha256 });
  copyFileSync(backup, activeDb);
  if (stage === 'after-swap') die();
}
const outcome = await resumeSyncReconcileJournal(runtime, root, activeDb, OWNER);
process.stdout.write(`\noutcome:${outcome}\n`);
