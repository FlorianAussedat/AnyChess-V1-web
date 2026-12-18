/**
 * Lot 1C reproduction on HEAD be11057f, before product correction.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot1c-reproduce.mjs
 */
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../lib/gameLibrary/sqlite/rehearsalEdits.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { synthGame } from '../lib/gameLibrary/sqlite/__tests__/fixtures.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { GameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

async function published(n = 8) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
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
  return { d, port, bundle };
}

async function close(ctx) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

async function journalOf(db, generation) {
  const row = await db.getFirst(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    ['guest', 'import.journal.' + generation],
  );
  return row?.value ? JSON.parse(row.value) : null;
}

const findings = {};

{
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    const games = [
      synthGame(10, { id: 'lot1c-a', folderId: 'child' }),
      synthGame(11, { id: 'lot1c-b', folderId: 'child' }),
    ];
    let addError = null;
    try {
      await store.addGames(games);
    } catch (error) {
      addError = message(error);
    }
    const journal = await journalOf(ctx.d.db, generation);
    const imported = await ctx.d.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'lot1c-*'",
      [Number(generation)],
    );
    let readError = null;
    try {
      await store.getGame('g0');
    } catch (error) {
      readError = message(error);
    }
    findings.productAdd = {
      addError,
      journalCursor: journal?.cursor ?? null,
      journalTotal: journal?.total ?? null,
      imported: imported?.n ?? null,
      readError,
      productImportBlocked: addError === 'import_pending',
      journalLeftOpen: journal?.cursor === 0 && journal?.total === 2,
    };
  } finally {
    await close(ctx);
  }
}

{
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = [
      synthGame(12, { id: 'bypass-a', folderId: 'child' }),
      synthGame(13, { id: 'bypass-b', folderId: 'child' }),
    ];
    let bypassError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    } catch (error) {
      bypassError = message(error);
    }
    const journal = await journalOf(ctx.d.db, generation);
    const imported = await ctx.d.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'bypass-*'",
      [Number(generation)],
    );
    findings.noopAssert = {
      bypassError,
      journal,
      imported: imported?.n ?? null,
      bypassSucceeds: bypassError == null && (imported?.n ?? 0) === 2 && journal == null,
    };
  } finally {
    await close(ctx);
  }
}

console.log(JSON.stringify(findings, null, 2));
const reproduced =
  findings.productAdd?.productImportBlocked === true &&
  findings.productAdd?.journalLeftOpen === true &&
  findings.noopAssert?.bypassSucceeds === true;
if (!reproduced) {
  console.error('LOT1C_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('lot1c defect reproduced');
