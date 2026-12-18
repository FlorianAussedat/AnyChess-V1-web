/**
 * Lot 1B regressions for legacy seals, import admission, content identity,
 * completed replay, and invalid import preconditions.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../rehearsalEdits.ts';
import { publishedLibraryText } from '../liveLibraryProjection.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { control } from '../recoveryBlobs.ts';
import { durableImportIdentity, importDigest, type DurableImportGame } from '../importIdentity.ts';
import type { ImportedChessGame } from '../../types.ts';
import type { StoredGameAnnotation } from '../types.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { synthGame } from './fixtures.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { prepareWorkspaceRestore, workspaceBackup } from '../workspaceRecovery.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const repoRoot = join(mobileRoot, '../..');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function published(n = 8) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = {
    owner: 'guest' as const,
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
  };
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, port, bundle };
}

async function closePublished(ctx: Awaited<ReturnType<typeof published>>) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

async function seals(db: OpeningsSqlDatabase, generation: string) {
  const row = await db.getFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM game_library_meta
     WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
    ['mutation.' + generation + '.*'],
  );
  return row?.n ?? 0;
}

async function generationRevision(db: OpeningsSqlDatabase, generation: string) {
  return (
    await db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'mutation_revision.' + generation],
    )
  )?.value ?? null;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function storedRows(db: OpeningsSqlDatabase, generation: string, ids: string[]) {
  const rows = [];
  for (const id of ids) {
    const game = await db.getFirst<{
      folder: string | null;
      name: string | null;
      headers: string;
      initial_fen: string;
      moves: string;
      has_variations: number;
      source_file_name: string | null;
      imported_at: number;
      updated_at: number;
      revision: number;
      platform: string | null;
      external_id: string | null;
      unknown_fields_json: string | null;
      analysis_meta_json: string | null;
    }>(
      `SELECT folder_id AS folder, display_name AS name, headers_json AS headers, initial_fen,
              moves_json AS moves, has_variations, source_file_name, imported_at, updated_at,
              revision, platform, external_id, unknown_fields_json, analysis_meta_json
       FROM games WHERE workspace_id='guest' AND generation=? AND id=?`,
      [Number(generation), id],
    );
    const source = await db.getFirst<{ raw_pgn: string }>(
      `SELECT raw_pgn FROM game_sources WHERE workspace_id='guest' AND generation=? AND game_id=?`,
      [Number(generation), id],
    );
    const annotations = await db.getAll<{ kind: string; payload_json: string; updated_at: number }>(
      `SELECT kind, payload_json, updated_at FROM game_annotations
       WHERE workspace_id='guest' AND generation=? AND game_id=? ORDER BY kind`,
      [Number(generation), id],
    );
    rows.push({ id, game, source, annotations });
  }
  return rows;
}

function assertStoredGame(
  row: Awaited<ReturnType<typeof storedRows>>[number],
  game: DurableImportGame,
  folderId: string,
) {
  assert.ok(row.game);
  assert.equal(row.game.folder, folderId);
  assert.equal(row.game.name, game.displayName ?? null);
  assert.deepEqual(JSON.parse(row.game.headers), game.headers);
  assert.equal(row.game.initial_fen, game.initialFen);
  assert.deepEqual(
    (JSON.parse(row.game.moves) as ImportedChessGame['moves']).map((move) => ({
      ply: move.ply,
      san: move.san,
      fenAfter: move.fenAfter,
      comment: move.comment ?? null,
      clock: move.clock ?? null,
      nags: move.nags ?? null,
    })),
    game.moves.map((move) => ({
      ply: move.ply,
      san: move.san,
      fenAfter: move.fenAfter,
      comment: move.comment ?? null,
      clock: move.clock ?? null,
      nags: move.nags ?? null,
    })),
  );
  assert.equal(row.game.has_variations === 1, Boolean(game.hasVariations));
  assert.equal(row.game.source_file_name, game.source.fileName ?? null);
  assert.equal(row.game.imported_at, game.source.importedAt);
  assert.equal(row.source?.raw_pgn, game.source.rawPgn ?? '');
  assert.equal(row.game.revision, 1);
  assert.equal(row.game.platform, 'platform' in game ? (game.platform ?? null) : null);
  assert.equal(row.game.external_id, 'externalId' in game ? (game.externalId ?? null) : null);
  assert.deepEqual(
    row.game.unknown_fields_json ? JSON.parse(row.game.unknown_fields_json) : null,
    'unknownFields' in game ? (game.unknownFields ?? null) : null,
  );
  assert.deepEqual(
    row.game.analysis_meta_json ? JSON.parse(row.game.analysis_meta_json) : null,
    game.analysis ?? null,
  );
  const expected: StoredGameAnnotation[] = game.annotations ?? [];
  assert.equal(row.annotations.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(row.annotations[i]?.kind, expected[i]?.kind);
    assert.deepEqual(JSON.parse(row.annotations[i]!.payload_json), expected[i]?.payload);
    assert.equal(row.annotations[i]?.updated_at, expected[i]?.updatedAt);
  }
  const identity = durableImportIdentity(game, folderId);
  assert.equal(identity.headers && typeof identity.headers === 'object', true);
}

async function cutAfterFirstBatch(port: { db: OpeningsSqlDatabase }, generation: string) {
  const original = port.db.withTransaction.bind(port.db);
  let committedBatches = 0;
  port.db.withTransaction = async (fn) => {
    if (committedBatches >= 1) throw new Error('cut_import_after_first_batch');
    const before = await port.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
      ['guest', Number(generation)],
    );
    const result = await original(fn);
    const after = await port.db.getFirst<{ n: number }>(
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

function ensureLegacyRoot() {
  const oldRoot = '/tmp/lot1b-old';
  if (!existsSync(join(oldRoot, 'artifacts/mobile/lib/gameLibrary/sqlite/publishedArchive.ts'))) {
    const added = spawnSync(
      'git',
      ['worktree', 'add', oldRoot, 'c219d2971683f373ca16f7535417f8043eb84f5d'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    assert.equal(added.status, 0, added.stderr);
  }
  const modules = join(oldRoot, 'artifacts/mobile/node_modules');
  if (!existsSync(modules)) symlinkSync(join(mobileRoot, 'node_modules'), modules);
  return join(oldRoot, 'artifacts/mobile');
}

test('legacy seals from the Lot 0 revision stay readable and accept the next mutation', async () => {
  const oldMobile = ensureLegacyRoot();
  const legacyDir = mkdtempSync(join(tmpdir(), 'lot1b-legacy-test-'));
  const produced = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--import',
      './scripts/register-tsx-loader.mjs',
      join(mobileRoot, 'scripts/lot1b-produce-legacy.mjs'),
      oldMobile,
      legacyDir,
    ],
    { cwd: oldMobile, encoding: 'utf8' },
  );
  assert.equal(produced.status, 0, produced.stderr || produced.stdout);
  const legacy = JSON.parse(readFileSync(join(legacyDir, 'legacy.json'), 'utf8')) as {
    producer: string;
    seals: Array<{ key: string; value: string }>;
    mutationRevision: string;
    generationRevision: string | null;
  };
  assert.equal(legacy.producer, 'c219d2971683f373ca16f7535417f8043eb84f5d');
  assert.deepEqual(
    legacy.seals.map((row) => row.key),
    ['mutation.1.1', 'mutation.1.2', 'mutation.1.3'],
  );
  assert.equal(legacy.mutationRevision, '3');
  assert.equal(legacy.generationRevision, null);

  const work = mkdtempSync(join(tmpdir(), 'lot1b-legacy-open-'));
  const path = join(work, 'corpus.db');
  copyFileSync(join(legacyDir, 'corpus.db'), path);
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(0, { path, text: null });
  d.kv.locked = false;
  const kv = JSON.parse(readFileSync(join(legacyDir, 'kv.json'), 'utf8')) as Record<string, string>;
  for (const [key, value] of Object.entries(kv)) await d.kv.inject(key, value);
  const port = {
    owner: 'guest' as const,
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
  };
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  try {
    const before = await d.db.withTransaction((tx) => publishedLibraryText(tx, { owner: 'guest', kv: d.kv }));
    assert.equal(before.source, 'live');
    await applyRehearsalEdit(port, { kind: 'move', id: 'g4', folderId: 'root' }, async () => {});
    await d.reopen();
    const afterSeals = await d.db.getAll<{ key: string; value: string }>(
      "SELECT key, value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'mutation.1.*' ORDER BY key",
    );
    for (const seal of legacy.seals) {
      assert.equal(afterSeals.find((row) => row.key === seal.key)?.value, seal.value);
    }
    assert.equal(afterSeals.some((row) => row.key === 'mutation.1.4'), true);
    assert.equal(await generationRevision(d.db, '1'), '4');
    assert.equal(
      (await d.db.getFirst<{ value: string }>(
        "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='mutation_revision'",
      ))?.value,
      '4',
    );
    const folder = await d.db.getFirst<{ folder: string }>(
      "SELECT folder_id AS folder FROM games WHERE id='g4' AND generation=1",
    );
    assert.equal(folder?.folder, 'root');
    await applyRehearsalEdit(port, { kind: 'move', id: 'g3', folderId: 'root' }, async () => {});
    await d.reopen();
    assert.equal(await generationRevision(d.db, '1'), '5');
    assert.equal(
      (await d.db.getFirst<{ n: number }>(
        "SELECT COUNT(*) AS n FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'mutation.1.*'",
      ))?.n,
      5,
    );
    const live = await d.db.withTransaction((tx) => publishedLibraryText(tx, { owner: 'guest', kv: d.kv }));
    assert.equal(live.source, 'live');
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
});

test('interrupted import closes readers, mutations, backup and restore until the same digest resumes', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const safety = await workspaceBackup(ctx.port);
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(40 + i, { id: 'lot1b-' + i, folderId: 'child' }),
    );
    const restoreCut = await cutAfterFirstBatch(ctx.port, generation);
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {}),
      /cut_import_after_first_batch/,
    );
    restoreCut();
    await assert.rejects(() => ctx.bundle.library.getGame('lot1b-0'), /import_pending/);
    await assert.rejects(() => ctx.bundle.library.browse('child', null, ''), /import_pending/);
    await assert.rejects(() => ctx.bundle.library.renameGame('lot1b-0', 'Blocked'), /import_pending/);
    await ctx.d.reopen();
    const route = await ctx.d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    assert.equal(route.backend, 'sqlite_v1');
    assert.equal(route.generation, generation);
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);
    await assert.rejects(() => workspaceBackup(ctx.port), /import_pending/);
    await assert.rejects(
      () => prepareWorkspaceRestore(ctx.port, safety.fileText, safety),
      /import_pending/,
    );
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), undefined);
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {}),
      /import_pending/,
    );
    const title = await ctx.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE id='lot1b-0'",
    );
    assert.notEqual(title?.name, 'Blocked');
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await ctx.d.reopen();
    assert.equal(await seals(ctx.d.db, generation), 1);
    assert.equal(await generationRevision(ctx.d.db, generation), '1');
    const resumed = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    assert.equal((await resumed.getGame('lot1b-8'))?.id, 'lot1b-8');
    const folders = games.map((game) => game.folderId ?? null);
    const digest = await importDigest(games, folders);
    const done = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.done.' + generation + '.' + digest],
    );
    assert.equal(JSON.parse(done!.value).digest, digest);
    const stored = await storedRows(
      ctx.d.db,
      generation,
      games.map((game) => game.id),
    );
    for (let i = 0; i < games.length; i++) assertStoredGame(stored[i]!, games[i]!, 'child');
    const live = await ctx.d.db.withTransaction((tx) =>
      publishedLibraryText(tx, { owner: 'guest', kv: ctx.d.kv }),
    );
    assert.equal(live.source, 'live');
  } finally {
    await closePublished(ctx);
  }
});

test('resume refuses a header change and keeps the stored header', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(50 + i, { id: 'hdr-' + i, folderId: 'child' }),
    );
    const restoreCut = await cutAfterFirstBatch(ctx.port, generation);
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {}),
      /cut_import_after_first_batch/,
    );
    restoreCut();
    const changed = games.map((game, i) =>
      i === games.length - 1 ? { ...game, headers: { ...game.headers, white: 'Changed White' } } : game,
    );
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games: changed }, async () => {}),
      /import_conflict/,
    );
    await ctx.d.reopen();
    const missing = await ctx.d.db.getFirst<{ white: string }>(
      "SELECT white FROM games WHERE id='hdr-8'",
    );
    assert.equal(missing, null);
    const prefix = await storedRows(
      ctx.d.db,
      generation,
      games.slice(0, 8).map((game) => game.id),
    );
    for (let i = 0; i < 8; i++) assertStoredGame(prefix[i]!, games[i]!, 'child');
    const journal = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.journal.' + generation],
    );
    assert.equal(JSON.parse(journal!.value).cursor, 8);
    const folders = games.map((game) => game.folderId ?? null);
    const digest = await importDigest(games, folders);
    const changedDigest = await importDigest(changed, folders);
    assert.notEqual(changedDigest, digest);
    assert.equal(JSON.parse(journal!.value).digest, digest);
    assert.equal(await seals(ctx.d.db, generation), 0);
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await ctx.d.reopen();
    const stored = await storedRows(ctx.d.db, generation, [games[8]!.id]);
    assertStoredGame(stored[0]!, games[8]!, 'child');
    assert.equal(await seals(ctx.d.db, generation), 1);
    assert.equal(await generationRevision(ctx.d.db, generation), '1');
  } finally {
    await closePublished(ctx);
  }
});

test('completed import replay distinguishes identity, conflict, and a later rename', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = [
      synthGame(70, { id: 'replay-a', folderId: 'child' }),
      synthGame(71, { id: 'replay-b', folderId: 'child' }),
    ];
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    assert.equal(await seals(ctx.d.db, generation), 1);

    const conflicts = [
      games.map((game, i) => (i === 0 ? { ...game, displayName: 'Different title' } : game)),
      games.map((game, i) => (i === 0 ? { ...game, headers: { ...game.headers, white: 'Other' } } : game)),
      games.map((game, i) =>
        i === 0
          ? { ...game, moves: game.moves.map((move, index) => (index === 0 ? { ...move, san: 'd4' } : move)) }
          : game,
      ),
      games.map((game, i) =>
        i === 0 ? { ...game, source: { ...game.source, fileName: 'other.pgn' } } : game,
      ),
      games.map((game, i) => (i === 0 ? { ...game, folderId: 'root' } : game)),
    ];
    for (const replay of conflicts) {
      await assert.rejects(
        () => applyRehearsalEdit(ctx.port, { kind: 'add', games: replay }, async () => {}),
        /import_conflict/,
      );
    }
    const title = await ctx.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE id='replay-a'",
    );
    assert.equal(title?.name, 'Synth 70');
    assert.equal(await seals(ctx.d.db, generation), 1);

    const annotated = [
      synthGame(72, {
        id: 'replay-c',
        folderId: 'child',
        annotations: [{ kind: 'board', updatedAt: 1, payload: { comment: 'kept' } }],
      }),
      synthGame(73, { id: 'replay-d', folderId: 'child' }),
    ];
    await applyRehearsalEdit(ctx.port, { kind: 'add', games: annotated }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'add', games: annotated }, async () => {});
    const changedAnnotations = annotated.map((game, i) =>
      i === 0
        ? { ...game, annotations: [{ kind: 'board', updatedAt: 1, payload: { comment: 'changed' } }] }
        : game,
    );
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games: changedAnnotations }, async () => {}),
      /import_conflict/,
    );
    const kept = await ctx.d.db.getFirst<{ payload: string }>(
      "SELECT payload_json AS payload FROM game_annotations WHERE game_id='replay-c' AND kind='board'",
    );
    assert.equal(JSON.parse(kept!.payload).comment, 'kept');
    assert.equal(await seals(ctx.d.db, generation), 2);
    assert.equal(await generationRevision(ctx.d.db, generation), '2');
    const folders = games.map((game) => game.folderId ?? null);
    const digest = await importDigest(games, folders);
    const done = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.done.' + generation + '.' + digest],
    );
    assert.equal(JSON.parse(done!.value).digest, digest);
    await ctx.d.reopen();
    const imported = await storedRows(
      ctx.d.db,
      generation,
      [...games, ...annotated].map((game) => game.id),
    );
    for (let i = 0; i < games.length; i++) assertStoredGame(imported[i]!, games[i]!, 'child');
    for (let i = 0; i < annotated.length; i++) {
      assertStoredGame(imported[games.length + i]!, annotated[i]!, 'child');
    }

    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    await store.renameGame('replay-a', 'Later title');
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await ctx.d.reopen();
    const renamed = await ctx.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE id='replay-a'",
    );
    assert.equal(renamed?.name, 'Later title');
    assert.equal(await seals(ctx.d.db, generation), 2);
    const live = await ctx.d.db.withTransaction((tx) =>
      publishedLibraryText(tx, { owner: 'guest', kv: ctx.d.kv }),
    );
    assert.equal(JSON.parse(live.text).games.find((game: { id: string }) => game.id === 'replay-a')?.displayName, 'Later title');
  } finally {
    await closePublished(ctx);
  }
});

test('invalid import folder is refused before the journal, and a corrected import can proceed', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(80 + i, {
        id: 'bad-' + i,
        folderId: i === 8 ? 'missing-folder' : 'child',
      }),
    );
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {}),
      /folder_not_found/,
    );
    assert.equal(
      await ctx.d.db.getFirst(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        ['guest', 'import.journal.' + generation],
      ),
      null,
    );
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          "SELECT COUNT(*) AS n FROM games WHERE id GLOB 'bad-*'",
        )
      )?.n,
      0,
    );
    const corrected = games.map((game) => ({ ...game, folderId: 'child' }));
    await applyRehearsalEdit(ctx.port, { kind: 'add', games: corrected }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    await ctx.d.reopen();
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          "SELECT COUNT(*) AS n FROM games WHERE id GLOB 'bad-*'",
        )
      )?.n,
      9,
    );
    assert.equal(await seals(ctx.d.db, generation), 2);
    assert.equal(await generationRevision(ctx.d.db, generation), '2');
  } finally {
    await closePublished(ctx);
  }
});

test('disk error during seal write rolls back the move, and finalization error keeps the journal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const run = tx.run.bind(tx);
        tx.run = async (sql, params) => {
          if (sql.startsWith('INSERT INTO game_library_meta') && String(params?.[1] ?? '').startsWith('mutation.')) {
            throw new Error('SQLITE_FULL');
          }
          return run(sql, params);
        };
        return fn(tx);
      });
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {}),
      /SQLITE_FULL/,
    );
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    const folder = await ctx.d.db.getFirst<{ folder: string }>(
      "SELECT folder_id AS folder FROM games WHERE id='g1'",
    );
    assert.equal(folder?.folder, 'child');
    assert.equal(await seals(ctx.d.db, generation), 0);
    assert.equal(await generationRevision(ctx.d.db, generation), null);

    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(90 + i, { id: 'fin-' + i, folderId: 'child' }),
    );
    const liveOriginal = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      liveOriginal(async (tx) => {
        const run = tx.run.bind(tx);
        tx.run = async (sql, params) => {
          if (sql.startsWith('DELETE FROM game_library_meta') && String(params?.[1] ?? '').startsWith('import.journal.')) {
            throw new Error('SQLITE_FULL');
          }
          return run(sql, params);
        };
        return fn(tx);
      });
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {}),
      /SQLITE_FULL/,
    );
    ctx.port.db.withTransaction = liveOriginal;
    await ctx.d.reopen();
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          "SELECT COUNT(*) AS n FROM games WHERE id GLOB 'fin-*'",
        )
      )?.n,
      9,
    );
    assert.equal(await seals(ctx.d.db, generation), 0);
    const journal = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.journal.' + generation],
    );
    assert.equal(JSON.parse(journal!.value).cursor, 9);
    const digest = await importDigest(
      games,
      games.map((game) => game.folderId ?? null),
    );
    assert.equal(JSON.parse(journal!.value).digest, digest);
    const beforeFinal = await storedRows(
      ctx.d.db,
      generation,
      games.map((game) => game.id),
    );
    for (let i = 0; i < games.length; i++) assertStoredGame(beforeFinal[i]!, games[i]!, 'child');
    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await ctx.d.reopen();
    assert.equal(await seals(ctx.d.db, generation), 1);
    assert.equal(await generationRevision(ctx.d.db, generation), '1');
    const done = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.done.' + generation + '.' + digest],
    );
    assert.equal(JSON.parse(done!.value).digest, digest);
    assert.equal(
      await ctx.d.db.getFirst(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        ['guest', 'import.journal.' + generation],
      ),
      null,
    );
  } finally {
    await closePublished(ctx);
  }
});
