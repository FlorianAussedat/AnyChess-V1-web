/**
 * Child process for restore reconciliation interruptions.
 * Exit 77 means the parent must resume from the durable journal.
 */
import { copyFile } from 'node:fs/promises';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  captureSyncStateBeforeRestore,
  finishSyncReconcileJournal,
  persistSyncReconcileJournal,
  reconcileSyncStateAfterRestore,
  resumeSyncReconcileJournal,
  setSyncReconcileFaultsForTests,
} from '../sync/restore.ts';

const [, , activeDb, backupDb, mode] = process.argv;

if (mode === 'resume') {
  await resumeSyncReconcileJournal(activeDb);
  process.exit(0);
}

const live = NodeOpeningsSqlDatabase.open(activeDb);
const preserved = await captureSyncStateBeforeRestore(live);
await live.close();
await persistSyncReconcileJournal(activeDb, preserved);
if (mode === 'after-capture') process.exit(77);

await copyFile(backupDb, activeDb);
if (mode === 'after-swap') process.exit(77);

const restored = NodeOpeningsSqlDatabase.open(activeDb);
try {
  await reconcileSyncStateAfterRestore(restored, preserved);
} finally {
  await restored.close();
}
if (mode === 'after-reconcile') process.exit(77);

setSyncReconcileFaultsForTests(null);
await finishSyncReconcileJournal(activeDb, preserved);
