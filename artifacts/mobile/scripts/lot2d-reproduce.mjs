/**
 * Import abandonment and startup recovery reproduction on HEAD d7503494.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot2d-reproduce.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { synthGame } from '../lib/gameLibrary/sqlite/__tests__/fixtures.ts';
import { setActiveGameLibraryStore, getActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import {
  clearProductRehearsalSession,
  getProductRehearsalPort,
} from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { GameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
import { abandonInterruptedImport } from '../lib/gameLibrary/sqlite/importRecovery.ts';
import { importDigest } from '../lib/gameLibrary/sqlite/importIdentity.ts';
import { workspaceBackup, prepareWorkspaceRestore, resumeWorkspaceRestore } from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';
import { bootstrapProductRehearsalWorkspace } from '../lib/gameLibrary/sqlite/productRehearsalBootstrap.ts';
import { decodeAndValidateBackup } from '../lib/personalBackup/format.ts';
import { sourceKey } from '../lib/gameLibrary/sqlite/migrationSource.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

async function importedIds(fileText) {
  const decoded = await decodeAndValidateBackup(fileText);
  if (!decoded.ok) return { ok: false, ids: [] };
  const doc = JSON.parse(decoded.envelope.docs[sourceKey]);
  return { ok: true, ids: doc.games.map((game) => game.id).filter((id) => id.startsWith('keep-')) };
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
let bundle = await createPublishedStorageBundle(port, 'rehearsal');
const store = await GameLibraryStore.forWorkspaceRehearsal(port);
const generation = String(await control(d.db, 'guest', 'active_generation'));
const games = Array.from({ length: 9 }, (_, i) =>
  synthGame(100 + i, { id: 'keep-' + i, folderId: 'child' }),
);
const original = port.db.withTransaction.bind(port.db);
let cut = false;
port.db.withTransaction = async (fn) => {
  const result = await original(fn);
  if (!cut) {
    const count = await port.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'keep-*'",
      [Number(generation)],
    );
    if ((count?.n ?? 0) > 0) {
      cut = true;
      throw new Error('cut_after_batch');
    }
  }
  return result;
};
try {
  await store.addGames(games);
  console.log('IMPORT_CUT', 'none');
} catch (error) {
  console.log('IMPORT_CUT', message(error));
}
port.db.withTransaction = original;
const cursor = JSON.parse(
  (
    await d.db.getFirst(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.journal.' + generation],
    )
  ).value,
).cursor;
console.log('IMPORT_CURSOR', cursor);
const sqlKept = (
  await d.db.getFirst(
    "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'keep-*'",
    [Number(generation)],
  )
)?.n;
console.log('SQL_KEPT_BEFORE_ABANDON', sqlKept);
const digest = await importDigest(
  games,
  games.map((game) => game.folderId ?? null),
);
await abandonInterruptedImport(port, digest);
const sqlAfter = (
  await d.db.getFirst(
    "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'keep-*'",
    [Number(generation)],
  )
)?.n;
console.log('SQL_KEPT_AFTER_ABANDON', sqlAfter);
let backupError = null;
let backupIds = [];
let backupText = null;
try {
  const backup = await workspaceBackup(port);
  backupText = backup.fileText;
  const parsed = await importedIds(backup.fileText);
  backupIds = parsed.ids;
  console.log('BACKUP_OK', parsed.ok);
} catch (error) {
  backupError = message(error);
  console.log('BACKUP_ERROR', backupError);
}
console.log('BACKUP_KEPT_IDS', JSON.stringify(backupIds));
let restoredIds = [];
let restoreError = null;
if (backupText) {
  try {
    const safety = await workspaceBackup(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    await prepareWorkspaceRestore(port, backupText, safety);
    const resumed = await resumeWorkspaceRestore(port);
    console.log('RESTORE_GENERATION', resumed.generation);
    bundle = await createPublishedStorageBundle(port, 'rehearsal');
    const opened = getActiveGameLibraryStore();
    for (let i = 0; i < 8; i++) {
      const game = await opened.getGame('keep-' + i);
      if (game) restoredIds.push(game.id);
    }
  } catch (error) {
    restoreError = message(error);
  }
}
console.log('RESTORE_ERROR', restoreError);
console.log('RESTORED_KEPT_IDS', JSON.stringify(restoredIds));
const backupDefect = sqlAfter === 8 && (backupError != null || backupIds.length !== 8 || restoredIds.length !== 8);
console.log('ABANDONED_IMPORT_NOT_RESTORABLE', backupDefect);

bundle.invalidate();
setActiveGameLibraryStore(null);
clearProductRehearsalSession();

const boot = await lab(8);
await boot.run();
boot.kv.locked = false;
for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
  await boot.kv.inject(key, value);
}
const first = await bootstrapProductRehearsalWorkspace({
  kv: boot.kv,
  openDb: async () => boot.db,
  reopen: () => boot.reopen(),
});
console.log('BOOT_FIRST', first.stage);
const bootPort = getProductRehearsalPort();
const bootStore = await GameLibraryStore.forWorkspaceRehearsal(bootPort);
const bootGeneration = String(await control(boot.db, 'guest', 'active_generation'));
const bootGames = Array.from({ length: 9 }, (_, i) =>
  synthGame(200 + i, { id: 'bootkeep-' + i, folderId: 'child' }),
);
const bootOriginal = boot.db.withTransaction.bind(boot.db);
let bootCut = false;
boot.db.withTransaction = async (fn) => {
  const result = await bootOriginal(fn);
  if (!bootCut) {
    const count = await boot.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'bootkeep-*'",
      [Number(bootGeneration)],
    );
    if ((count?.n ?? 0) > 0) {
      bootCut = true;
      throw new Error('cut_after_batch');
    }
  }
  return result;
};
try {
  await bootStore.addGames(bootGames);
} catch (error) {
  console.log('BOOT_IMPORT_CUT', message(error));
}
boot.db.withTransaction = bootOriginal;
clearProductRehearsalSession();
setActiveGameLibraryStore(null);
await boot.reopen();
let bootError = null;
try {
  await bootstrapProductRehearsalWorkspace({
    kv: boot.kv,
    openDb: async () => boot.db,
    reopen: () => boot.reopen(),
  });
} catch (error) {
  bootError = message(error);
}
console.log('BOOT_AFTER_IMPORT', bootError);
console.log('BOOT_PORT_KEPT', Boolean(getProductRehearsalPort()));
const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
const recovery = layout.slice(layout.indexOf('function PersonalBackupRecoveryScreen'));
const bootScreen = readFileSync(join(root, 'components/rehearsal/RehearsalBootScreen.tsx'), 'utf8');
const wired =
  /resumeInterruptedImport/.test(recovery) &&
  /abandonInterruptedImport/.test(recovery);
console.log('RECOVERY_SCREEN_RESUME', /resumeInterruptedImport/.test(recovery));
console.log('RECOVERY_SCREEN_ABANDON', /abandonInterruptedImport/.test(recovery));
console.log('BOOT_SCREEN_RESUME', /resumeInterruptedImport/.test(bootScreen));
console.log('STARTUP_RECOVERY_COMMANDS_MISSING', !wired);
await boot.db.close();
await d.db.close();

if (!backupDefect || wired) {
  console.log('LOT2D_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('LOT2D_REPRODUCED');
