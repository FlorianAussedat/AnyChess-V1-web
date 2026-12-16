/**
 * Lot 0 persistent fixtures produced by vc10 and vc11.
 * The current revision opens a copy of those durable files. It does not
 * regenerate the old state.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { resumeWorkspaceRestore, workspaceBackup, workspaceRestoreStatus } from '../workspaceRecovery.ts';
import { control } from '../recoveryBlobs.ts';
import { createHash } from 'node:crypto';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../productRehearsalSession.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { snapshotScoreForBackup } from '../../../openingScore/store.ts';
import { loadLot0Manifest, openLot0Fixture, sha256File } from './lot0FixtureOpen.ts';
import { followLabConnections } from './lot0Connections.ts';
import {
  assertDurableProgress,
  assertReattachedSession,
  assertRestoredTitle,
  assertScoreEvents,
  bounded,
  canonicalBusinessDigestFromBackup,
  canonicalBusinessDigestFromDb,
  observeGameTitle,
  observeJournal,
  observeReattachment,
  readJournal,
  readPendingTargetText,
  scoreDigest,
} from './lot0Assertions.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const generatorPath = join(mobileRoot, 'scripts/generate-lot0-revision-fixture.ts');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

function assertProvenance(revision: 'vc10' | 'vc10-sealed' | 'vc11', expectedHead: string) {
  const { manifest } = loadLot0Manifest(revision);
  assert.equal(manifest.sourceRevision, expectedHead);
  assert.equal(manifest.gitHead, expectedHead);
  assert.equal(manifest.gitStatus, '');
  assert.equal(manifest.generatorSha256, sha256File(generatorPath));
  assert.match(manifest.command ?? '', /generate-lot0-revision-fixture\.ts/);
  assert.match(manifest.command ?? '', new RegExp(revision));
  assert.match(manifest.command ?? '', /\S+\/\S+/);
}

async function referenceBeforeResume(fixture: Awaited<ReturnType<typeof openLot0Fixture>>) {
  const targetText = await readPendingTargetText(fixture.d.db);
  const fileDigest = createHash('sha256').update(targetText).digest('hex');
  assert.equal(fileDigest, fixture.manifest.state.targetDigest);
  return {
    fileDigest,
    businessDigest: await canonicalBusinessDigestFromBackup(targetText),
    scoreDigest: scoreDigest(await snapshotScoreForBackup('guest')),
    scoreCount: (await snapshotScoreForBackup('guest')).length,
  };
}

async function attachAfterResume(
  fixture: Awaited<ReturnType<typeof openLot0Fixture>>,
  referenceDigest: string,
) {
  for (const key of await fixture.kv.getAllKeys()) {
    const value = await fixture.kv.getItem(key);
    if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
  }
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const session = await ensureProductRehearsalSession();
  assert.equal(session.attached, true);
  const observed = await observeReattachment(fixture.d.db, '8');
  assertReattachedSession({
    ...observed,
    expectedGeneration: '8',
    expectedTitle: 'Lot0-Target-Title',
    driftTitle: 'Lot0-Drift-Title',
    expectedDigest: referenceDigest,
  });
}

async function coldReopen(
  fixture: Awaited<ReturnType<typeof openLot0Fixture>>,
  reference: { businessDigest: string; scoreDigest: string; scoreCount: number },
) {
  const specDir = mkdtempSync(join(tmpdir(), 'lot0-fixture-cold-'));
  const specPath = join(specDir, 'spec.json');
  writeFileSync(
    specPath,
    JSON.stringify({
      corpus: fixture.d.path,
      generation: '8',
      title: 'Lot0-Target-Title',
      gameCount: 1001,
      businessDigest: reference.businessDigest,
      score: fixture.scorePath,
      scoreDigest: reference.scoreDigest,
      scoreCount: reference.scoreCount,
    }),
  );
  const child = await bounded(
    Promise.resolve().then(() =>
      spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--import',
          './scripts/register-tsx-loader.mjs',
          'scripts/lot0-cold-reopen.ts',
          specPath,
        ],
        { cwd: mobileRoot, encoding: 'utf8', timeout: 15_000 },
      ),
    ),
    16_000,
    'cold_reopen_external_timeout',
  );
  assert.equal(child.status, 0, child.stderr || child.stdout);
}

test('vc10 published fixture keeps the durable state left by the old restore entry', async () => {
  __setProductRehearsalRuntimeForTests(true);
  assertProvenance('vc10', '6e587308e503809bc928bcff43bd73cf51256fbf');
  const fixture = await openLot0Fixture('vc10');
  try {
    assert.equal(fixture.manifest.state.restoreError, "unsupported WHERE clause: key='fixture.02c'");
    assert.equal(fixture.manifest.state.generation, '8');
    assert.equal(fixture.manifest.state.intentPresent, false);
    assert.equal(fixture.manifest.state.journalState, 'published');
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '8');
    assert.equal(await control(fixture.d.db, 'guest', 'restore_intent'), '');
    const title = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=8 AND id='g0'",
    );
    assertRestoredTitle(title?.name, 'Lot0-Target-Title', 'Lot0-Drift-Title');
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    const events = await snapshotScoreForBackup('guest');
    assert.equal(events.length, 1);
    assert.equal(events[0]?.attemptId, 'lot0-a');
    const status = await workspaceRestoreStatus(fixture.port);
    assert.equal(status.pending, false);
  } finally {
    await fixture.close();
  }
});

test('vc10 sealed fixture stays distinct from the published vc10 cut', async () => {
  __setProductRehearsalRuntimeForTests(true);
  assertProvenance('vc10-sealed', '6e587308e503809bc928bcff43bd73cf51256fbf');
  const fixture = await openLot0Fixture('vc10-sealed');
  try {
    assert.equal(fixture.manifest.state.generation, '7');
    assert.equal(fixture.manifest.state.intentPresent, true);
    assert.equal(fixture.manifest.state.gamesG8, 0);
    const before = await workspaceRestoreStatus(fixture.port);
    assert.equal(before.pending, true);
    if (before.pending) {
      assert.equal(before.phase, 'sealed');
      assert.equal(before.cursor, 0);
      assert.equal(before.source, 7);
      assert.equal(before.target, 8);
    }
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '7');
    assert.ok(await control(fixture.d.db, 'guest', 'restore_intent'));
    const gamesG8 = await fixture.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=8",
    );
    assert.equal(gamesG8?.n, 0);
    const reference = await referenceBeforeResume(fixture);
    followLabConnections(fixture.d);
    const resumed = await resumeWorkspaceRestore(fixture.port);
    assert.equal(resumed.verified, true);
    assert.equal(resumed.generation, 8);
    assert.equal(await control(fixture.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await canonicalBusinessDigestFromDb(fixture.d.db, '8'), reference.businessDigest);
    const live = await workspaceBackup(fixture.port);
    assert.equal(await canonicalBusinessDigestFromBackup(live.fileText), reference.businessDigest);
    assertRestoredTitle(await observeGameTitle(fixture.d.db, '8'), 'Lot0-Target-Title', 'Lot0-Drift-Title');
    await attachAfterResume(fixture, reference.businessDigest);
    await coldReopen(fixture, reference);
  } finally {
    await fixture.close();
  }
});

test('vc11 fixture resumes G7 to G8 from durable cursor 500', async () => {
  __setProductRehearsalRuntimeForTests(true);
  assertProvenance('vc11', 'c954aa3a604db928238ed7bb62fb4c6f061c5115');
  const fixture = await openLot0Fixture('vc11');
  try {
    const before = await workspaceRestoreStatus(fixture.port);
    assert.equal(before.pending, true);
    if (before.pending) {
      assert.equal(before.phase, 'copying');
      assert.equal(before.cursor, 500);
      assert.equal(before.source, 7);
      assert.equal(before.target, 8);
    }
    const gamesG8 = await fixture.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=8",
    );
    assert.equal(gamesG8?.n, 497);
    assert.equal(fixture.manifest.state.gamesG8, 497);
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '7');
    assert.ok(await control(fixture.d.db, 'guest', 'restore_intent'));
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    const scoreBefore = await snapshotScoreForBackup('guest');
    assert.equal(scoreBefore.length, 1);
    assert.equal(scoreBefore[0]?.attemptId, 'lot0-a');
    const initial = await observeJournal(fixture.d.db, 8);
    assert.equal(initial.cursor, 500);
    assert.equal(initial.generation, '7');
    const reference = await referenceBeforeResume(fixture);
    const commits: Array<{ operationId: string; cursor: number; phase: string; generation: string }> = [];
    followLabConnections(fixture.d);
    const resumed = await resumeWorkspaceRestore({
      ...fixture.port,
      point: async (stage) => {
        if (stage !== 'after_commit') return;
        const current = await observeJournal(fixture.d.db, 8);
        if (current.generation !== initial.generation) return;
        commits.push({
          operationId: current.operationId,
          cursor: current.cursor,
          phase: current.phase,
          generation: current.generation,
        });
      },
    });
    assert.equal(resumed.verified, true);
    assert.equal(resumed.generation, 8);
    const published = await observeJournal(fixture.d.db, 8);
    assertDurableProgress({
      operationId: initial.operationId,
      initialCursor: initial.cursor,
      initialPhase: 'copying',
      initialGeneration: initial.generation,
      commits,
      reread: published,
      targetGeneration: '8',
      expectedPhase: 'published',
    });
    assert.equal(await control(fixture.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await canonicalBusinessDigestFromDb(fixture.d.db, '8'), reference.businessDigest);
    const live = await workspaceBackup(fixture.port);
    assert.equal(await canonicalBusinessDigestFromBackup(live.fileText), reference.businessDigest);
    assertRestoredTitle(await observeGameTitle(fixture.d.db, '8'), 'Lot0-Target-Title', 'Lot0-Drift-Title');
    const kept = await fixture.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=7",
    );
    assert.equal(kept?.n, 1001);
    assertScoreEvents(await snapshotScoreForBackup('guest'), scoreBefore);
    await attachAfterResume(fixture, reference.businessDigest);
    await coldReopen(fixture, reference);
  } finally {
    await fixture.close();
  }
});

test('vc11 resume after a precommit rollback keeps cursor 500 and then completes', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const journal = await readJournal(fixture.d.db, 8);
    assert.equal(journal?.progress_cursor, '500');
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...fixture.port,
          point: async (stage, cursor) => {
            if (stage === 'before_commit' && cursor > 500) throw new Error('precommit_rollback');
          },
        }),
      (error: unknown) => {
        assert.equal(error instanceof Error ? error.message : String(error), 'unreadable');
        return true;
      },
    );
    const afterRollback = await readJournal(fixture.d.db, 8);
    assert.equal(afterRollback?.operation_id, journal?.operation_id);
    assert.equal(afterRollback?.progress_cursor, '500');
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '7');
    assert.ok(await control(fixture.d.db, 'guest', 'restore_intent'));
    followLabConnections(fixture.d);
    const resumed = await resumeWorkspaceRestore(fixture.port);
    assert.equal(resumed.verified, true);
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '8');
    const title = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=8 AND id='g0'",
    );
    assertRestoredTitle(title?.name, 'Lot0-Target-Title', 'Lot0-Drift-Title');
  } finally {
    await fixture.close();
  }
});

test('fixture generator refuses a checkout that is not the requested revision', async () => {
  const out = mkdtempSync(join(tmpdir(), 'lot0-bad-revision-'));
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--import',
      './scripts/register-tsx-loader.mjs',
      'scripts/generate-lot0-revision-fixture.ts',
      'vc10',
      out,
    ],
    { cwd: mobileRoot, encoding: 'utf8', timeout: 20_000 },
  );
  assert.notEqual(child.status, 0);
  assert.match(`${child.stderr}\n${child.stdout}`, /unexpected_revision/);
});
