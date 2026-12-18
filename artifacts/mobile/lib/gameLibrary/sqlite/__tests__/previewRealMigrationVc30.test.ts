/**
 * Real Preview migration of a vc30-shaped install: games, folders, annotations,
 * openings, stats, preferences. No fixture.02c. No Rehearsal runtime.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { DEVICE_PREFERENCES_KEY } from '../../../cloud/syncableKeys.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { persistPgnImportVerified } from '../../importPipeline.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { maybeMigratePreviewLibrary } from '../maybeMigratePreviewLibrary.ts';
import { migrateExistingLibrary } from '../migrateExistingLibrary.ts';
import {
  __setPreviewLibrarySqliteMigrateForTests,
  __setPreviewLibrarySqliteSyncForTests,
} from '../previewLibrarySqliteActivation.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { fixtureSealPresent } from '../publishedAdmission.ts';
import { isProductRehearsalRuntime } from '../isolatedRuntime.ts';
import {
  clearPreviewPublishedSession,
  getPreviewPublishedPort,
  previewScorePort,
} from '../previewPublishedSession.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { probeLibrarySyncReadiness } from '../publishedLibrarySync.ts';
import { OPENING_STATS_META_KEY, openingStatsBatchKey } from '../../../openingStats/types.ts';
import { applyCorpusKvWrite } from '../../../openingsSqlite/openingsCorpus.ts';
import { repertoireBodyKey } from '../../../repertoire/storage/repertoireBodyShards.ts';
import { lab } from './lab02c.ts';
import { enterPreviewTestRuntime, restorePreviewTestRuntime } from './previewTestEnv.ts';
import { getActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { collectLibraryPgns } from '../../../pgnComments/schedule.ts';
import { reloadStoresAfterPersonalRestore } from '../../../personalBackup/reloadAfterRestore.ts';

afterEach(() => {
  __setPreviewLibrarySqliteMigrateForTests(null);
  __setPreviewLibrarySqliteSyncForTests(null);
  clearPreviewPublishedSession();
  setActiveGameLibraryStore(null);
  restorePreviewTestRuntime();
});

const PGN = (n: number) => `[Event "Vc30-${n}"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[Date "2025.11.0${(n % 9) + 1}"]
[ECO "C50"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 {Italian} 1-0
`;

const OPENING_PGN = `[Event "Najdorf"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *
`;

function memoryScore() {
  return {
    snapshot: async () => [],
    stage: async () => undefined,
    commit: async () => undefined,
  };
}

async function seedVc30Install(d: Awaited<ReturnType<typeof lab>>) {
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  await d.kv.inject(
    StorageKeys.userPreferences.key,
    JSON.stringify({
      version: 1,
      language: 'fr',
      chessNotation: 'short',
      voiceEnabled: true,
      coordinatesEnabled: true,
      voiceSpeed: 5,
      updatedAt: '2026-12-12T07:16:20.000Z',
    }),
  );
  await d.kv.inject(DEVICE_PREFERENCES_KEY, JSON.stringify({ syncOnWifiOnly: true }));
  const openings = JSON.stringify({
    version: 2,
    folders: [
      {
        id: 'white-openings',
        name: 'Blancs',
        parentId: null,
        side: 'white',
        enabled: true,
        sortIndex: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    files: [
      {
        id: 'najdorf',
        folderId: 'white-openings',
        filename: 'najdorf.pgn',
        displayName: 'Najdorf',
        importedAt: '2026-12-01T00:00:00.000Z',
        pgnText: OPENING_PGN,
        summary: {
          gameCount: 1,
          positionCount: 10,
          branchCount: 0,
          parseSucceeded: true,
          errors: [],
          warnings: [],
        },
      },
    ],
  });
  const stats = JSON.stringify({
    schemaVersion: 1,
    batchMonths: ['2026-12'],
    tombstones: [],
    updatedAt: '2026-12-12T07:16:20.000Z',
  });
  const statsBatch = JSON.stringify({
    schemaVersion: 1,
    month: '2026-12',
    events: [],
    sessions: [],
    updatedAt: '2026-12-12T07:16:20.000Z',
  });
  await applyCorpusKvWrite(d.db, StorageKeys.repertoires.key, openings);
  await applyCorpusKvWrite(d.db, OPENING_STATS_META_KEY, stats);
  await applyCorpusKvWrite(d.db, openingStatsBatchKey('2026-12'), statsBatch);

  const store = new GameLibraryStore(d.kv);
  const folder = await store.createFolder('Tournois vc30');
  for (let i = 0; i < 3; i++) {
    await store.importPgnText(PGN(i), `vc30-${i}.pgn`, { folderId: folder.id });
  }
  const snap = await store.getSnapshot();
  const annotated = {
    ...snap,
    games: snap.games.map((game, index) =>
      index === 0
        ? {
            ...game,
            annotations: [
              {
                kind: 'board' as const,
                updatedAt: 1,
                payload: { arrows: ['Gc4f7'], squares: ['Rf7'], comment: 'clouage vc30' },
              },
            ],
          }
        : game,
    ),
  };
  await d.kv.inject(StorageKeys.gameLibrary.key, JSON.stringify(annotated));
  d.kv.locked = true;
  return {
    folderId: folder.id,
    gameIds: annotated.games.map((g) => g.id),
    source: await d.kv.getItem(StorageKeys.gameLibrary.key),
    prefs: await d.kv.getItem(StorageKeys.userPreferences.key),
    openings,
    stats,
    statsBatch,
  };
}

async function assertOpeningsAndStats(
  corpus: OpeningsCorpusKeyValueStorage,
  seeded: { stats: string; statsBatch: string; prefs: string | null },
) {
  const index = JSON.parse((await corpus.getItem(StorageKeys.repertoires.key)) ?? '{}') as {
    folders?: Array<{ name?: string }>;
    files?: Array<{ id?: string; displayName?: string }>;
  };
  assert.equal(index.folders?.[0]?.name, 'Blancs');
  assert.equal(index.files?.[0]?.id, 'najdorf');
  assert.match((await corpus.getItem(repertoireBodyKey('najdorf'))) ?? '', /e4 c5/);
  assert.equal(await corpus.getItem(OPENING_STATS_META_KEY), seeded.stats);
  assert.equal(await corpus.getItem(openingStatsBatchKey('2026-12')), seeded.statsBatch);
  assert.equal(await corpus.getItem(StorageKeys.userPreferences.key), seeded.prefs);
}

function previewPort(d: Awaited<ReturnType<typeof lab>>) {
  return {
    owner: d.owner,
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
    score: memoryScore(),
  };
}

test('vc30 Preview install: migrate without fixture or Rehearsal, keep representative data', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(true);
  assert.equal(isProductRehearsalRuntime(), false);

  const d = await lab(0, { text: null, fixture: false });
  try {
    const seeded = await seedVc30Install(d);
    assert.equal(await d.db.withTransaction((tx) => fixtureSealPresent(tx)), false);

    const migrated = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.equal(migrated.status, 'migrated');
    assert.equal(await d.db.withTransaction((tx) => fixtureSealPresent(tx)), false);
    assert.equal(isProductRehearsalRuntime(), false);

    const port = previewPort(d);
    const bundle = await createPublishedStorageBundle(port, 'preview');
    const store = bundle.library;
    assert.equal((await store.libraryCounts()).games, 3);
    const folder = await store.getFolder(seeded.folderId);
    assert.equal(folder?.name, 'Tournois vc30');
    const annotated = await store.getGame(seeded.gameIds[0]!);
    assert.equal(
      ((annotated as { annotations?: Array<{ payload?: { comment?: string } }> } | null)?.annotations?.[0]
        ?.payload?.comment ?? ''),
      'clouage vc30',
    );
    assert.ok((annotated?.moves.length ?? 0) >= 6);

    assert.equal(await d.kv.getItem(StorageKeys.gameLibrary.key), seeded.source);
    assert.equal(await d.kv.getItem(StorageKeys.userPreferences.key), seeded.prefs);

    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    await assertOpeningsAndStats(corpus, seeded);
    await assert.rejects(() => corpus.getItem(StorageKeys.gameLibrary.key), /consumer_suspended/);

    const added = await persistPgnImportVerified({
      store,
      pgnText: PGN(9),
      fileName: 'post-vc30.pgn',
      source: 'pgn-file',
      receivedCount: 1,
    });
    assert.equal(added.verifiedIds.length, 1);
    assert.equal((await store.libraryCounts()).games, 4);

    const sync = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(sync.ready, false);

    assert.equal((await getActiveGameLibraryStore().libraryCounts()).games, 4);
    const pgns = await collectLibraryPgns();
    assert.ok(pgns.some((row) => row.source === 'gameLibrary' && /Italian/.test(row.pgnText)));
    await reloadStoresAfterPersonalRestore(d.kv);
    assert.equal((await getActiveGameLibraryStore().libraryCounts()).games, 4);

    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    clearPreviewPublishedSession();
    if (d.db.usable) await d.db.close();
  }
});

test('vc30 Preview: interrupt before publish stays on KV; resume publishes; backup and restore recover', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(true);
  const d = await lab(0, { text: null, fixture: false });
  try {
    const seeded = await seedVc30Install(d);

    let cut = false;
    await assert.rejects(
      () =>
        migrateExistingLibrary({
          owner: d.owner,
          kv: d.kv,
          db: d.db,
          reopen: () => d.reopen(),
          labKind: 'android_preview_isolated',
          point: async (stage) => {
            if (!cut && stage === 'before_publish') {
              cut = true;
              throw Error('interrupted');
            }
          },
        }),
      /interrupted/,
    );
    assert.equal(cut, true);
    let route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'async_v1');
    assert.equal(await d.kv.getItem(StorageKeys.gameLibrary.key), seeded.source);
    const kvStore = new GameLibraryStore(d.kv);
    d.kv.locked = false;
    assert.equal((await kvStore.getSnapshot()).games.length, 3);
    d.kv.locked = true;

    const resumed = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.equal(resumed.status, 'migrated');
    route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'sqlite_v1');
    assert.ok(getPreviewPublishedPort());

    const port = previewPort(d);
    const bundle = await createPublishedStorageBundle(port, 'preview');
    const target = await workspaceBackup(port);
    assert.match(target.fileText, /^ANYCHESS1\n/);
    const backupLib = JSON.parse(target.envelope.docs[StorageKeys.gameLibrary.key]!);
    assert.equal(backupLib.games.length, 3);
    const backupOpenings = JSON.parse(target.envelope.docs[StorageKeys.repertoires.key] ?? '{}') as {
      files?: Array<{ id?: string }>;
    };
    assert.equal(backupOpenings.files?.[0]?.id, 'najdorf');
    assert.match(target.envelope.docs[repertoireBodyKey('najdorf')] ?? '', /e4 c5/);
    assert.equal(target.envelope.docs[StorageKeys.userPreferences.key], seeded.prefs);
    assert.equal(target.envelope.docs[OPENING_STATS_META_KEY], seeded.stats);

    await bundle.library.renameGame(seeded.gameIds[0]!, 'Après sauvegarde');
    const safety = await workspaceBackup(port);
    await prepareWorkspaceRestore(port, target.fileText, safety);
    const restored = await resumeWorkspaceRestore(port);
    assert.equal(restored.verified, true);

    const rebound = await createPublishedStorageBundle(previewPort(d), 'preview');
    const live = await rebound.library.getGame(seeded.gameIds[0]!);
    assert.notEqual(live?.displayName, 'Après sauvegarde');
    assert.equal((await rebound.library.libraryCounts()).games, 3);
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    await assertOpeningsAndStats(corpus, seeded);

    rebound.invalidate();
    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    clearPreviewPublishedSession();
    if (d.db.usable) await d.db.close();
  }
});

test('rollback A/B: flags OFF never publish; interrupted migrate keeps async_v1', async () => {
  enterPreviewTestRuntime();
  const d = await lab(0, { text: null, fixture: false });
  try {
    await seedVc30Install(d);
    const skipped = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.deepEqual(skipped, { status: 'skipped', reason: 'flag_off' });
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'async_v1');
    assert.equal(await probeLibrarySyncReadiness(d.db, d.owner).then((s) => s.ready), true);
    d.kv.locked = false;
    assert.equal((await new GameLibraryStore(d.kv).getSnapshot()).games.length, 3);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Rehearsal still requires fixture.02c; Preview flags do not unlock Node default labKind', async () => {
  const d = await lab(0, { text: null, fixture: false });
  try {
    d.kv.locked = false;
    await new GameLibraryStore(d.kv).importPgnText(PGN(1), 'node.pgn');
    d.kv.locked = true;
    await assert.rejects(
      () =>
        migrateExistingLibrary({
          owner: d.owner,
          kv: d.kv,
          db: d.db,
          reopen: () => d.reopen(),
        }),
      /synthetic_only/,
    );
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('previewScorePort is available for published Preview backups', () => {
  const port = previewScorePort();
  assert.equal(typeof port.snapshot, 'function');
});
