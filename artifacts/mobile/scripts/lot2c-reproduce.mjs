/**
 * Lot 2 completion reproduction on HEAD 557dd239, before product correction.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot2c-reproduce.mjs
 */
import { __setProductRehearsalRuntimeForTests } from '../lib/gameLibrary/sqlite/isolatedRuntime.ts';
import { lab } from '../lib/gameLibrary/sqlite/__tests__/lab02c.ts';
import { createPublishedStorageBundle } from '../lib/storage/productStorageServices.ts';
import { pixelVc2PreferenceFixtures } from '../lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts';
import { setActiveGameLibraryStore, getActiveGameLibraryStore } from '../lib/gameLibrary/activeLibraryStore.ts';
import { clearProductRehearsalSession, __setProductRehearsalPortForTests } from '../lib/gameLibrary/sqlite/productRehearsalSession.ts';
import {
  prepareWorkspaceRestore,
  recoverWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../lib/gameLibrary/sqlite/workspaceRecovery.ts';
import { control } from '../lib/gameLibrary/sqlite/recoveryBlobs.ts';
import {
  armPhysicalBreakpoint,
  clearPhysicalBreakpoint,
} from '../lib/gameLibrary/sqlite/physicalRehearsal.ts';

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

async function openPublished(n) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = Object.assign(d, { owner: 'guest' });
  __setProductRehearsalPortForTests(port);
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, port, bundle, library: getActiveGameLibraryStore() };
}

async function closePublished(ctx) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  clearPhysicalBreakpoint();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

async function targetState(db, generation) {
  const games = await db.getFirst(
    'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
    ['guest', generation],
  );
  const journal = await db.getFirst(
    'SELECT operation_id, state, progress_cursor FROM migration_operations WHERE owner_id=? AND target_generation=?',
    ['guest', generation],
  );
  return { games: games?.n ?? 0, journal };
}

const finalize = await openPublished(16);
let finalizeDefect = false;
try {
  await finalize.library.moveGame('g1', 'root');
  const target = await workspaceBackup(finalize.port);
  await finalize.library.renameGame('g0', 'Finalize-Drift');
  const safety = await workspaceBackup(finalize.port);
  clearProductRehearsalSession();
  __setProductRehearsalPortForTests(finalize.port);
  const id = await prepareWorkspaceRestore(finalize.port, target.fileText, safety);
  armPhysicalBreakpoint('before_finalize');
  let cut = null;
  try {
    await resumeWorkspaceRestore(finalize.port);
  } catch (error) {
    cut = message(error);
  }
  clearPhysicalBreakpoint();
  const intent = (await control(finalize.port.db, 'guest', 'restore_intent')) ?? '';
  const completed = (await control(finalize.port.db, 'guest', 'completed.' + id)) ?? '';
  const active = await control(finalize.port.db, 'guest', 'active_generation');
  console.log('FINALIZE_CUT', cut);
  console.log('FINALIZE_INTENT', JSON.stringify(intent));
  console.log('FINALIZE_COMPLETED', completed ? 'present' : 'absent');
  console.log('FINALIZE_ACTIVE', active);
  finalizeDefect = cut === 'physical_force_close:before_finalize' && intent === '' && completed !== '';
  console.log('FINALIZE_CUT_AFTER_COMMIT', finalizeDefect);
} finally {
  await closePublished(finalize);
}

const abort = await openPublished(24);
let abortDefect = false;
try {
  await abort.library.moveGame('g1', 'root');
  const target = await workspaceBackup(abort.port);
  await abort.library.renameGame('g0', 'Abort-Drift');
  const safety = await workspaceBackup(abort.port);
  clearProductRehearsalSession();
  __setProductRehearsalPortForTests(abort.port);
  const source = await control(abort.port.db, 'guest', 'active_generation');
  await prepareWorkspaceRestore(abort.port, target.fileText, safety);
  const status = await workspaceRestoreStatus(abort.port);
  console.log('ABORT_STATUS_BEFORE_COPY', JSON.stringify(status));
  try {
    await resumeWorkspaceRestore({
      ...abort.port,
      point: async (stage) => {
        if (stage === 'inside_batch') throw new Error('interrupted');
      },
    });
    console.log('COPY_CUT', 'none');
  } catch (error) {
    console.log('COPY_CUT', message(error));
  }
  const copied = await targetState(abort.port.db, Number(source) + 1);
  console.log('ABORT_TARGET_AFTER_COPY', JSON.stringify(copied));
  try {
    await resumeWorkspaceRestore({
      ...abort.port,
      point: async (stage, cursor) => {
        if (stage === 'after_commit' && cursor > 0) throw new Error('interrupted');
      },
    });
    console.log('COPY_COMMIT_CUT', 'none');
  } catch (error) {
    console.log('COPY_COMMIT_CUT', message(error));
  }
  const committed = await targetState(abort.port.db, Number(source) + 1);
  console.log('ABORT_TARGET_AFTER_COMMIT', JSON.stringify(committed));
  await abort.port.db.run(
    "UPDATE games SET display_name='Changed after copy', revision=revision+1, updated_at=updated_at+1 WHERE workspace_id='guest' AND generation=? AND id='g7'",
    [Number(source)],
  );
  let resumeAfterDrift = null;
  try {
    await resumeWorkspaceRestore(abort.port);
  } catch (error) {
    resumeAfterDrift = message(error);
  }
  console.log('RESUME_AFTER_DRIFT', resumeAfterDrift);
  let aborted = null;
  try {
    aborted = await recoverWorkspaceRestore(abort.port);
  } catch (error) {
    aborted = { error: message(error) };
  }
  console.log('ABORT_OUTCOME', JSON.stringify(aborted));
  const intent = (await control(abort.port.db, 'guest', 'restore_intent')) ?? '';
  const left = await targetState(abort.port.db, Number(source) + 1);
  console.log('ABORT_INTENT', JSON.stringify(intent));
  console.log('ABORT_TARGET_LEFT', JSON.stringify(left));
  const bundle = await createPublishedStorageBundle(abort.port, 'rehearsal');
  const retryTarget = await workspaceBackup(abort.port);
  await getActiveGameLibraryStore().renameGame('g0', 'Retry-Drift');
  const retrySafety = await workspaceBackup(abort.port);
  bundle.invalidate();
  clearProductRehearsalSession();
  __setProductRehearsalPortForTests(abort.port);
  let retry = null;
  try {
    await prepareWorkspaceRestore(abort.port, retryTarget.fileText, retrySafety);
    const resumed = await resumeWorkspaceRestore(abort.port);
    retry = { verified: resumed.verified, generation: resumed.generation };
  } catch (error) {
    retry = { error: message(error) };
  }
  console.log('RETRY_AFTER_ABORT', JSON.stringify(retry));
  abortDefect =
    aborted?.outcome === 'aborted' &&
    intent === '' &&
    committed.games > 0 &&
    left.games === committed.games &&
    left.journal != null &&
    typeof retry?.error === 'string' &&
    /journal_conflict/.test(retry.error);
  console.log('ABORT_BLOCKS_NEXT_RESTORE', abortDefect);
} finally {
  await closePublished(abort);
}

if (!finalizeDefect || !abortDefect) {
  console.log('LOT2C_REPRODUCTION_INCOMPLETE');
  process.exit(1);
}
console.log('LOT2C_REPRODUCED');
