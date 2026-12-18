/**
 * Lot 1B reproduction on HEAD 6b41a237, before product correction.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot1b-reproduce.mjs
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../lib/gameLibrary/sqlite/rehearsalEdits.ts';
import { publishedLibraryText } from '../lib/gameLibrary/sqlite/liveLibraryProjection.ts';
import { libraryRoute } from '../lib/gameLibrary/sqlite/migrationCoordinator.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { synthGame } from '../lib/gameLibrary/sqlite/__tests__/fixtures.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { GameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
import { workspaceBackup } from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';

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

async function seals(db, generation) {
  const row = await db.getFirst(
    `SELECT COUNT(*) AS n FROM game_library_meta
     WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
    ['mutation.' + generation + '.*'],
  );
  return row?.n ?? 0;
}

async function cutAfterFirstBatch(port, generation) {
  const original = port.db.withTransaction.bind(port.db);
  let committedBatches = 0;
  port.db.withTransaction = async (fn) => {
    if (committedBatches >= 1) throw new Error('cut_import_after_first_batch');
    const before = await port.db.getFirst(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
      ['guest', Number(generation)],
    );
    const result = await original(fn);
    const after = await port.db.getFirst(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
      ['guest', Number(generation)],
    );
    if ((after?.n ?? 0) > (before?.n ?? 0)) committedBatches += 1;
    return result;
  };
  return () => {
    port.db.withTransaction = original;
  };
}

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(mobileRoot, '../..');
const oldRoot = '/tmp/lot1b-old';
if (!existsSync(join(oldRoot, 'artifacts/mobile/lib/gameLibrary/sqlite/publishedArchive.ts'))) {
  const added = spawnSync('git', ['worktree', 'add', oldRoot, 'c219d2971683f373ca16f7535417f8043eb84f5d'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (added.status !== 0 && !existsSync(join(oldRoot, 'artifacts/mobile'))) {
    throw new Error(added.stderr || 'legacy_worktree_failed');
  }
}
const oldModules = join(oldRoot, 'artifacts/mobile/node_modules');
if (!existsSync(oldModules)) symlinkSync(join(mobileRoot, 'node_modules'), oldModules);

const findings = {};

{
  const legacyDir = mkdtempSync(join(tmpdir(), 'lot1b-legacy-'));
  const produced = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--import',
      './scripts/register-tsx-loader.mjs',
      join(mobileRoot, 'scripts/lot1b-produce-legacy.mjs'),
      join(oldRoot, 'artifacts/mobile'),
      legacyDir,
    ],
    { cwd: join(oldRoot, 'artifacts/mobile'), encoding: 'utf8' },
  );
  if (produced.status !== 0) {
    console.error(produced.stdout);
    console.error(produced.stderr);
    throw new Error('legacy_producer_failed');
  }
  const legacy = JSON.parse(readFileSync(join(legacyDir, 'legacy.json'), 'utf8'));
  const work = mkdtempSync(join(tmpdir(), 'lot1b-legacy-open-'));
  const path = join(work, 'corpus.db');
  copyFileSync(join(legacyDir, 'corpus.db'), path);
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(0, { path, text: null });
  d.kv.locked = false;
  const kv = JSON.parse(readFileSync(join(legacyDir, 'kv.json'), 'utf8'));
  for (const [key, value] of Object.entries(kv)) await d.kv.inject(key, value);
  const port = {
    owner: 'guest',
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
  };
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  try {
    const generation = String(await control(d.db, 'guest', 'active_generation'));
    let projectionError = null;
    let projectionSource = null;
    try {
      const projection = await d.db.withTransaction((tx) =>
        publishedLibraryText(tx, { owner: 'guest', kv: d.kv }),
      );
      projectionSource = projection.source;
    } catch (error) {
      projectionError = message(error);
    }
    const sealsBefore = await d.db.getAll(
      "SELECT key, value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'mutation.*' ORDER BY key",
    );
    let moveError = null;
    try {
      await applyRehearsalEdit(port, { kind: 'move', id: 'g4', folderId: 'root' }, async () => {});
    } catch (error) {
      moveError = message(error);
    }
    const sealsAfter = await d.db.getAll(
      "SELECT key, value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'mutation.*' ORDER BY key",
    );
    findings.legacySeals = {
      producer: legacy.producer,
      generation,
      sealKeys: legacy.seals.map((row) => row.key),
      mutationRevision: legacy.mutationRevision,
      generationRevision: legacy.generationRevision,
      projectionSource,
      projectionError,
      moveError,
      sealsPreserved: JSON.stringify(sealsBefore) === JSON.stringify(sealsAfter),
      refusedNextMove: moveError === 'mutation_sequence_gap',
      readableWithoutGenerationRevision:
        projectionError == null && legacy.generationRevision == null && legacy.mutationRevision === '3',
    };
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
}

{
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(40 + i, { id: 'lot1b-' + i, folderId: 'child' }),
    );
    const restore = await cutAfterFirstBatch(ctx.port, generation);
    let cut = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    } catch (error) {
      cut = message(error);
    }
    restore();
    await ctx.d.reopen();
    const visible = await ctx.d.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'lot1b-*'",
      [Number(generation)],
    );
    let projectionError = null;
    try {
      await ctx.d.db.withTransaction((tx) => publishedLibraryText(tx, { owner: 'guest', kv: ctx.d.kv }));
    } catch (error) {
      projectionError = message(error);
    }
    let routeError = null;
    let routeBackend = null;
    try {
      const route = await ctx.d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
      routeBackend = route.backend;
    } catch (error) {
      routeError = message(error);
    }
    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    let renameError = null;
    let renamed = null;
    try {
      const result = await store.renameGame('lot1b-0', 'Visible during import');
      renamed = result?.displayName ?? null;
    } catch (error) {
      renameError = message(error);
    }
    let readError = null;
    let readTitle = null;
    try {
      readTitle = (await store.getGame('lot1b-0'))?.displayName ?? null;
    } catch (error) {
      readError = message(error);
    }
    let backupError = null;
    try {
      await workspaceBackup(ctx.port);
    } catch (error) {
      backupError = message(error);
    }
    let moveError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    } catch (error) {
      moveError = message(error);
    }
    findings.importAdmission = {
      cut,
      visibleImported: visible?.n ?? null,
      projectionError,
      routeError,
      routeBackend,
      renameError,
      renamed,
      readError,
      readTitle,
      backupError,
      moveError,
      prefixVisible: (visible?.n ?? 0) === 8,
      projectionRefused: projectionError === 'import_pending',
      routeOpen: routeError == null && routeBackend === 'sqlite_v1',
      renameSucceeded: renameError == null && renamed === 'Visible during import',
    };
  } finally {
    await close(ctx);
  }
}

{
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(50 + i, { id: 'hdr-' + i, folderId: 'child' }),
    );
    const restore = await cutAfterFirstBatch(ctx.port, generation);
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    } catch {
      /* interrupted */
    }
    restore();
    const changed = games.map((game, i) =>
      i === games.length - 1
        ? { ...game, headers: { ...game.headers, white: 'Changed White' } }
        : game,
    );
    let resumeError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games: changed }, async () => {});
    } catch (error) {
      resumeError = message(error);
    }
    const stored = await ctx.d.db.getFirst(
      "SELECT white FROM games WHERE workspace_id='guest' AND generation=? AND id='hdr-8'",
      [Number(generation)],
    );
    findings.headerResume = {
      resumeError,
      storedWhite: stored?.white ?? null,
      headerChangeAccepted: resumeError == null && stored?.white === 'Changed White',
    };
  } finally {
    await close(ctx);
  }
}

{
  const ctx = await published();
  try {
    const games = [
      synthGame(70, { id: 'replay-a', folderId: 'child' }),
      synthGame(71, { id: 'replay-b', folderId: 'child' }),
    ];
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    const sealsBefore = await seals(ctx.d.db, String(await control(ctx.d.db, 'guest', 'active_generation')));
    const replay = games.map((game, i) =>
      i === 0 ? { ...game, displayName: 'Different title' } : game,
    );
    let replayError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games: replay }, async () => {});
    } catch (error) {
      replayError = message(error);
    }
    const title = (await ctx.d.db.getFirst(
      "SELECT display_name AS name FROM games WHERE id='replay-a'",
    ))?.name;
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    findings.replayTitle = {
      replayError,
      title,
      sealsBefore,
      sealsAfter: await seals(ctx.d.db, generation),
      silentReplay: replayError == null && title !== 'Different title',
    };
  } finally {
    await close(ctx);
  }
}

{
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(80 + i, {
        id: 'bad-' + i,
        folderId: i === 8 ? 'missing-folder' : 'child',
      }),
    );
    let firstError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    } catch (error) {
      firstError = message(error);
    }
    const journal = await ctx.d.db.getFirst(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.journal.' + generation],
    );
    const parsed = journal?.value ? JSON.parse(journal.value) : null;
    const corrected = games.map((game) => ({ ...game, folderId: 'child' }));
    let correctedError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'add', games: corrected }, async () => {});
    } catch (error) {
      correctedError = message(error);
    }
    let moveError = null;
    try {
      await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    } catch (error) {
      moveError = message(error);
    }
    const kept = await ctx.d.db.getFirst(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=? AND id GLOB 'bad-*'",
      [Number(generation)],
    );
    findings.invalidImport = {
      firstError,
      cursor: parsed?.cursor ?? null,
      total: parsed?.total ?? null,
      correctedError,
      moveError,
      keptPrefix: kept?.n ?? null,
      journalStuck: parsed?.cursor === 8,
      correctedConflict: correctedError === 'import_conflict',
      mutationsBlocked: moveError === 'import_pending',
    };
  } finally {
    await close(ctx);
  }
}

console.log(JSON.stringify(findings, null, 2));
const reproduced =
  findings.legacySeals?.readableWithoutGenerationRevision === true &&
  findings.legacySeals?.refusedNextMove === true &&
  findings.legacySeals?.sealsPreserved === true &&
  findings.importAdmission?.prefixVisible === true &&
  findings.importAdmission?.projectionRefused === true &&
  findings.importAdmission?.routeOpen === true &&
  findings.importAdmission?.renameSucceeded === true &&
  findings.headerResume?.headerChangeAccepted === true &&
  findings.replayTitle?.silentReplay === true &&
  findings.invalidImport?.journalStuck === true &&
  findings.invalidImport?.correctedConflict === true &&
  findings.invalidImport?.mutationsBlocked === true;
if (!reproduced) {
  console.error('LOT1B_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('lot1b defects reproduced');
