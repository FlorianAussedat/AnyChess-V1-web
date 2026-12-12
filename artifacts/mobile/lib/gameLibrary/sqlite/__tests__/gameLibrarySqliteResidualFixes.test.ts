/**
 * Lot 02B residual fixes — full backup projection, strict identity dedup,
 * durable repository retirement, and 02C source classification contract.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import {
  classifyDuplicate,
  fingerprintsForGame,
} from '../fingerprints.ts';
import {
  buildMigrationPublishDecision,
  classifyMigrationSource,
  migrationPublishGuards,
} from '../migrationContract.ts';
import { projectLibraryForBackupV2 } from '../projections.ts';
import { SqliteGameLibraryRepository } from '../SqliteGameLibraryRepository.ts';
import type { StoredGameRecord } from '../types.ts';
import { synthGame } from './fixtures.ts';

function roundTripKey(game: StoredGameRecord) {
  return JSON.stringify({
    id: game.id,
    displayName: game.displayName,
    folderId: game.folderId,
    headers: game.headers,
    initialFen: game.initialFen,
    moves: game.moves,
    hasVariations: game.hasVariations,
    source: {
      fileName: game.source.fileName,
      importedAt: game.source.importedAt,
      rawPgn: game.source.rawPgn,
    },
    analysis: game.analysis,
    platform: game.platform ?? null,
    externalId: game.externalId ?? null,
    unknownFields: game.unknownFields,
    annotations: (game.annotations ?? [])
      .slice()
      .sort((a, b) => a.kind.localeCompare(b.kind)),
  });
}

describe('lot 02B residual: full backup projection', () => {
  let db: NodeOpeningsSqlDatabase;
  let repo: SqliteGameLibraryRepository;

  beforeEach(async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    repo = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
  });

  afterEach(async () => {
    await db.close();
  });

  it('round-trips annotated PGN, variants, arrows, analysis, history and tombstones', async () => {
    const folder = await repo.createFolder('Archives');
    const nested = await repo.createFolder('Nested', folder.id);
    const game: StoredGameRecord = {
      ...synthGame(1, {
        comments: true,
        variations: true,
        folderId: nested.id,
        annotations: [
          {
            kind: 'arrows',
            payload: { arrows: [['e2', 'e4'], ['g1', 'f3']] },
            updatedAt: 100,
          },
          {
            kind: 'squares',
            payload: { squares: ['e4', 'd5'] },
            updatedAt: 101,
          },
          {
            kind: 'notes',
            payload: { text: 'séparé · 日本語' },
            updatedAt: 102,
          },
        ],
        unknown: {
          legacyBadge: 'keep',
          history: { importedFrom: 'lichess', season: 2024 },
        },
        platform: 'lichess',
        externalId: 'ext-1',
      }),
      analysis: {
        hasBeenAnalyzed: true,
        analyzedAt: 1_700_000_111_000,
        profileId: 'deep',
      },
      displayName: 'Projection complète',
    };
    game.moves = game.moves.map((m, i) =>
      i === 0
        ? { ...m, comment: 'main comment', nags: ['$1', '$3'], clock: '0:01:00' }
        : m,
    );
    await repo.createGame(game);
    const doomed = await repo.createGame(
      synthGame(2, { folderId: folder.id, id: 'doomed' }),
    );
    await repo.deleteGame(doomed.id);

    const before = await repo.getGame(game.id, { includePgn: true });
    assert.ok(before);
    const projected = await repo.projectSnapshotV2({ includePgn: true });
    assert.equal(projected.games.length, 1);
    const after = projected.games[0]!;
    assert.equal(roundTripKey(after), roundTripKey(before));
    assert.equal(after.annotations?.length, 3);
    assert.deepEqual(after.analysis, game.analysis);
    assert.deepEqual(after.unknownFields, game.unknownFields);
    assert.equal(after.source.rawPgn, game.source.rawPgn);
    assert.ok(projected.syncDeletedIds?.includes('doomed'));
    assert.equal(projected.folders.length, 3); // unfiled + Archives + Nested

    const backup = await projectLibraryForBackupV2(repo);
    assert.equal(backup.snapshot.games[0]?.annotations?.length, 3);
    assert.equal(
      roundTripKey(backup.snapshot.games[0]!),
      roundTripKey(before),
    );
  });

  it('refuses a valid projection when the PGN digest diverges', async () => {
    await repo.createGame(synthGame(3, { comments: true }));
    await db.run(
      `UPDATE game_sources SET raw_pgn_sha256 = ? WHERE game_id = 'game_3'`,
      ['f'.repeat(64)],
    );
    await assert.rejects(
      () => repo.projectSnapshotV2({ includePgn: true }),
      /projection_incomplete:.*source_digest_mismatch/,
    );
    await assert.rejects(() => projectLibraryForBackupV2(repo), /projection_incomplete/);
  });
});

describe('lot 02B residual: complete deduplication', () => {
  let db: NodeOpeningsSqlDatabase;
  let repo: SqliteGameLibraryRepository;

  beforeEach(async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    repo = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
  });

  afterEach(async () => {
    await db.close();
  });

  it('never claims identical when identity diverges despite matching content digests', async () => {
    const base = synthGame(10, {
      annotations: [{ kind: 'arrows', payload: { a: 1 }, updatedAt: 1 }],
    });
    const otherFolder = await repo.createFolder('Elsewhere');
    const twin: StoredGameRecord = {
      ...base,
      id: 'game_10_elsewhere',
      folderId: otherFolder.id,
      displayName: 'Other title',
    };
    const a = await fingerprintsForGame(base);
    const b = await fingerprintsForGame(twin);
    assert.equal(a.content, b.content);
    assert.equal(a.annotation, b.annotation);
    assert.equal(a.rawPgnSha256, b.rawPgnSha256);
    assert.notEqual(a.identity, b.identity);
    assert.equal(
      classifyDuplicate(
        { ...a, identity: a.identity, initialFen: base.initialFen, platform: base.platform, externalId: base.externalId },
        { ...b, identity: b.identity, initialFen: twin.initialFen, platform: twin.platform, externalId: twin.externalId },
      ),
      'reimport_locally_modified',
    );

    await repo.createGame(base);
    const result = await repo.batchImport([twin]);
    assert.equal(result.imported.length, 1);
    assert.equal(result.skippedIdentical, 0);
    assert.equal(result.preservedDivergent, 1);
    assert.ok(
      result.duplicates.some((d) => d.relation === 'reimport_locally_modified'),
    );
    assert.equal((await repo.count()).games, 2);
  });

  it('treats same PGN with different annotations / provenance / metadata as divergent', async () => {
    const base = synthGame(11, { platform: 'lichess', externalId: 'x1' });
    await repo.createGame(base);

    const annotated = {
      ...base,
      id: 'game_11_ann',
      annotations: [{ kind: 'notes', payload: { t: 'diff' }, updatedAt: 9 }],
    };
    const provenance = {
      ...base,
      id: 'game_11_prov',
      platform: 'lichess' as const,
      externalId: 'x1-other',
    };
    const metadata = {
      ...base,
      id: 'game_11_meta',
      unknownFields: { coach: 'alice' },
      displayName: 'Renamed',
    };

    for (const candidate of [annotated, provenance, metadata]) {
      const result = await repo.batchImport([candidate]);
      assert.equal(result.skippedIdentical, 0, candidate.id);
      assert.ok(result.imported.length + result.preservedDivergent >= 1, candidate.id);
    }
    assert.ok((await repo.count()).games >= 2);
  });

  it('same external id on two platforms is not identity proof', async () => {
    const a = synthGame(12, { platform: 'lichess', externalId: 'shared' });
    const b = {
      ...synthGame(12, {
        platform: 'chesscom',
        externalId: 'shared',
        id: 'game_12_chesscom',
      }),
      moves: a.moves,
      headers: { ...a.headers, site: 'Chess.com' },
      initialFen: a.initialFen,
      source: { ...a.source, rawPgn: `${a.source.rawPgn}\n; mirror` },
    };
    await repo.createGame(a);
    const hits = await repo.detectDuplicates(b);
    assert.ok(hits.some((h) => h.relation === 'same_game_multi_platform'));
    assert.ok(!hits.some((h) => h.relation === 'identical'));
    const imported = await repo.batchImport([b]);
    assert.equal(imported.skippedIdentical, 0);
    assert.equal(imported.imported.length, 1);
  });

  it('same id with modified content is divergent and not counted as conserved copy', async () => {
    await repo.createGame(synthGame(13));
    const modified = synthGame(13, { comments: true });
    modified.source = {
      ...modified.source,
      rawPgn: `${modified.source.rawPgn} {edited}`,
    };
    const result = await repo.batchImport([modified]);
    assert.equal(result.imported.length, 0);
    assert.equal(result.skippedIdentical, 0);
    assert.equal(result.preservedDivergent, 1);
    assert.equal(
      result.duplicates[0]?.relation,
      'reimport_locally_modified',
    );
  });
});

describe('lot 02B residual: durable repository isolation', () => {
  let db: NodeOpeningsSqlDatabase;

  afterEach(async () => {
    await db.close();
  });

  it('keeps instance A retired after A→B and through deferred ops / A→B→A', async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    const repoA = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'user_A', null);
    await repoA.ensureGeneration();
    await repoA.createGame(synthGame(1));

    await recordWorkspace(
      db,
      { version: 1, owner: 'user_A', pending: null },
      'user_B',
      null,
    );
    await assert.rejects(() => repoA.count(), /owner_mismatch/);
    assert.equal(repoA.isRetired(), true);

    // Second and third calls stay retired.
    await assert.rejects(() => repoA.getGame('game_1'), /repository_retired/);
    await assert.rejects(() => repoA.count(), /repository_retired/);

    // Deferred async write/read after the switch.
    const deferredWrite = repoA.createGame(synthGame(2));
    const deferredRead = repoA.projectSnapshotV2();
    await assert.rejects(() => deferredWrite, /repository_retired/);
    await assert.rejects(() => deferredRead, /repository_retired/);

    // Fresh instance for B.
    const repoB = await createSqliteGameLibraryRepository(db);
    await repoB.ensureGeneration();
    assert.equal((await repoB.count()).games, 0);

    // A→B→A: control returns to A; retired A still cannot publish B's empty view.
    await recordWorkspace(
      db,
      { version: 1, owner: 'user_B', pending: null },
      'user_A',
      null,
    );
    await assert.rejects(() => repoA.count(), /repository_retired/);
    await assert.rejects(() => repoB.count(), /owner_mismatch/);
    assert.equal(repoB.isRetired(), true);

    await repoA.reattachToBoundOwner();
    assert.equal((await repoA.count()).games, 1);
    assert.equal((await repoA.getGame('game_1'))?.id, 'game_1');

    // Generation change on a live instance stays coherent.
    await repoA.prepareGeneration(2);
    await assert.rejects(repoA.ensureActiveGeneration(2, {
      allowPublish: true,
      reason: 'test',
    }),/generation_publish_forbidden/);
    await db.run("UPDATE game_library_meta SET value='2' WHERE key='active_generation' AND workspace_id='user_A'");
    await assert.rejects(repoA.count(),/owner_mismatch/);
    await repoA.reattachToBoundOwner();
    assert.equal((await repoA.getScope()).generation, 2);
    assert.equal((await repoA.count()).games, 0);
  });

  it('refuses work while pending without rebinding to the destination', async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    const repo = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await recordWorkspace(
      db,
      { version: 1, owner: 'user_A', pending: null },
      'user_A',
      'user_B',
    );
    await assert.rejects(() => repo.count(), /owner_pending/);
    await assert.rejects(() => repo.createGame(synthGame(9)), /owner_pending/);
    assert.equal(repo.isRetired(), false);
  });
});

describe('lot 02B residual: 02C source contract', () => {
  it('distinguishes absent, empty, unreadable, corrupt and modified sources', async () => {
    assert.equal(
      (await classifyMigrationSource({ sourceDocumentText: null })).kind,
      'absent',
    );
    assert.equal(
      (
        await classifyMigrationSource({
          sourceDocumentText: null,
          readFailure: true,
        })
      ).kind,
      'unreadable',
    );
    assert.equal(
      (
        await classifyMigrationSource({
          sourceDocumentText: JSON.stringify({
            version: 2,
            folders: [],
            games: [],
          }),
        })
      ).kind,
      'empty_valid',
    );
    assert.equal(
      (await classifyMigrationSource({ sourceDocumentText: '{nope' })).kind,
      'corrupt',
    );
    const readable = JSON.stringify({
      version: 2,
      folders: [],
      games: [{ id: 'g1' }],
    });
    const frozen = (
      await classifyMigrationSource({ sourceDocumentText: readable })
    ).sourceRevision!;
    assert.equal(
      (
        await classifyMigrationSource({
          sourceDocumentText: readable + ' ',
          frozenSourceRevision: frozen,
        })
      ).kind,
      'modified_during_copy',
    );
    const decision = buildMigrationPublishDecision({
      operationId: 'op',
      ownerId: 'user_A',
      targetGeneration: 2,
      sourceDocumentSha256: 'a'.repeat(64),
      targetGenerationSha256: 'b'.repeat(64),
    });
    assert.equal(decision.authorization.reason, 'migration_02c');
    assert.equal(decision.expectedJournalState, 'validating');
    assert.ok(migrationPublishGuards().length >= 4);
  });
});
