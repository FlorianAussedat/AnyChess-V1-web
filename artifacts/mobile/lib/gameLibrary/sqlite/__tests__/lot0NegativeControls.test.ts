/**
 * Lot 0 negative controls.
 * Each fault is applied on the nominal fixture path. The same observation and
 * assertion used by the positive test must fail with that assertion's cause.
 * A foreign SQL error fails the control itself.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { resumeWorkspaceRestore, workspaceRestoreStatus } from '../workspaceRecovery.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../productRehearsalSession.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { snapshotScoreForBackup } from '../../../openingScore/store.ts';
import { openLot0Fixture } from './lot0FixtureOpen.ts';
import { followLabConnections } from './lot0Connections.ts';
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
  scoreDigest,
} from './lot0Assertions.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

async function resumeVc11(fixture: Awaited<ReturnType<typeof openLot0Fixture>>) {
  followLabConnections(fixture.d);
  const resumed = await resumeWorkspaceRestore(fixture.port);
  assert.equal(resumed.verified, true);
  assert.equal(resumed.generation, 8);
}

async function attachVc11(fixture: Awaited<ReturnType<typeof openLot0Fixture>>) {
  for (const key of await fixture.kv.getAllKeys()) {
    const value = await fixture.kv.getItem(key);
    if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
  }
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const session = await ensureProductRehearsalSession();
  assert.equal(session.attached, true);
}

async function referenceDigest(fixture: Awaited<ReturnType<typeof openLot0Fixture>>) {
  return canonicalBusinessDigestFromBackup(await readPendingTargetText(fixture.d.db));
}

test('a persisted rename on the resumed vc11 path fails the restored-title guarantee', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    await resumeVc11(fixture);
    assertRestoredTitle(await observeGameTitle(fixture.d.db, '8'), 'Lot0-Target-Title', 'Lot0-Drift-Title');
    await fixture.d.db.run(
      "UPDATE games SET display_name=? WHERE workspace_id='guest' AND generation=8 AND id='g0'",
      ['Lot0-Drift-Title'],
    );
    const observed = await observeGameTitle(fixture.d.db, '8');
    const message = requireExactAssertion(() => {
      assertRestoredTitle(observed, 'Lot0-Target-Title', 'Lot0-Drift-Title');
    }, 'field=display_name');
    assert.match(message, /Lot0-Drift-Title/);
    assert.match(message, /Lot0-Target-Title/);
  } finally {
    await fixture.close();
  }
});

test('a foreign SQL error fails the negative control instead of counting as a detected fault', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    await assert.rejects(
      () => fixture.d.db.getFirst('SELECT name FROM lot0_missing_table'),
      /no such table|lot0_missing_table/i,
    );
    let escaped: unknown = null;
    try {
      requireExactAssertion(() => {
        throw new Error('no such table: lot0_missing_table');
      }, 'field=display_name');
    } catch (error) {
      escaped = error;
    }
    assert.equal(escaped instanceof assert.AssertionError, false);
    assert.match(String(escaped), /no such table: lot0_missing_table/);
  } finally {
    await fixture.close();
  }
});

test('precommit progress alone fails the durable progress guarantee', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const before = await workspaceRestoreStatus(fixture.port);
    assert.equal(before.pending, true);
    if (before.pending) assert.equal(before.cursor, 500);
    const initial = await observeJournal(fixture.d.db, 8);
    assert.equal(initial.cursor, 500);
    assert.equal(initial.generation, '7');
    const commits: Array<{ operationId: string; cursor: number; phase: string; generation: string }> = [];
    followLabConnections(fixture.d);
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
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
        }),
      (error: unknown) => {
        assert.equal(error instanceof Error ? error.message : String(error), 'unreadable');
        return true;
      },
    );
    const reread = await observeJournal(fixture.d.db, 8);
    assert.equal(reread.cursor, 500);
    assert.equal(reread.generation, '7');
    const message = requireExactAssertion(() => {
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
    }, 'field=after_commit');
    assert.match(message, /initial=500/);
  } finally {
    await fixture.close();
  }
});

test('a repeated cursor, a regression, and an operation change fail the progress guarantee', () => {
  const base = {
    operationId: 'op-1',
    initialCursor: 500,
    initialPhase: 'copying',
    initialGeneration: '7',
    targetGeneration: '8',
    expectedPhase: 'published',
    reread: { operationId: 'op-1', cursor: 700, phase: 'published', generation: '8' },
  };
  const repeated = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [
        { operationId: 'op-1', cursor: 500, phase: 'after_commit', generation: '7' },
        { operationId: 'op-1', cursor: 500, phase: 'after_commit', generation: '7' },
      ],
    });
  }, 'field=after_commit');
  assert.match(repeated, /initial=500/);
  const regressed = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [
        { operationId: 'op-1', cursor: 700, phase: 'after_commit', generation: '7' },
        { operationId: 'op-1', cursor: 600, phase: 'after_commit', generation: '7' },
      ],
    });
  }, 'field=progress_cursor');
  assert.match(regressed, /value=600/);
  const changed = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [{ operationId: 'op-2', cursor: 700, phase: 'after_commit', generation: '7' }],
    });
  }, 'field=operation_id');
  assert.match(changed, /op-2/);
});

test('the three counter-audit progress cases fail the durable progress guarantee', () => {
  const base = {
    operationId: 'op-1',
    initialCursor: 500,
    initialPhase: 'copying',
    initialGeneration: '7',
    targetGeneration: '8',
    expectedPhase: 'published',
  };
  const fractional = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [{ operationId: 'op-1', cursor: 700.5, phase: 'after_commit', generation: '7' }],
      reread: { operationId: 'op-1', cursor: 800, phase: 'published', generation: '8' },
    });
  }, 'not_integer');
  assert.match(fractional, /700\.5/);
  const behind = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [{ operationId: 'op-1', cursor: 800, phase: 'after_commit', generation: '7' }],
      reread: { operationId: 'op-1', cursor: 600, phase: 'published', generation: '8' },
    });
  }, 'field=progress_cursor');
  assert.match(behind, /reread=600/);
  assert.match(behind, /last_commit=800/);
  const copying = requireExactAssertion(() => {
    assertDurableProgress({
      ...base,
      commits: [{ operationId: 'op-1', cursor: 800, phase: 'after_commit', generation: '7' }],
      reread: { operationId: 'op-1', cursor: 800, phase: 'copying', generation: '8' },
    });
  }, 'field=journal_state');
  assert.match(copying, /reread=copying/);
  assert.match(copying, /expected=published/);
});

test('a cleared session on the resumed vc11 path fails the reattachment guarantee', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const expectedDigest = await referenceDigest(fixture);
    await resumeVc11(fixture);
    await attachVc11(fixture);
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
    const message = requireExactAssertion(() => {
      assertReattachedSession({
        ...observed,
        expectedGeneration: '8',
        expectedTitle: 'Lot0-Target-Title',
        driftTitle: 'Lot0-Drift-Title',
        expectedDigest,
      });
    }, 'field=session_port');
    assert.match(message, /absent/);
  } finally {
    await fixture.close();
  }
});

test('an altered persisted score event fails the score digest guarantee at a constant count', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const expected = await snapshotScoreForBackup('guest');
    assert.equal(expected.length, 1);
    const reference = scoreDigest(expected);
    await resumeVc11(fixture);
    assertScoreEvents(await snapshotScoreForBackup('guest'), expected);
    assert.equal(scoreDigest(await snapshotScoreForBackup('guest')), reference);
    await fixture.closeScore();
    const score = new DatabaseSync(fixture.scorePath);
    const rows = score.prepare('SELECT rowid, payload FROM score_events').all() as Array<{
      rowid: number;
      payload: string;
    }>;
    assert.equal(rows.length, 1);
    const payload = JSON.parse(rows[0]!.payload) as { kind: string };
    payload.kind = 'hint';
    score.prepare('UPDATE score_events SET payload=? WHERE rowid=?').run(JSON.stringify(payload), rows[0]!.rowid);
    score.close();
    const actual = await snapshotScoreForBackup('guest');
    assert.equal(actual.length, expected.length);
    const message = requireExactAssertion(() => {
      assertScoreEvents(actual, expected);
    }, 'field=score_digest');
    assert.match(message, /field=score_digest/);
  } finally {
    await fixture.close();
  }
});
