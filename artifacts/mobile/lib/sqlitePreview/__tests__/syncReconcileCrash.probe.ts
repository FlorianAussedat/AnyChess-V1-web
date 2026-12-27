/**
 * Child process that runs a real local or cloud restore and dies at one step.
 * Exit 77 means the parent must recover from the files left on disk.
 */
import { restoreGuestGenerationBackup } from '../guestBackupSession.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { restoreSqliteCloudBackup } from '../sqliteCloudBackupSession.ts';
import { setSyncReconcileFaultsForTests } from '../sync/restore.ts';
import { bindCloud, bindLocal, bootRecovery, paths } from './syncRestoreFixture.ts';

const [, , dir, kind, mode, backupId, owner, spaceId] = process.argv;
const die = () => process.exit(77);

if (mode === 'resume') {
  const outcome = await bootRecovery(dir, owner, spaceId);
  process.stdout.write(outcome);
  process.exit(0);
}

const { activeDb } = paths(dir);
const runtime = createNodeGenerationBackupRuntime();
const fs = runtime.fs;
const write = fs.writeText;
const rename = fs.rename;
const remove = fs.remove;
const fileJournal = kind === 'cloud' ? 'cloud-restore.journal.json' : 'restore.journal.json';

fs.writeText = async (path, body) => {
  if (mode === 'sync-journal-temp' && path.endsWith('sync-reconcile.journal.json.tmp')) {
    await write(path, body.slice(0, 20));
    die();
  }
  await write(path, body);
};
fs.rename = async (from, to) => {
  await rename(from, to);
  if (mode === 'active-moved' && from === activeDb) die();
  if (mode === 'swapped' && to === activeDb) die();
};
fs.remove = async (path, options) => {
  if (mode === 'before-file-journal-clear' && path.endsWith(`/${fileJournal}`)) die();
  await remove(path, options);
  if (mode === 'after-file-journal-clear' && path.endsWith(`/${fileJournal}`)) die();
};
setSyncReconcileFaultsForTests({
  afterJournal: mode === 'journal-only' ? die : undefined,
  afterCapture: mode === 'captured' ? die : undefined,
  duringReconcile: mode === 'during-reconcile' ? die : undefined,
  afterReconcile: mode === 'reconciled' ? die : undefined,
  afterClear: mode === 'cleared' ? die : undefined,
});

if (kind === 'cloud') {
  bindCloud(dir, runtime, spaceId, { adopt: mode === 'adopted' ? die : undefined });
  await restoreSqliteCloudBackup(backupId);
} else {
  bindLocal(dir, runtime, owner, spaceId);
  await restoreGuestGenerationBackup(backupId);
}
process.exit(1);
