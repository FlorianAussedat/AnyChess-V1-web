/**
 * Lot 1 reproduction, before any product change.
 * Records the current mutation, seal, sequence and import gaps.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot1-reproduce-atomicity.mjs
 */
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab, library } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../lib/gameLibrary/sqlite/rehearsalEdits.ts';
import { publishedLibraryText } from '../lib/gameLibrary/sqlite/liveLibraryProjection.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { synthGame } from '../lib/gameLibrary/sqlite/__tests__/fixtures.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';

async function published(n = 8) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = Object.assign(d, { owner: 'guest' });
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, port, bundle };
}

async function seals(db, generation) {
  const row = await db.getFirst(
    `SELECT COUNT(*) AS n FROM game_library_meta
     WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
    ['mutation.' + generation + '.*'],
  );
  return row?.n ?? 0;
}

async function folderOf(db, generation, id) {
  const row = await db.getFirst(
    'SELECT folder_id AS folder FROM games WHERE workspace_id=? AND generation=? AND id=?',
    ['guest', Number(generation), id],
  );
  return row?.folder ?? null;
}

const findings = {};

{
  const { d, port, bundle } = await published();
  try {
    const generation = await control(d.db, 'guest', 'active_generation');
    const beforeFolder = await folderOf(d.db, generation, 'g1');
    const beforeSeals = await seals(d.db, generation);
    const original = d.db.withTransaction.bind(d.db);
    d.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const before = await seals(tx, generation);
        const result = await fn(tx);
        const after = await seals(tx, generation);
        if (after > before) throw new Error('cut_seal_before_commit');
        return result;
      });
    let cut = null;
    try {
      await applyRehearsalEdit(port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    } catch (error) {
      cut = error instanceof Error ? error.message : String(error);
    }
    d.db.withTransaction = original;
    await d.reopen();
    const liveFolder = await folderOf(d.db, generation, 'g1');
    const afterSeals = await seals(d.db, generation);
    let projectionSource = null;
    let projectedFolder = null;
    let projectionError = null;
    try {
      const projection = await d.db.withTransaction((tx) =>
        publishedLibraryText(tx, { owner: 'guest', kv: d.kv }),
      );
      projectionSource = projection.source;
      projectedFolder = JSON.parse(projection.text).games.find((game) => game.id === 'g1')?.folderId ?? null;
    } catch (error) {
      projectionError = error instanceof Error ? error.message : String(error);
    }
    findings.moveWithoutSeal = {
      cut,
      generation,
      beforeFolder,
      liveFolder,
      beforeSeals,
      afterSeals,
      projectionSource,
      projectedFolder,
      projectionError,
      liveMoveWithoutSeal: liveFolder !== beforeFolder && afterSeals === beforeSeals,
      projectionFailed: projectionError != null,
    };
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
}

{
  const { d, port, bundle } = await published();
  try {
    const generation = await control(d.db, 'guest', 'active_generation');
    await applyRehearsalEdit(port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    await applyRehearsalEdit(port, { kind: 'move', id: 'g2', folderId: 'root' }, async () => {});
    await d.db.run(
      `DELETE FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key=?`,
      ['mutation.' + generation + '.2'],
    );
    const marker = 'lot1-marker-3';
    await d.db.run(
      `INSERT INTO game_library_meta(workspace_id,generation,key,value) VALUES('guest',0,?,?)`,
      ['mutation.' + generation + '.3', marker],
    );
    await applyRehearsalEdit(port, { kind: 'move', id: 'g3', folderId: 'root' }, async () => {});
    const kept = await d.db.getFirst(
      `SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key=?`,
      ['mutation.' + generation + '.3'],
    );
    findings.sequenceOverwrite = {
      generation,
      markerBefore: marker,
      markerAfter: kept?.value ?? null,
      overwritten: kept?.value !== marker,
    };
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
}

{
  const { d, port, bundle } = await published();
  try {
    const generation = await control(d.db, 'guest', 'active_generation');
    const before = await d.db.getFirst(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
      ['guest', Number(generation)],
    );
    const original = port.db.withTransaction.bind(port.db);
    let committedGames = 0;
    port.db.withTransaction = async (fn) => {
      if (committedGames >= 1) throw new Error('cut_import_after_first_game');
      const before = await port.db.getFirst(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
        ['guest', Number(generation)],
      );
      const result = await original(fn);
      const after = await port.db.getFirst(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
        ['guest', Number(generation)],
      );
      if ((after?.n ?? 0) > (before?.n ?? 0)) committedGames += 1;
      return result;
    };
    let cut = null;
    try {
      await applyRehearsalEdit(
        port,
        {
          kind: 'add',
          games: [
            synthGame(40, { id: 'lot1-a', folderId: 'child' }),
            synthGame(41, { id: 'lot1-b', folderId: 'child' }),
          ],
        },
        async () => {},
      );
    } catch (error) {
      cut = error instanceof Error ? error.message : String(error);
    }
    port.db.withTransaction = original;
    findings.importCommittedGames = committedGames;
    await d.reopen();
    const after = await d.db.getFirst(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
      ['guest', Number(generation)],
    );
    const first = await d.db.getFirst(
      'SELECT id FROM games WHERE workspace_id=? AND generation=? AND id=?',
      ['guest', Number(generation), 'lot1-a'],
    );
    const second = await d.db.getFirst(
      'SELECT id FROM games WHERE workspace_id=? AND generation=? AND id=?',
      ['guest', Number(generation), 'lot1-b'],
    );
    findings.importPrefix = {
      cut,
      before: before?.n ?? null,
      after: after?.n ?? null,
      firstPresent: Boolean(first),
      secondPresent: Boolean(second),
      seals: await seals(d.db, generation),
      prefixWithoutSeal: Boolean(first) && !second && (await seals(d.db, generation)) === 0,
    };
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
}

{
  const text = JSON.stringify({
    ...library(4),
    folders: library(4).folders.map((folder) => ({
      ...folder,
      extension: { keep: folder.id },
    })),
  });
  const d = await lab(4, { text });
  try {
    __setProductRehearsalRuntimeForTests(true);
    await d.run();
    d.kv.locked = false;
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await d.kv.inject(key, value);
    }
    const port = Object.assign(d, { owner: 'guest' });
    const bundle = await createPublishedStorageBundle(port, 'rehearsal');
    try {
      const before = await d.db.withTransaction((tx) =>
        publishedLibraryText(tx, { owner: 'guest', kv: d.kv }),
      );
      const beforeDoc = JSON.parse(before.text);
      const writesBefore = d.kv.writes;
      await applyRehearsalEdit(port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
      const after = await d.db.withTransaction((tx) =>
        publishedLibraryText(tx, { owner: 'guest', kv: d.kv }),
      );
      const afterDoc = JSON.parse(after.text);
      findings.folderExtension = {
        beforeSource: before.source,
        beforeExtension: beforeDoc.folders.find((folder) => folder.id === 'child')?.extension ?? null,
        afterSource: after.source,
        afterExtension: afterDoc.folders.find((folder) => folder.id === 'child')?.extension ?? null,
        gameExtraBefore: beforeDoc.games.find((game) => game.id === 'g0')?.extra ?? null,
        gameExtraAfter: afterDoc.games.find((game) => game.id === 'g0')?.extra ?? null,
        kvWritesDuringMove: d.kv.writes - writesBefore,
        extensionLost:
          JSON.stringify(beforeDoc.folders.find((folder) => folder.id === 'child')?.extension) !==
          JSON.stringify(afterDoc.folders.find((folder) => folder.id === 'child')?.extension ?? null),
      };
    } finally {
      bundle.invalidate();
      setActiveGameLibraryStore(null);
      clearProductRehearsalSession();
    }
  } finally {
    if (d.db.usable) await d.db.close();
  }
}

console.log(JSON.stringify(findings, null, 2));
const reproduced =
  findings.moveWithoutSeal?.liveMoveWithoutSeal === true &&
  findings.moveWithoutSeal?.projectionFailed === true &&
  findings.sequenceOverwrite?.overwritten === true &&
  findings.importPrefix?.prefixWithoutSeal === true &&
  findings.folderExtension?.extensionLost === true;
if (!reproduced) {
  console.error('LOT1_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('lot1 defects reproduced');
