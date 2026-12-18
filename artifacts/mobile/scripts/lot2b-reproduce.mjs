/**
 * Lot 2 follow-up reproduction on HEAD 3857c815, before product correction.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot2b-reproduce.mjs
 */
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { synthGame } from '../lib/gameLibrary/sqlite/__tests__/fixtures.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
} from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { GameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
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
const store = await GameLibraryStore.forWorkspaceRehearsal(port);
const generation = String(await control(d.db, 'guest', 'active_generation'));
const games = Array.from({ length: 9 }, (_, i) =>
  synthGame(100 + i, { id: 'bootfix-' + i, folderId: 'child' }),
);
const original = port.db.withTransaction.bind(port.db);
let cut = false;
port.db.withTransaction = async (fn) => {
  const result = await original(fn);
  const n = (
    await port.db.getFirst("SELECT COUNT(*) AS n FROM games WHERE id GLOB 'bootfix-*'")
  )?.n;
  if (!cut && (n ?? 0) > 0) {
    cut = true;
    throw new Error('cut_after_batch');
  }
  return result;
};
let cutError = null;
try {
  await store.addGames(games);
} catch (error) {
  cutError = message(error);
}
port.db.withTransaction = original;
const journal = await d.db.getFirst(
  'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
  ['guest', 'import.journal.' + generation],
);
const payload = await d.db.getFirst(
  "SELECT key FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'import.payload.*'",
);
bundle.invalidate();
setActiveGameLibraryStore(null);
clearProductRehearsalSession();
await d.reopen();

let sessionError = null;
let sessionReport = null;
try {
  sessionReport = await ensureProductRehearsalSession({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
} catch (error) {
  sessionError = message(error);
}

let resumeWithoutGames = null;
try {
  const resume = await GameLibraryStore.forImportResume(port);
  await resume.addGames([]);
  resumeWithoutGames = 'completed';
} catch (error) {
  resumeWithoutGames = message(error);
}

const findings = {
  cutError,
  journalCursor: journal?.value ? JSON.parse(journal.value).cursor : null,
  payloadKey: payload?.key ?? null,
  sessionError,
  sessionAttached: sessionReport?.attached ?? null,
  sessionSkipped: sessionReport?.skippedReason ?? null,
  portAfterSession: getProductRehearsalPort() != null,
  resumeWithoutGames,
  bootBlocked: sessionError === 'import_pending' || sessionReport?.skippedReason === 'import_pending',
  payloadMissing: payload == null,
};
console.log(JSON.stringify(findings, null, 2));
const reproduced =
  findings.cutError === 'cut_after_batch' &&
  findings.journalCursor === 8 &&
  findings.payloadMissing &&
  findings.bootBlocked;
if (!reproduced) {
  console.error('LOT2B_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('lot2b restart recovery defects reproduced');
bundle.invalidate();
clearProductRehearsalSession();
if (d.db.usable) await d.db.close();
