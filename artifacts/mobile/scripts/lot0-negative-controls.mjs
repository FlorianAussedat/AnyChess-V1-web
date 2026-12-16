/**
 * Lot 0 negative controls.
 * Each case faults the nominal fixture path and applies the shared assertion.
 * The process exits 0 only when every fault fails with that assertion.
 * A foreign error exits 1.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot0-negative-controls.mjs
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { resumeWorkspaceRestore } from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import { setActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../lib/openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../lib/storage/AsyncKeyValueStorage.ts';
import { snapshotScoreForBackup } from '../lib/openingScore/store.ts';
import { openLot0Fixture } from '../lib/gameLibrary/sqlite/__tests__/lot0FixtureOpen.ts';
import { followLabConnections } from '../lib/gameLibrary/sqlite/__tests__/lot0Connections.ts';
import {
  assertDurableProgress,
  assertReattachedSession,
  assertRestoredTitle,
  assertScoreEvents,
  canonicalBusinessDigestFromBackup,
  observeGameTitle,
  observeJournal,
  observeReattachment,
  readPendingTargetText,
  requireExactAssertion,
} from '../lib/gameLibrary/sqlite/__tests__/lot0Assertions.ts';

const failures = [];

function record(name, message) {
  failures.push({ name, message });
  console.error('NEGATIVE_FAIL', name, message);
}

async function resumeVc11(fixture) {
  followLabConnections(fixture.d);
  const resumed = await resumeWorkspaceRestore(fixture.port);
  assert.equal(resumed.verified, true);
  assert.equal(resumed.generation, 8);
}

__setProductRehearsalRuntimeForTests(true);

{
  const fixture = await openLot0Fixture('vc11');
  try {
    await resumeVc11(fixture);
    assertRestoredTitle(await observeGameTitle(fixture.d.db, '8'), 'Lot0-Target-Title', 'Lot0-Drift-Title');
    await fixture.d.db.run(
      "UPDATE games SET display_name=? WHERE workspace_id='guest' AND generation=8 AND id='g0'",
      ['Lot0-Drift-Title'],
    );
    const observedTitle = await observeGameTitle(fixture.d.db, '8');
    record(
      'rename',
      requireExactAssertion(() => {
        assertRestoredTitle(observedTitle, 'Lot0-Target-Title', 'Lot0-Drift-Title');
      }, 'field=display_name'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const initial = await observeJournal(fixture.d.db, 8);
    const commits = [];
    followLabConnections(fixture.d);
    await resumeWorkspaceRestore({
      ...fixture.port,
      point: async (stage, cursor) => {
        if (stage === 'after_commit') {
          const current = await observeJournal(fixture.d.db, 8);
          if (current.generation === initial.generation) {
            commits.push({
              operationId: current.operationId,
              cursor: current.cursor,
              phase: current.phase,
              generation: current.generation,
            });
          }
        }
        if (stage === 'before_commit' && cursor > 500) throw new Error('precommit_rollback');
      },
    }).catch((error) => {
      if (!(error instanceof Error) || error.message !== 'unreadable') throw error;
    });
    const reread = await observeJournal(fixture.d.db, 8);
    if (reread.cursor !== 500) {
      throw new Error(`precommit fault left cursor ${reread.cursor}`);
    }
    record(
      'progress',
      requireExactAssertion(() => {
        assertDurableProgress({
          operationId: initial.operationId,
          initialCursor: initial.cursor,
          initialPhase: 'copying',
          initialGeneration: initial.generation,
          commits,
          reread,
          targetGeneration: '8',
          expectedPhase: 'published',
        });
      }, 'field=after_commit'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const expectedDigest = await canonicalBusinessDigestFromBackup(await readPendingTargetText(fixture.d.db));
    await resumeVc11(fixture);
    for (const key of await fixture.kv.getAllKeys()) {
      const value = await fixture.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const session = await ensureProductRehearsalSession();
    assert.equal(session.attached, true);
    const attached = await observeReattachment(fixture.d.db, '8');
    assertReattachedSession({
      ...attached,
      expectedGeneration: '8',
      expectedTitle: 'Lot0-Target-Title',
      driftTitle: 'Lot0-Drift-Title',
      expectedDigest,
    });
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const observed = await observeReattachment(fixture.d.db, '8');
    record(
      'reattachment',
      requireExactAssertion(() => {
        assertReattachedSession({
          ...observed,
          expectedGeneration: '8',
          expectedTitle: 'Lot0-Target-Title',
          driftTitle: 'Lot0-Drift-Title',
          expectedDigest,
        });
      }, 'field=session_port'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const expected = await snapshotScoreForBackup('guest');
    await resumeVc11(fixture);
    assertScoreEvents(await snapshotScoreForBackup('guest'), expected);
    await fixture.closeScore();
    const score = new DatabaseSync(fixture.scorePath);
    const rows = score.prepare('SELECT rowid, payload FROM score_events').all();
    if (rows.length !== 1) throw new Error(`score rows ${rows.length}`);
    const payload = JSON.parse(rows[0].payload);
    payload.kind = 'hint';
    score.prepare('UPDATE score_events SET payload=? WHERE rowid=?').run(JSON.stringify(payload), rows[0].rowid);
    score.close();
    const actual = await snapshotScoreForBackup('guest');
    if (actual.length !== expected.length) {
      throw new Error(`score count changed ${actual.length}`);
    }
    record(
      'score',
      requireExactAssertion(() => {
        assertScoreEvents(actual, expected);
      }, 'field=score_digest'),
    );
  } finally {
    await fixture.close();
  }
}

try {
  requireExactAssertion(() => {
    throw new Error('no such table: lot0_missing_table');
  }, 'field=display_name');
  console.error('FOREIGN_ERROR_ACCEPTED');
  process.exit(1);
} catch (error) {
  if (error instanceof assert.AssertionError) {
    console.error('FOREIGN_ERROR_ACCEPTED');
    process.exit(1);
  }
  if (!String(error).includes('no such table: lot0_missing_table')) throw error;
}

if (failures.length !== 4) {
  console.error('expected 4 negative failures, got', failures.length);
  process.exit(1);
}
console.log(JSON.stringify({ negativeFailures: failures }, null, 2));
console.log('negative controls detected rename, progress, reattachment, and score violations');
