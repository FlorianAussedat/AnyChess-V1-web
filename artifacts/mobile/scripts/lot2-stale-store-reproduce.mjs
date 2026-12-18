/**
 * Precondition for Lot 2 on HEAD dda8c94: an old GameLibraryStore kept after restore
 * must not mutate the newly published generation.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot2-stale-store-reproduce.mjs
 */
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { GameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
import { prepareWorkspaceRestore, resumeWorkspaceRestore, workspaceBackup } from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

__setProductRehearsalRuntimeForTests(true);
const d = await lab(8);
await d.run();
d.kv.locked = false;
for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
  await d.kv.inject(key, value);
}
const port = {
  owner: 'guest',
  kv: d.kv,
  get db() {
    return d.db;
  },
  reopen: () => d.reopen(),
};
const bundle = await createPublishedStorageBundle(port, 'rehearsal');
const oldStore = await GameLibraryStore.forWorkspaceRehearsal(port);
const beforeGeneration = String(await control(d.db, 'guest', 'active_generation'));
const target = await workspaceBackup(port);
await oldStore.renameGame('g0', 'Before-Restore');
const safety = await workspaceBackup(port);
bundle.invalidate();
setActiveGameLibraryStore(null);
await prepareWorkspaceRestore(port, target.fileText, safety);
const resumed = await resumeWorkspaceRestore(port);
const afterGeneration = String(await control(d.db, 'guest', 'active_generation'));
const restoredName = (
  await d.db.getFirst("SELECT display_name AS name FROM games WHERE id='g0' AND generation=?", [
    Number(afterGeneration),
  ])
)?.name;
const folderBefore = (
  await d.db.getFirst(
    "SELECT COUNT(*) AS n FROM game_folders WHERE workspace_id='guest' AND generation=? AND name='Stale-Folder'",
    [Number(afterGeneration)],
  )
)?.n;

let renameError = null;
try {
  await oldStore.renameGame('g0', 'Stale-Rename');
} catch (error) {
  renameError = message(error);
}
let moveError = null;
try {
  await oldStore.moveGame('g1', 'root');
} catch (error) {
  moveError = message(error);
}
let folderError = null;
try {
  await oldStore.createFolder('Stale-Folder');
} catch (error) {
  folderError = message(error);
}

const folderAfter = (
  await d.db.getFirst(
    "SELECT COUNT(*) AS n FROM game_folders WHERE workspace_id='guest' AND generation=? AND name='Stale-Folder'",
    [Number(afterGeneration)],
  )
)?.n;
const moved = (
  await d.db.getFirst("SELECT folder_id AS folder FROM games WHERE id='g1' AND generation=?", [
    Number(afterGeneration),
  ])
)?.folder;
const renamed = (
  await d.db.getFirst("SELECT display_name AS name FROM games WHERE id='g0' AND generation=?", [
    Number(afterGeneration),
  ])
)?.name;

const findings = {
  beforeGeneration,
  afterGeneration,
  generationChanged: beforeGeneration !== afterGeneration,
  restoreVerified: resumed.verified === true,
  restoredName,
  renameError,
  moveError,
  folderError,
  folderBefore,
  folderAfter,
  movedFolder: moved,
  nameAfterOldRename: renamed,
  oldRenameWrote: renamed === 'Stale-Rename',
  oldMoveWrote: moved === 'root',
  oldFolderWrote: (folderAfter ?? 0) > (folderBefore ?? 0),
};
console.log(JSON.stringify(findings, null, 2));
const defect = findings.generationChanged && (findings.oldMoveWrote || findings.oldFolderWrote || findings.oldRenameWrote);
if (defect) console.log('stale store mutated the restored library');
else console.log('stale store did not mutate the restored library');
bundle.invalidate();
clearProductRehearsalSession();
if (d.db.usable) await d.db.close();
if (!defect) process.exit(2);
