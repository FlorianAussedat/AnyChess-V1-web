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
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { resumeWorkspaceRestore } from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
} from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
  setActiveGameLibraryStore,
} from '../lib/gameLibrary/activeLibraryStore.ts';
import { gameLibraryStore } from '../lib/gameLibrary/GameLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../lib/openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../lib/storage/AsyncKeyValueStorage.ts';
import { snapshotScoreForBackup } from '../lib/openingScore/store.ts';
import { libraryRoute } from '../lib/gameLibrary/sqlite/migrationCoordinator.ts';
import { openLot0Fixture } from '../lib/gameLibrary/sqlite/__tests__/lot0FixtureOpen.ts';
import { followLabConnections } from '../lib/gameLibrary/sqlite/__tests__/lot0Connections.ts';
import {
  assertDurableProgress,
  assertReattachedSession,
  assertRestoredTitle,
  assertScoreEvents,
  businessDigest,
  readJournal,
  requireExactAssertion,
} from '../lib/gameLibrary/sqlite/__tests__/lot0Assertions.ts';

const failures = [];

function record(name, message) {
  failures.push({ name, message });
  console.error('NEGATIVE_FAIL', name, message);
}

__setProductRehearsalRuntimeForTests(true);

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const drift = await fixture.d.db.getFirst(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    record(
      'rename',
      requireExactAssertion(() => {
        assertRestoredTitle(drift?.name, 'Lot0-Target-Title', 'Lot0-Drift-Title');
      }, 'field=display_name'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const journal = await readJournal(fixture.d.db, 8);
    await resumeWorkspaceRestore({
      ...fixture.port,
      point: async (stage, cursor) => {
        if (stage === 'before_commit' && cursor > 500) throw new Error('precommit_rollback');
      },
    }).catch((error) => {
      if (!(error instanceof Error) || error.message !== 'unreadable') throw error;
    });
    const rolled = await readJournal(fixture.d.db, 8);
    if (rolled?.progress_cursor !== '500') {
      throw new Error(`precommit fault left cursor ${rolled?.progress_cursor ?? 'missing'}`);
    }
    const reread = await readJournal(fixture.d.db, 8);
    record(
      'progress',
      requireExactAssertion(() => {
        assertDurableProgress({
          operationId: journal.operation_id,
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
      }, 'field=after_commit'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    followLabConnections(fixture.d);
    await resumeWorkspaceRestore(fixture.port);
    for (const key of await fixture.kv.getAllKeys()) {
      const value = await fixture.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    await ensureProductRehearsalSession();
    const digest = await businessDigest(fixture.d.db, '8');
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const route = await fixture.d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    record(
      'reattachment',
      requireExactAssertion(() => {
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
      }, 'field=session_port'),
    );
  } finally {
    await fixture.close();
  }
}

{
  const fixture = await openLot0Fixture('vc11');
  try {
    const events = await snapshotScoreForBackup('guest');
    const altered = events.map((event) => ({ ...event, kind: 'hint' }));
    record(
      'score',
      requireExactAssertion(() => {
        assertScoreEvents(altered, events);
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
