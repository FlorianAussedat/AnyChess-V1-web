import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyForcedCloseResume } from '../resumeClassification.ts';
import { buildConsolidatedReport, consolidatedToText } from '../report.ts';
import { evaluateIntegrityAfterReopen } from '../integrityAfterReopen.ts';
import { createNodeStorageLabHarness } from '../harnessNode.ts';
import { readPublishedDigests } from '../publishedDigests.ts';
import { sha256Hex } from '../../personalBackup/integrity.ts';
import { syntheticLibrary } from '../syntheticLibrary.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('vc9 resume classification (Pixel false positives)', () => {
  it('rejects resumedNotFromZero when proofs empty and cursor 0 (Pixel vc8 case)', () => {
    const c = classifyForcedCloseResume({
      resumeStartCursor: 0,
      preInterruptCursor: null,
      interruptCount: 0,
      preInterruptProofs: [],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(c.kind, 'recovery_blocked_before_first_commit');
    assert.equal(c.resumedNotFromZero, false);
    assert.equal(c.physicalInterruptValidated, false);
  });

  it('rejects published_without_sufficient_physical_proof', () => {
    const c = classifyForcedCloseResume({
      resumeStartCursor: 50,
      preInterruptCursor: null,
      interruptCount: 0,
      preInterruptProofs: [],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    // No durable proofs — even with nonzero resume cursor from journal mid-flight
    // without postCommitVerified proof, physical interrupt is not validated.
    assert.ok(
      c.kind === 'published_without_sufficient_physical_proof' ||
        c.kind === 'recovery_blocked_before_first_commit' ||
        c.physicalInterruptValidated === false,
    );
    assert.equal(c.physicalInterruptValidated, false);
    assert.equal(c.resumedNotFromZero, false);
  });

  it('validates physical resume only with durable proof and cursor >= proof', () => {
    const ok = classifyForcedCloseResume({
      resumeStartCursor: 100,
      preInterruptCursor: 100,
      interruptCount: 1,
      preInterruptProofs: [
        { cursor: 100, postCommitVerified: true },
      ],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(ok.kind, 'physical_resume_after_validated_batch');
    assert.equal(ok.resumedNotFromZero, true);
    assert.equal(ok.physicalInterruptValidated, true);

    const below = classifyForcedCloseResume({
      resumeStartCursor: 10,
      preInterruptCursor: 100,
      interruptCount: 1,
      preInterruptProofs: [{ cursor: 100, postCommitVerified: true }],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(below.resumedNotFromZero, false);
    assert.equal(below.physicalInterruptValidated, false);
  });

  it('classifies multiple successive interrupts', () => {
    const c = classifyForcedCloseResume({
      resumeStartCursor: 150,
      preInterruptCursor: 150,
      interruptCount: 2,
      preInterruptProofs: [
        { cursor: 80, postCommitVerified: true },
        { cursor: 150, postCommitVerified: true },
      ],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(c.kind, 'physical_resume_after_multiple_interrupts');
    assert.equal(c.resumedNotFromZero, true);
    assert.equal(c.physicalInterruptValidated, true);
  });

  it('ignores non post-commit proofs', () => {
    const c = classifyForcedCloseResume({
      resumeStartCursor: 100,
      preInterruptCursor: 100,
      interruptCount: 1,
      preInterruptProofs: [{ cursor: 100, postCommitVerified: false }],
      published: true,
      games: 202,
      expectedGames: 202,
    });
    assert.equal(c.physicalInterruptValidated, false);
    assert.equal(c.resumedNotFromZero, false);
  });
});

describe('vc9 consolidated report version + resumeOk wording', () => {
  it('titles with installed versionCode, not hardcoded vc7', () => {
    const text = consolidatedToText(
      buildConsolidatedReport({
        gitSha: 'abc',
        versionCode: 9,
        environment: null,
        matrix: null,
        forcedClose: null,
      }),
    );
    assert.match(text, /rapport consolidé vc9/);
    assert.doesNotMatch(text, /rapport consolidé vc7/);
    assert.match(text, /versionCode installé: 9/);
  });

  it('does not say reprise ok when resumeOk is false', () => {
    const text = consolidatedToText(
      buildConsolidatedReport({
        versionCode: 9,
        forcedClose: {
          kind: 'anychess.storage_lab.forced_close.v1',
          failureKind: 'physical_force_stop',
          distinctFromSimulated: true,
          size: 202,
          owner: 'guest',
          generatedAt: new Date().toISOString(),
          preInterruptProofs: [],
          failedAttempts: [],
          lastResume: {
            backend: 'sqlite_v1',
            games: 202,
            integrityCheck: 'ok',
            digests: { source: 'a', target: 'b' },
            operationId: 'op',
            resumeStartCursor: 0,
            preInterruptCursor: null,
            sameOperationId: true,
            resumedNotFromZero: false,
            noDuplication: true,
            integrityAfterReopen: {
              passed: false,
              detail: 'FAILED[generation_published]',
              failingIds: ['generation_published'],
            },
            interruptCount: 0,
            preInterruptProof: null,
            preInterruptProofs: [],
            resumeKind: 'recovery_blocked_before_first_commit',
            physicalInterruptValidated: false,
            resumeClassificationDetail: 'recovery',
            resumeOk: false,
            error: 'integrity:FAILED[generation_published]',
          },
          status: {
            armed: false,
            lastStage: null,
            lastCursor: null,
            operationId: null,
            interruptCount: 0,
            backend: 'sqlite_v1',
            games: 202,
            integrityCheck: 'ok',
            digests: { source: 'a', target: 'b' },
            journalState: 'published',
          },
          stall: null,
        },
      }),
    );
    assert.match(text, /reprise ÉCHEC/);
    assert.doesNotMatch(text, /reprise ok=/);
    assert.match(text, /erreur:/);
  });
});

describe('vc9 published digests required for integrityAfterReopen (Pixel failure)', () => {
  let prevClient: string | undefined;
  before(() => {
    prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
  });
  after(() => {
    if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
  });

  it('fails exactly like Pixel when generation/lastBatch are null', async () => {
    const h = await createNodeStorageLabHarness(5);
    try {
      await h.run();
      const sourceText = JSON.stringify(syntheticLibrary(5));
      const independent = await sha256Hex(sourceText);
      const published = await readPublishedDigests(h.db, h.owner);
      assert.ok(published.generation != null);
      assert.ok(published.lastBatch);

      const bad = await evaluateIntegrityAfterReopen({
        db: h.db,
        owner: h.owner,
        expectedGames: 5,
        sourceDocumentText: sourceText,
        independentSourceDigest: independent,
        published: {
          source: published.source,
          target: published.target,
          counters: published.counters,
          generation: null,
          lastBatch: null,
        },
        priorTargetDigest: published.target,
      });
      assert.equal(bad.passed, false);
      assert.ok(bad.failingIds.includes('generation_published'));
      assert.ok(bad.failingIds.includes('target_digest_recomputed'));
      assert.ok(bad.failingIds.includes('verify_rows_projections_counters'));
      assert.match(bad.detail, /published_digests_incomplete/);

      const good = await evaluateIntegrityAfterReopen({
        db: h.db,
        owner: h.owner,
        expectedGames: 5,
        sourceDocumentText: sourceText,
        independentSourceDigest: independent,
        published: {
          source: published.source,
          target: published.target,
          counters: published.counters,
          generation: published.generation,
          lastBatch: published.lastBatch,
        },
        priorTargetDigest: published.target,
      });
      assert.equal(good.passed, true);
    } finally {
      await h.close();
    }
  });

  it('forcedClose source uses readPublishedDigests after reopen', () => {
    const src = readFileSync(join(mobileRoot, 'lib/storageLab/forcedClose.ts'), 'utf8');
    assert.match(src, /readPublishedDigests/);
    assert.doesNotMatch(
      src,
      /generation:\s*null[\s\S]{0,80}lastBatch:\s*null/,
    );
    assert.match(src, /classifyForcedCloseResume/);
  });
});
