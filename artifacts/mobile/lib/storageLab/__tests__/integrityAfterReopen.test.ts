import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { lengthOf } from '../../gameLibrary/sqlite/migrationRows.ts';
import { historicalLibrary, parseHistorical } from '../../gameLibrary/sqlite/historicalLibrary.ts';
import { syntheticLibrary } from '../syntheticLibrary.ts';
import { evaluateIntegrityAfterReopen } from '../integrityAfterReopen.ts';
import { createNodeStorageLabHarness } from '../harnessNode.ts';
import { sha256Hex } from '../../personalBackup/integrity.ts';

describe('integrity_after_reopen assertions (lengthOf ≠ games)', () => {
  let prev: string | undefined;
  before(() => {
    prev = process.env.EXPO_PUBLIC_APP_CLIENT;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
  });
  after(() => {
    if (prev === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prev;
  });

  it('documents that lengthOf(lib) is not the game count (vc5 false negative)', () => {
    for (const n of [0, 100, 1000]) {
      const lib = historicalLibrary(parseHistorical(JSON.stringify(syntheticLibrary(n))));
      assert.equal(lib.games.length, n);
      assert.equal(lib.folders.length, 2);
      assert.ok(lib.deleted.length >= 2);
      const records = lengthOf(lib);
      assert.equal(records, 1 + lib.folders.length + lib.games.length + lib.deleted.length);
      assert.notEqual(records, n, `n=${n}: lengthOf must not equal game count`);
    }
  });

  it('passes reopen integrity for 0 / 100 / 1000 without comparing lengthOf to n', async () => {
    for (const n of [0, 100, 1000]) {
      const sourceText = JSON.stringify(syntheticLibrary(n));
      const independentSourceDigest = await sha256Hex(sourceText);
      const h = await createNodeStorageLabHarness(n, { text: sourceText });
      try {
        await h.run();
        const pub = await h.db.getFirst<{
          digests_json: string;
          counters_json: string;
          target_generation: number;
        }>(
          "SELECT digests_json, counters_json, target_generation FROM migration_operations WHERE state='published' LIMIT 1",
        );
        assert.ok(pub);
        const digests = JSON.parse(pub.digests_json) as {
          sourceDocumentSha256: string;
          targetGenerationSha256: string;
          lastBatchSha256: string;
        };
        await h.db.close();
        await h.open();
        const evaluated = await evaluateIntegrityAfterReopen({
          db: h.db,
          owner: h.owner,
          expectedGames: n,
          sourceDocumentText: sourceText,
          independentSourceDigest,
          published: {
            source: digests.sourceDocumentSha256,
            target: digests.targetGenerationSha256,
            lastBatch: digests.lastBatchSha256,
            counters: JSON.parse(pub.counters_json),
            generation: pub.target_generation,
          },
          priorTargetDigest: digests.targetGenerationSha256,
        });
        assert.equal(evaluated.passed, true, `n=${n} ${evaluated.detail}`);
        assert.equal(evaluated.lib.games, n);
        assert.ok(evaluated.lib.migratedRecords > n || n === 0);
        assert.ok(evaluated.lib.migratedRecords >= 1 + 2 + n);
      } finally {
        await h.close();
      }
    }
  });

  it('stays red when a game row is tampered after publish', async () => {
    const n = 20;
    const sourceText = JSON.stringify(syntheticLibrary(n));
    const independentSourceDigest = await sha256Hex(sourceText);
    const h = await createNodeStorageLabHarness(n, { text: sourceText });
    try {
      await h.run();
      const pub = await h.db.getFirst<{
        digests_json: string;
        counters_json: string;
        target_generation: number;
      }>(
        "SELECT digests_json, counters_json, target_generation FROM migration_operations WHERE state='published' LIMIT 1",
      );
      assert.ok(pub);
      const digests = JSON.parse(pub.digests_json) as {
        sourceDocumentSha256: string;
        targetGenerationSha256: string;
        lastBatchSha256: string;
      };
      // Tamper one stored game projection (no LIMIT on UPDATE — node:sqlite).
      const one = await h.db.getFirst<{ id: string }>(
        'SELECT id FROM games WHERE workspace_id=? AND generation=? ORDER BY id LIMIT 1',
        [h.owner, pub.target_generation],
      );
      assert.ok(one?.id);
      await h.db.run('UPDATE games SET display_name = ? WHERE workspace_id=? AND generation=? AND id=?', [
        'tampered',
        h.owner,
        pub.target_generation,
        one.id,
      ]);
      const evaluated = await evaluateIntegrityAfterReopen({
        db: h.db,
        owner: h.owner,
        expectedGames: n,
        sourceDocumentText: sourceText,
        independentSourceDigest,
        published: {
          source: digests.sourceDocumentSha256,
          target: digests.targetGenerationSha256,
          lastBatch: digests.lastBatchSha256,
          counters: JSON.parse(pub.counters_json),
          generation: pub.target_generation,
        },
        priorTargetDigest: digests.targetGenerationSha256,
      });
      assert.equal(evaluated.passed, false);
      assert.ok(
        evaluated.failingIds.includes('target_digest_recomputed') ||
          evaluated.failingIds.includes('verify_rows_projections_counters'),
        evaluated.detail,
      );
    } finally {
      await h.close();
    }
  });

  it('stays red when annotation count is wrong', async () => {
    const n = 5;
    const sourceText = JSON.stringify(syntheticLibrary(n));
    const independentSourceDigest = await sha256Hex(sourceText);
    const h = await createNodeStorageLabHarness(n, { text: sourceText });
    try {
      await h.run();
      const pub = await h.db.getFirst<{
        digests_json: string;
        counters_json: string;
        target_generation: number;
      }>(
        "SELECT digests_json, counters_json, target_generation FROM migration_operations WHERE state='published' LIMIT 1",
      );
      assert.ok(pub);
      const digests = JSON.parse(pub.digests_json) as {
        sourceDocumentSha256: string;
        targetGenerationSha256: string;
        lastBatchSha256: string;
      };
      const counters = JSON.parse(pub.counters_json);
      counters.annotationsCopied = (counters.annotationsCopied ?? 0) + 99;
      const evaluated = await evaluateIntegrityAfterReopen({
        db: h.db,
        owner: h.owner,
        expectedGames: n,
        sourceDocumentText: sourceText,
        independentSourceDigest,
        published: {
          source: digests.sourceDocumentSha256,
          target: digests.targetGenerationSha256,
          lastBatch: digests.lastBatchSha256,
          counters,
          generation: pub.target_generation,
        },
        priorTargetDigest: digests.targetGenerationSha256,
      });
      assert.equal(evaluated.passed, false);
      assert.ok(
        evaluated.failingIds.includes('annotations_count') ||
          evaluated.failingIds.includes('verify_rows_projections_counters') ||
          evaluated.failingIds.includes('target_digest_recomputed'),
        evaluated.detail,
      );
    } finally {
      await h.close();
    }
  });
});
