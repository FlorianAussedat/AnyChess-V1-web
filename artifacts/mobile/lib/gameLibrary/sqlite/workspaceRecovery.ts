import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import {
  applyCorpusKvWrite,
  isOpeningsCorpusStorageKey,
} from '../../openingsSqlite/openingsCorpus.ts';
import { documentPayloadsEqual } from '../../cloud/documentEquality.ts';
import { WORKSPACE_GENERATION_DOC_KEY } from '../../cloud/workspaceGeneration.ts';
import { readSyncableDocs } from '../../cloud/accountSpace.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { previewPersonalBackup } from '../../personalBackup/restoreBackup.ts';
import { buildScoreAttachment } from '../../personalBackup/scoreAttachment.ts';
import type { ScoreEvent } from '../../openingScore/score.ts';
import type { CreatePersonalBackupResult } from '../../personalBackup/createBackup.ts';
import { identity, sourceKey } from './migrationSource.ts';
import { sha256Hex } from './fingerprints.ts';
import { publishedLibraryText } from './liveLibraryProjection.ts';
import {
  backupPublishedFixture,
  type FixtureSpace,
  type SafetyCopy,
} from './publishedWorkspace.ts';
import { restorePublishedLibraryFixture, type Point } from './migrationCoordinator.ts';
import { requireProof as check, historicalLibrary, parseHistorical } from './historicalLibrary.ts';
import { publishedDocument } from './publishedArchive.ts';
import { rehearsalKind } from './isolatedRuntime.ts';
import { control, setControl, keep, recover } from './recoveryBlobs.ts';

export type ScorePort = {
  snapshot: (owner: string) => Promise<ScoreEvent[]>;
  stage: (owner: string, id: string, events: ScoreEvent[]) => Promise<void>;
  commit: (
    owner: string,
    id: string,
    generation: undefined,
    expected: { current: string; staged: string },
  ) => Promise<void>;
};
export type RecoveryPort = FixtureSpace & {
  db: Db;
  reopen: () => Promise<Db>;
  score?: ScorePort;
  point?: (
    stage: Point | 'sealed' | 'document' | 'score' | 'finalized',
    cursor: number,
  ) => Promise<void>;
  freeBytes?: number;
};
type Plan = Omit<SafetyCopy, 'fileText'> & {
  owner: string;
  target: string;
  safety: string;
  version: 1;
  /** Present on plans written after an abandoned target. Older plans stay G+1. */
  targetGeneration?: number;
};

export function plannedRestoreTarget(plan: { generation: number; targetGeneration?: number }) {
  if (plan.targetGeneration == null) return plan.generation + 1;
  check(
    Number.isSafeInteger(plan.targetGeneration) && plan.targetGeneration > plan.generation,
    'generation_changed',
  );
  return plan.targetGeneration;
}

export function restoreAbandonedKey(generation: number, operation: string) {
  return 'restore.abandoned.' + generation + '.' + operation;
}

const RESTORE_TARGET_TABLES = [
  'games',
  'game_folders',
  'game_library_meta',
  'game_deleted_entities',
  'game_sources',
  'game_annotations',
] as const;

async function restoreGenerationOccupied(tx: Db, owner: string, generation: number) {
  for (const table of RESTORE_TARGET_TABLES) {
    if (
      await tx.getFirst('SELECT 1 FROM ' + table + ' WHERE workspace_id=? AND generation=? LIMIT 1', [
        owner,
        generation,
      ])
    )
      return true;
  }
  if (
    await tx.getFirst(
      'SELECT 1 FROM migration_operations WHERE owner_id=? AND target_generation=? LIMIT 1',
      [owner, generation],
    )
  )
    return true;
  const abandoned = await tx.getFirst(
    "SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key GLOB ? LIMIT 1",
    [owner, 'restore.abandoned.' + generation + '.*'],
  );
  return Boolean(abandoned);
}

/** Smallest generation above the active one that has no rows, journal, or abandoned identity. */
export async function chooseRestoreTarget(tx: Db, owner: string, active: number) {
  check(Number.isSafeInteger(active) && active > 0, 'generation_changed');
  for (let generation = active + 1; generation <= active + 64; generation++) {
    check(Number.isSafeInteger(generation), 'generation_changed');
    if (!(await restoreGenerationOccupied(tx, owner, generation))) return generation;
  }
  check(false, 'journal_conflict');
  return active + 1;
}
async function decode(raw: string, owner: string) {
  const result = await previewPersonalBackup(raw, owner);
  check(result.ok, 'backup_invalid');
  check(!result.preview.accountMismatch, 'owner_changed');
  const env = result.preview.envelope;
  const library = env.docs[sourceKey];
  check(typeof library === 'string', 'backup_library_missing');
  historicalLibrary(parseHistorical(library));
  return env;
}
async function guard(tx: Db, p: RecoveryPort, plan: Plan) {
  const c = await readControl(tx);
  check(
    plan.version === 1 &&
      plan.owner === p.owner &&
      c?.owner === p.owner &&
      !c.pending &&
      (c.epoch ?? 0) === plan.epoch,
    'owner_changed',
  );
  check(
    (await tx.getFirst("SELECT value FROM meta WHERE key='fixture.02c'"))?.value === 'isolated',
    'synthetic_only',
  );
  const { resolveMigrationKeyValueStorage } = await import('./migrationKv.ts');
  check(
    (await identity(resolveMigrationKeyValueStorage(p.kv), p.owner)) === plan.workspace,
    'owner_changed',
  );
}
export async function workspaceBackup(
  p: RecoveryPort,
): Promise<SafetyCopy & CreatePersonalBackupResult> {
  const kind = rehearsalKind(p.kv);
  check(kind === 'node' || p.score, 'score_unavailable');
  check(
    (await p.db.getFirst("SELECT value FROM meta WHERE key='fixture.02c'"))?.value === 'isolated',
    'synthetic_only',
  );
  const events = await p.score?.snapshot(p.owner);
  const backup: SafetyCopy & CreatePersonalBackupResult = await backupPublishedFixture(
    p.db,
    p,
    events,
  );
  if (p.score)
    check(
      (await buildScoreAttachment(p.owner, await p.score.snapshot(p.owner))).digest ===
        backup.envelope.scoreJournal?.digest,
      'score_changed',
    );
  return backup;
}

type Docs = Record<string, string | null>;
function same(a: Docs, b: Docs) {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
    check(documentPayloadsEqual(a[k], b[k]), 'document_changed');
}

// Explicit confirmation binds the complete current backup, not just the game count.
export async function prepareWorkspaceRestore(p: RecoveryPort, raw: string, confirmed: SafetyCopy) {
  const { maybeForceCloseAt } = await import('./physicalRehearsal.ts');
  await maybeForceCloseAt('before_prepare');
  rehearsalKind(p.kv);
  const { epoch, generation, workspace, operation, fileText: safety } = confirmed;
  const target = await decode(raw, p.owner);
  const prior = await decode(safety, p.owner);
  check((target.docs[WORKSPACE_GENERATION_DOC_KEY] ?? null) === workspace, 'owner_changed');
  for (const [key, value] of Object.entries(prior.docs)) {
    check(value === null || target.docs[key] != null, 'document_removal_requires_resolution');
  }
  check(!target.scoreJournal || p.score, 'score_unavailable');
  check(!p.score || prior.scoreJournal, 'score_safety_missing');

  const id = await p.db.withTransaction(async (tx) => {
    const now = await workspaceBackup({ ...p, db: tx });
    check(
      now.epoch === epoch &&
        now.generation === generation &&
        now.operation === operation &&
        now.workspace === workspace,
      'stale_library',
    );
    same(now.envelope.docs, prior.docs);
    check(now.envelope.scoreJournal?.digest === prior.scoreJournal?.digest, 'score_changed');
    const plan: Plan = {
      version: 1,
      owner: p.owner,
      epoch,
      generation,
      operation,
      workspace,
      target: await keep(tx, p.owner, raw),
      safety: await keep(tx, p.owner, safety),
      targetGeneration: await chooseRestoreTarget(tx, p.owner, generation),
    };
    await guard(tx, p, plan);
    const id = await keep(tx, p.owner, JSON.stringify(plan));
    await setControl(tx, p.owner, 'restore_intent', id);
    return id;
  });
  await p.point?.('sealed', 0);
  await maybeForceCloseAt('after_prepare');
  return id;
}
async function readPlan(tx: Db, p: RecoveryPort) {
  const id = await control(tx, p.owner, 'restore_intent');
  check(id, 'no_restore_pending');
  const plan: Plan = JSON.parse(await recover(tx, p.owner, id));
  await guard(tx, p, plan);
  return {
    id,
    plan,
    raw: await recover(tx, p.owner, plan.target),
    fileText: await recover(tx, p.owner, plan.safety),
  };
}

// Cold-start diagnostic. A published library is not proof of a complete restore.
// No migration, score flush, new marker or archive import on this path.
export async function workspaceRestoreStatus(p: RecoveryPort) {
  rehearsalKind(p.kv);
  return p.db.withTransaction(async (tx) => {
    const c = await readControl(tx);
    check(c && c.owner === p.owner && !c.pending, 'owner_changed');
    check(
      (await tx.getFirst("SELECT value FROM meta WHERE key='fixture.02c'"))?.value === 'isolated',
      'synthetic_only',
    );
    if (!(await control(tx, p.owner, 'restore_intent'))) {
      check(!(await control(tx, p.owner, 'restore_lock')), 'restore_pending');
      return { pending: false } as const;
    }
    const { id, plan } = await readPlan(tx, p);
    const target = plannedRestoreTarget(plan);
    const active = await control(tx, p.owner, 'active_generation');
    const published = active === String(target);
    check(published || active === String(plan.generation), 'generation_changed');
    const lock = await control(tx, p.owner, published ? 'migration_lock' : 'restore_lock');
    const journal = await tx.getFirst<{
      operation_id: string;
      state: string;
      progress_cursor: string;
      detail_json: string;
    }>(
      'SELECT operation_id,state,progress_cursor,detail_json FROM migration_operations WHERE owner_id=? AND target_generation=?',
      [p.owner, target],
    );
    check((lock || undefined) === journal?.operation_id, 'journal_conflict');
    check((journal?.state === 'published') === published, 'journal_conflict');
    if (journal)
      check(
        JSON.parse(journal.detail_json).previousOperation === plan.operation,
        'journal_conflict',
      );
    const cursor = Number(journal?.progress_cursor ?? '0');
    check(Number.isSafeInteger(cursor) && cursor >= 0, 'journal_conflict');
    return {
      pending: true,
      id,
      source: plan.generation,
      target,
      cursor,
      phase: published ? 'documents_pending' : (journal?.state ?? 'sealed'),
    } as const;
  });
}

function view(tx: Db, p: RecoveryPort, text: string) {
  const corpus = new OpeningsCorpusKeyValueStorage(p.kv, async () => tx);
  return readSyncableDocs({
    getAllKeys: () => corpus.getAllKeys(),
    getItem: (k) => (k === sourceKey ? Promise.resolve(text) : corpus.getItem(k)),
    async setItem() {
      throw Error('read_only');
    },
    async removeItem() {
      throw Error('read_only');
    },
  });
}

export type WorkspaceRestoreRecovery =
  | { outcome: 'idle' }
  | { outcome: 'resumed'; id: string; generation: number; verified: true }
  | {
      outcome: 'aborted';
      id: string;
      generation: number;
      previousGenerationVerified: true;
      digest: string;
      reason: string;
    };

async function activeProjectionDigest(p: RecoveryPort) {
  return p.db.withTransaction(async (tx) => {
    const live = await publishedLibraryText(
      tx,
      { owner: p.owner, kv: p.kv },
      { restoreInspection: true },
    );
    return { generation: live.generation, digest: await sha256Hex(live.text), text: live.text };
  });
}

/**
 * Drop a restore that never published, only after the active generation
 * re-verifies. Does not delete library rows, regenerate a fixture, or clear
 * restore_intent when that proof fails.
 */
export async function abortUnpublishedWorkspaceRestore(p: RecoveryPort, reason: string) {
  rehearsalKind(p.kv);
  const status = await workspaceRestoreStatus(p);
  if (!status.pending) return null;
  if (status.phase === 'documents_pending') return null;
  const active = await control(p.db, p.owner, 'active_generation');
  check(active === String(status.source), 'generation_changed');
  const before = await activeProjectionDigest(p);
  check(before.generation === status.source, 'generation_changed');
  await p.db.withTransaction(async (tx) => {
    const again = await publishedLibraryText(
      tx,
      { owner: p.owner, kv: p.kv },
      { restoreInspection: true },
    );
    check(again.generation === status.source, 'generation_changed');
    check((await sha256Hex(again.text)) === before.digest, 'digest_mismatch');
    check((await control(tx, p.owner, 'active_generation')) === String(status.source), 'generation_changed');
    const published = await control(tx, p.owner, 'active_generation');
    check(published !== String(status.target), 'generation_changed');
    const live = await readPlan(tx, p);
    check(live.id === status.id, 'journal_conflict');
    check(plannedRestoreTarget(live.plan) === status.target, 'generation_changed');
    const owner = await readControl(tx);
    check(owner?.owner === p.owner && !owner.pending && (owner.epoch ?? 0) === live.plan.epoch, 'owner_changed');
    const lock = await control(tx, p.owner, 'restore_lock');
    const journal = await tx.getFirst<{ operation_id: string; detail_json: string }>(
      'SELECT operation_id, detail_json FROM migration_operations WHERE owner_id=? AND target_generation=?',
      [p.owner, status.target],
    );
    if (journal) {
      check((lock || undefined) === journal.operation_id, 'journal_conflict');
      check(JSON.parse(journal.detail_json).previousOperation === live.plan.operation, 'journal_conflict');
    } else {
      check(!lock, 'journal_conflict');
    }
    await setControl(
      tx,
      p.owner,
      'aborted.' + status.id,
      JSON.stringify({
        generation: status.source,
        digest: before.digest,
        reason,
        target: status.target,
        phase: status.phase,
        cursor: status.cursor,
      }),
    );
    const abandonedOperation = journal?.operation_id ?? live.plan.operation;
    await setControl(
      tx,
      p.owner,
      restoreAbandonedKey(status.target, abandonedOperation),
      JSON.stringify({
        intent: status.id,
        source: status.source,
        target: status.target,
        operation: abandonedOperation,
        phase: status.phase,
        cursor: status.cursor,
        digest: before.digest,
        reason,
      }),
    );
    if (lock) await setControl(tx, p.owner, 'restore_lock', '');
    const preparing = await control(tx, p.owner, 'preparing_generation');
    if (preparing === String(status.target)) await setControl(tx, p.owner, 'preparing_generation', '');
    await setControl(tx, p.owner, 'restore_intent', '');
  });
  const after = await activeProjectionDigest(p);
  check(after.digest === before.digest && after.generation === before.generation, 'digest_mismatch');
  const barrierIntent = await control(p.db, p.owner, 'restore_intent');
  check(!barrierIntent, 'restore_pending');
  return {
    outcome: 'aborted' as const,
    id: status.id,
    generation: status.source,
    previousGenerationVerified: true as const,
    digest: before.digest,
    reason,
  };
}

/** A pending restore can still resume after these failures. Keep the intent. */
function resumeMayRetry(reason: string) {
  return /disk_full|document_changed|archive_unavailable|physical_force_close|storage_busy|sqlite_handle_expired|interrupted|score_changed|score_unavailable/.test(
    reason,
  );
}

/**
 * Idempotent recovery for a durable restore_intent.
 * Validated resume first. Abort only when resume cannot safely finish and
 * the active generation still re-verifies. Retryable failures keep the intent.
 */
export async function recoverWorkspaceRestore(p: RecoveryPort): Promise<WorkspaceRestoreRecovery> {
  rehearsalKind(p.kv);
  await p.point?.('sealed', 0);
  const intent = await control(p.db, p.owner, 'restore_intent');
  if (!intent) return { outcome: 'idle' };
  try {
    await p.point?.('before_prepare', 0);
    const resumed = await resumeWorkspaceRestore(p);
    return { outcome: 'resumed', id: resumed.id, generation: resumed.generation, verified: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (resumeMayRetry(reason)) throw error;
    try {
      const aborted = await abortUnpublishedWorkspaceRestore(p, reason);
      if (aborted) return aborted;
    } catch {
      // Proof failed or the target already published. Leave the barrier.
    }
    throw error;
  }
}

// Only this path can resume an admitted multi-document restore. The route
// stays blocked across KV commits, SQL rollback, score commit and cold restart.
export async function resumeWorkspaceRestore(p: RecoveryPort) {
  const { maybeForceCloseAt } = await import('./physicalRehearsal.ts');
  const labKind = rehearsalKind(p.kv);
  let db = p.db;
  const { id, plan, raw, fileText } = await db.withTransaction((tx) => readPlan(tx, p));
  const target = await decode(raw, p.owner),
    before = await decode(fileText, p.owner);
  const next = target.docs,
    old = before.docs;
  check(!target.scoreJournal || p.score, 'score_unavailable');
  await maybeForceCloseAt('before_publish');
  const result = await restorePublishedLibraryFixture(
    { ...p, labKind, reopen: async () => (db = await p.reopen()) },
    raw,
    { ...plan, fileText },
    id,
  );
  const gen = plannedRestoreTarget(plan);
  check(result.generation === String(gen) && result.lock, 'generation_changed');
  await maybeForceCloseAt('after_publish');
  const lock = result.lock;
  const verify = async (tx: Db) => {
    const live = await readPlan(tx, p);
    check(
      live.id === id &&
        (await control(tx, p.owner, 'migration_lock')) === lock &&
        (await control(tx, p.owner, 'active_generation')) === String(gen),
      'generation_changed',
    );
    return publishedDocument(tx, p.owner, gen, lock, plan.workspace);
  };
  await db.withTransaction(async (tx) => {
    const text = await verify(tx);
    const current = await view(tx, p, text);
    const keys = [
      ...new Set([...Object.keys(current), ...Object.keys(old), ...Object.keys(next)]),
    ].filter((k) => k !== sourceKey);
    // A missing value in an old archive must not silently erase a newer document.
    for (const k of keys) {
      const value = current[k] ?? null;
      check(value === (old[k] ?? null) || value === (next[k] ?? null), 'document_changed');
      check(!value || next[k] != null, 'document_removal_requires_resolution');
    }
    keys.sort(
      (a, b) =>
        Number(b === StorageKeys.repertoires.key) - Number(a === StorageKeys.repertoires.key),
    );
    let index = 0;
    for (const key of keys) {
      const value = next[key] ?? null;
      if (
        (current[key] ?? null) === value &&
        !(
          key.startsWith('anychess.repertoire.body.') &&
          next[StorageKeys.repertoires.key] !== current[StorageKeys.repertoires.key]
        )
      )
        continue;
      await guard(tx, p, plan);
      if (isOpeningsCorpusStorageKey(key)) await applyCorpusKvWrite(tx, key, value);
      else {
        check(p.kv.updateItem, 'storage_unavailable');
        await p.kv.updateItem(key, (live) => {
          check(live === (old[key] ?? null) || live === value, 'document_changed');
          return value;
        });
      }
      await p.point?.('document', ++index);
    }
    const { inspectCorpus } = await import('../../storage/runStorageMigrations.ts');
    await inspectCorpus(tx);
    same(await view(tx, p, text), next);
    await guard(tx, p, plan);
  });
  const scores = target.scoreJournal;
  if (scores) {
    check(p.score && before.scoreJournal, 'score_unavailable');
    const live = await buildScoreAttachment(p.owner, await p.score.snapshot(p.owner));
    if (live.digest !== scores.digest) {
      check(live.digest === before.scoreJournal.digest, 'score_changed');
      await p.score.stage(p.owner, id, scores.events);
      await db.withTransaction((tx) => guard(tx, p, plan));
      check(
        (await buildScoreAttachment(p.owner, await p.score.snapshot(p.owner))).digest ===
          live.digest,
        'score_changed',
      );
      await maybeForceCloseAt('before_score_commit');
      await p.score.commit(p.owner, id, undefined, { current: live.digest, staged: scores.digest });
      await maybeForceCloseAt('after_score_commit');
    }
    await p.point?.('score', 0);
  }
  await db.close();
  const closed = db;
  db = await p.reopen();
  check(db !== closed && db.usable !== false, 'integrity');
  await maybeForceCloseAt('before_finalize');
  await db.withTransaction(async (tx) => {
    const text = await verify(tx);
    const { inspectCorpus } = await import('../../storage/runStorageMigrations.ts');
    await inspectCorpus(tx);
    same(await view(tx, p, text), next);
    if (scores)
      check(
        p.score &&
          (await buildScoreAttachment(p.owner, await p.score.snapshot(p.owner))).digest ===
            scores.digest,
        'score_changed',
      );
    await guard(tx, p, plan);
    await setControl(
      tx,
      p.owner,
      'completed.' + id,
      JSON.stringify({ generation: gen, operation: lock }),
    );
    await setControl(tx, p.owner, 'restore_intent', '');
  });
  await p.point?.('finalized', 0);
  await maybeForceCloseAt('after_finalize');
  return { id, generation: gen, verified: true };
}
