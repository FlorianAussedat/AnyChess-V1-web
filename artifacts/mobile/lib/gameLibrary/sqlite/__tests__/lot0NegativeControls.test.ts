/**
 * Lot 0 negative controls.
 * Each fault is applied on the nominal fixture path. The same assertion used
 * by the positive test must fail with that assertion's cause. A foreign SQL
 * error fails the control itself.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { resumeWorkspaceRestore, workspaceRestoreStatus } from '../workspaceRecovery.ts';
import { control } from '../recoveryBlobs.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { getActiveGameLibraryStore, hasInjectedGameLibraryStore, setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { gameLibraryStore } from '../../GameLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { snapshotScoreForBackup } from '../../../openingScore/store.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { openLot0Fixture } from './lot0FixtureOpen.ts';
import { followLabConnections } from './lot0Connections.ts';
import {
  assertDurableProgress,
  assertReattachedSession,
  assertRestoredTitle,
  assertScoreEvents,
  businessDigest,
  readJournal,
  requireExactAssertion,
} from './lot0Assertions.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

test('skipped rename on the vc11 path fails the restored-title guarantee', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    const message = requireExactAssertion(() => {
      assertRestoredTitle(drift?.name, 'Lot0-Target-Title', 'Lot0-Drift-Title');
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
    const journal = await readJournal(fixture.d.db, 8);
    const precommit: number[] = [];
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...fixture.port,
          point: async (stage, cursor) => {
            if (stage === 'before_commit') precommit.push(cursor);
            if (stage === 'before_commit' && cursor > 500) throw new Error('precommit_rollback');
          },
        }),
      (error: unknown) => {
        assert.equal(error instanceof Error ? error.message : String(error), 'unreadable');
        return true;
      },
    );
    assert.ok(precommit.some((cursor) => cursor > 500));
    const reread = await readJournal(fixture.d.db, 8);
    assert.equal(reread?.progress_cursor, '500');
    const message = requireExactAssertion(() => {
      assertDurableProgress({
        operationId: journal!.operation_id,
        initialCursor: 500,
        initialPhase: 'copying',
        initialGeneration: '7',
        commits: [],
        reread: {
          operationId: reread?.operation_id ?? '',
          cursor: Number(reread?.progress_cursor ?? '0'),
          phase: reread?.state ?? '',
          generation: '7',
        },
        targetGeneration: '8',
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

test('a cleared session on the resumed vc11 path fails the reattachment guarantee', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    followLabConnections(fixture.d);
    const resumed = await resumeWorkspaceRestore(fixture.port);
    assert.equal(resumed.verified, true);
    for (const key of await fixture.kv.getAllKeys()) {
      const value = await fixture.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const session = await ensureProductRehearsalSession();
    assert.equal(session.attached, true);
    const digest = await businessDigest(fixture.d.db, '8');
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const route = await fixture.d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    const message = requireExactAssertion(() => {
      assertReattachedSession({
        portPresent: Boolean(getProductRehearsalPort()),
        injectedStore: hasInjectedGameLibraryStore(),
        storeIsHistoricalSingleton: getActiveGameLibraryStore() === gameLibraryStore,
        route: route.backend,
        generation: '8',
        expectedGeneration: '8',
        title: null,
        expectedTitle: 'Lot0-Target-Title',
        driftTitle: 'Lot0-Drift-Title',
        digest,
        expectedDigest: digest,
      });
    }, 'field=session_port');
    assert.match(message, /absent/);
  } finally {
    await fixture.close();
  }
});

test('an altered score event fails the score digest guarantee at a constant count', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture('vc11');
  try {
    const events = await snapshotScoreForBackup('guest');
    assert.equal(events.length, 1);
    const altered = events.map((event) => ({ ...event, kind: 'hint' as const }));
    assert.equal(altered.length, events.length);
    const message = requireExactAssertion(() => {
      assertScoreEvents(altered, events);
    }, 'field=score_digest');
    assert.match(message, /field=score_digest/);
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '7');
  } finally {
    await fixture.close();
  }
});
