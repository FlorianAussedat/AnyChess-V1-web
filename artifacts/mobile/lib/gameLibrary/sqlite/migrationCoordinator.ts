import { reserveLibrary } from './legacyAccess.ts';
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { batch, lengthOf, verifyRows, type Counters } from './migrationRows.ts';
import {
  buildMigrationOperationId,
  buildMigrationPublishDecision,
  emptyMigrationCounters,
} from './migrationContract.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { sha256Hex } from './fingerprints.ts';
import { identity, safeFailure, source } from './migrationSource.ts';
import {
  assertMigrationDiskBudget,
  estimateMigrationResources,
  sampleProcessMemory,
} from './migrationResources.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { getActivePerfProbe } from '../../storageLab/perfProbe.ts';

export type Point =
  | 'before_prepare'
  | 'prepared'
  | 'inside_batch'
  | 'before_commit'
  | 'after_commit'
  | 'closed'
  | 'validating'
  | 'before_publish'
  | 'publishing'
  | 'published';

/** Where the synthetic migration is allowed to run. Never opens for distributed clients. */
export type MigrationLabKind = 'node' | 'android_storage_lab';

/** Lab-only failure capture — never exported by distributed product clients. */
export type LabFailureCapture = {
  phase: Point | 'inspect' | 'source' | 'unknown';
  functionName: string;
  cursor: number;
  operationId: string;
  elapsedMs: number;
  originalName: string;
  originalMessage: string;
  stack: string | null;
  /** Storage Lab connection id when available (vc11). */
  connectionId?: string | null;
};

type Port = {
  db: Db;
  kv: KeyValueStorage;
  owner: string;
  reopen: () => Promise<Db>;
  point?: (stage: Point, cursor: number) => Promise<void>;
  /** Injectable free-space probe (bytes). When set, refuse if below estimate. */
  freeBytes?: number | (() => number | Promise<number>);
  /**
   * `node` (default): MemoryKV + Node + fixture seal (existing 02C harness).
   * `android_storage_lab`: EXPO_PUBLIC_APP_CLIENT=storagelab + fixture seal only.
   * Distributed app/preview/dev clients always fail synthetic_only.
   */
  labKind?: MigrationLabKind;
  /**
   * Storage Lab only: capture the technical exception before `safeFailure`
   * maps it to a protective business code. Product clients must omit this.
   */
  labCapture?: (info: LabFailureCapture) => void;
};
type Journal = {
  operation_id: string;
  owner_id: string;
  source_revision: string;
  target_generation: number;
  state: string;
  progress_cursor: string;
  counters_json: string;
  digests_json: string;
  detail_json: string;
};
async function meta(tx: Db, owner: string, key: string) {
  return (
    (
      await tx.getFirst<{ value: string }>(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        [owner, key],
      )
    )?.value ?? null
  );
}
async function put(tx: Db, owner: string, key: string, value: string, generation = 0) {
  await tx.run(
    'INSERT INTO game_library_meta VALUES(?,?,?,?) ON CONFLICT(workspace_id,generation,key) DO UPDATE SET value=excluded.value',
    [owner, generation, key, value],
  );
}
const journal = (db: Db, id: string) =>
  db.getFirst<Journal>('SELECT * FROM migration_operations WHERE operation_id=?', [id]);

export async function libraryRoute(tx: Db, owner: string) {
  const control = await readControl(tx);
  check(control && control.owner === owner && !control.pending, 'owner_changed');
  const epoch = control.epoch ?? 0;
  const generation = await meta(tx, owner, 'active_generation');
  const backend = await meta(tx, owner, 'active_backend');
  const lock = await meta(tx, owner, 'migration_lock');
  const published = await tx.getFirst<{ operation_id: string; target_generation: number }>(
    "SELECT operation_id,target_generation FROM migration_operations WHERE owner_id=? AND state='published'",
    [owner],
  );
  if (backend === 'sqlite_v1') {
    check(published, 'backend_invalid');
    const j = await journal(tx, published.operation_id);
    check(
      j &&
        j.operation_id ===
          (await buildMigrationOperationId(owner, j.source_revision, j.target_generation)),
      'backend_invalid',
    );
    const digests = JSON.parse(j.digests_json);
    check(
      digests.sourceDocumentSha256 === j.source_revision &&
        /^[a-f0-9]{64}$/.test(digests.targetGenerationSha256),
      'backend_invalid',
    );
    check(
      (await meta(tx, owner, 'publication_proof')) === digests.targetGenerationSha256,
      'backend_invalid',
    );
    check(
      published &&
        lock === published.operation_id &&
        generation === String(published.target_generation),
      'backend_invalid',
    );
  } else
    check(
      !published &&
        !(await meta(tx, owner, 'publication_proof')) &&
        (backend === null || backend === 'async_v1'),
      'backend_invalid',
    );
  return { backend: backend ?? 'async_v1', generation, epoch, lock };
}

// Only wired from the Node fixture harness. No app lifecycle or default DB provider.
function anonymizeLabMessage(error: unknown): {
  originalName: string;
  originalMessage: string;
  stack: string | null;
} {
  const name = error instanceof Error ? error.name : typeof error;
  let message = error instanceof Error ? error.message : String(error);
  // Strip likely personal payloads while keeping technical tokens.
  message = message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '[redacted-uuid]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-jwt]');
  let stack: string | null = error instanceof Error && error.stack ? error.stack : null;
  if (stack) {
    stack = stack
      .split('\n')
      .slice(0, 12)
      .map((line) =>
        line
          .replace(/\/Users\/[^:\s]+/g, '[path]')
          .replace(/\/home\/[^:\s]+/g, '[path]')
          .replace(/[A-Z]:\\[^:\s]+/gi, '[path]'),
      )
      .join('\n');
  }
  // Keep a long technical message for lab diagnostics (vc10+ asked for no truncation on device).
  return { originalName: name, originalMessage: message.slice(0, 4000), stack };
}

export async function migrateSynthetic(port: Port) {
  let db = port.db;
  const { owner, kv } = port;
  let operation = '',
    cursor = 0;
  let lastPhase: LabFailureCapture['phase'] = 'unknown';
  let lastFunction = 'migrateSynthetic';
  const startedMs = Date.now();
  const point = async (stage: Point) => {
    lastPhase = stage;
    await port.point?.(stage, cursor);
  };
  const labKind: MigrationLabKind = port.labKind ?? 'node';
  const inspect = async (tx: Db) => {
    lastPhase = 'inspect';
    lastFunction = 'inspect';
    const fixture =
      (
        await tx.getFirst<{ value: string }>("SELECT value FROM meta WHERE key='fixture.02c'")
      )?.value === 'isolated';
    if (labKind === 'node') {
      check(
        kv instanceof MemoryKeyValueStorage &&
          typeof process !== 'undefined' &&
          process.release?.name === 'node' &&
          fixture,
        'synthetic_only',
      );
    } else if (labKind === 'android_storage_lab') {
      // Storage Lab only — never grant this path to app/preview/dev.
      check(isStorageLabRuntime() && fixture, 'synthetic_only');
    } else {
      check(false, 'synthetic_only');
    }
    const row = await tx.getFirst<{ n: number }>(
      "SELECT count(*) n FROM meta WHERE (key='engine' AND value='sqlite_v1') OR (key='library.schema' AND value='1') OR (key='library.active_backend' AND value='async_v1')",
    );
    check(
      row?.n === 3 &&
        (await tx.getFirst('PRAGMA user_version'))?.user_version === 0 &&
        (await tx.getFirst('PRAGMA foreign_keys'))?.foreign_keys === 1,
      'schema',
    );
    const route = await libraryRoute(tx, owner);
    const remote = await identity(kv, owner);
    return { ...route, remote };
  };
  try {
    const initial = await db.withTransaction(inspect);
    if (initial.backend === 'sqlite_v1') return initial;
    const active = Number(initial.generation ?? 0);
    check(
      Number.isSafeInteger(active) &&
        active >= 0 &&
        (!initial.generation || (String(active) === initial.generation && active > 0)),
      'generation_changed',
    );
    const target = active + 1;
    check(Number.isSafeInteger(target), 'generation_changed');
    const scope: [string, number] = [owner, target];
    const beforeDecode = sampleProcessMemory();
    lastPhase = 'source';
    lastFunction = 'source';
    const { digest, lib, proof, sourceUtf16Units, sourceUtf8Bytes } = await source(kv);
    const afterDecode = sampleProcessMemory();
    check(lib);
    const resources = estimateMigrationResources({
      sourceUtf16Units,
      sourceUtf8Bytes,
    });
    const free =
      typeof port.freeBytes === 'function' ? await port.freeBytes() : port.freeBytes;
    assertMigrationDiskBudget(resources, free);
    const id = await buildMigrationOperationId(owner, digest, target);
    // decodeMemory is volatile across resumes; pin the first sample into the journal
    // and reuse that exact detail_json so idempotent restarts stay conflict-free.
    let detail = JSON.stringify({
      protocol: '02C',
      proof,
      epoch: initial.epoch,
      active,
      remote: await sha256Hex(initial.remote ?? ''),
      resources,
      decodeMemory:
        beforeDecode && afterDecode
          ? {
              rssDelta: afterDecode.rss - beforeDecode.rss,
              heapDelta: afterDecode.heapUsed - beforeDecode.heapUsed,
            }
          : null,
    });
    const guard = async (tx: Db) => {
      const live = await inspect(tx);
      check(live.epoch === initial.epoch && live.remote === initial.remote, 'owner_changed');
      check(
        live.backend === initial.backend && live.generation === initial.generation,
        'generation_changed',
      );
      return live;
    };
    await point('before_prepare');
    {
      const probe = getActivePerfProbe();
      const prepareTx = () => reserveLibrary(async () => {
        await db.withTransaction(async (tx) => {
          // A legacy writer may have completed after the first source read.
          await source(kv, proof);
          const live = await guard(tx);
          if (live.lock) {
            check(live.lock === id, 'modified_during_copy');
            const existing = await journal(tx, id);
            check(existing && existing.detail_json, 'journal_conflict');
            let sealed: {
              protocol?: string;
              proof?: string;
              epoch?: number;
              active?: number;
              remote?: string;
            };
            try {
              sealed = JSON.parse(existing.detail_json);
            } catch {
              check(false, 'journal_conflict');
              return;
            }
            // Owner/epoch churn (A→B→A) or a rewritten source must not resume a
            // journal sealed against a different control plane / document proof.
            check(
              sealed.protocol === '02C' &&
                sealed.proof === proof &&
                sealed.epoch === live.epoch &&
                sealed.active === active &&
                sealed.remote === (await sha256Hex(live.remote ?? '')),
              'journal_conflict',
            );
            detail = existing.detail_json;
            return;
          }
          check(!(await meta(tx, owner, 'preparing_generation')), 'journal_conflict');
          for (const table of ['games', 'game_folders', 'game_library_meta', 'game_deleted_entities']) {
            check(
              !(await tx.getFirst(
                'SELECT 1 FROM ' + table + ' WHERE workspace_id=? AND generation=? LIMIT 1',
                scope,
              )),
              'journal_conflict',
            );
          }
          check(
            !(await tx.getFirst(
              'SELECT 1 FROM migration_operations WHERE owner_id=? AND target_generation=?',
              scope,
            )),
            'journal_conflict',
          );
          const now = Date.now();
          await tx.run("INSERT INTO migration_operations VALUES(?,?,?,?,'prepared','0',?,?,?,?,?)", [
            id,
            owner,
            digest,
            target,
            JSON.stringify(emptyMigrationCounters()),
            JSON.stringify({ sourceDocumentSha256: digest }),
            now,
            now,
            detail,
          ]);
          await put(tx, owner, 'migration_lock', id);
          await put(tx, owner, 'preparing_generation', String(target));
        });
      });
      if (probe) {
        await probe.span('sqlite_tx', () => probe.span('journal', prepareTx));
      } else {
        await prepareTx();
      }
    }
    operation = id;
    const load = async (tx: Db) => {
      const live = await guard(tx);
      const j = await journal(tx, id);
      check(
        live.lock === id &&
          (await meta(tx, owner, 'preparing_generation')) === String(target) &&
          j &&
          j.owner_id === owner &&
          j.target_generation === target &&
          j.source_revision === digest &&
          j.detail_json === detail,
        'journal_conflict',
      );
      const counts: Counters = JSON.parse(j.counters_json);
      const proofs = JSON.parse(j.digests_json);
      check(proofs.sourceDocumentSha256 === digest, 'digest_mismatch');
      return { j, counts, proofs };
    };
    await point('prepared');
    for (;;) {
      const probe = getActivePerfProbe();
      const copyTx = () =>
        db.withTransaction(async (tx) => {
          const { j, counts, proofs } = await load(tx);
          cursor = Number(j.progress_cursor);
          check(
            Number.isSafeInteger(cursor) &&
              String(cursor) === j.progress_cursor &&
              cursor >= 0 &&
              cursor <= lengthOf(lib),
            'journal_conflict',
          );
          if (j.state === 'validating') {
            check(cursor === lengthOf(lib), 'journal_conflict');
            return true;
          }
          check(j.state === 'copying' || (j.state === 'prepared' && !cursor), 'journal_conflict');
          await point('inside_batch');
          const page = await batch(tx, scope, lib, cursor, counts, false);
          const chain = await sha256Hex((proofs.targetGenerationSha256 ?? '') + page.digest);
          const journalUpdate = async () => {
            await put(tx, owner, 'batch.' + cursor, page.digest, target);
            const final = page.end === lengthOf(lib);
            await tx.run(
              'UPDATE migration_operations SET state=?,progress_cursor=?,counters_json=?,digests_json=?,updated_at=? WHERE operation_id=?',
              [
                final ? 'validating' : 'copying',
                String(page.end),
                JSON.stringify(counts),
                JSON.stringify({
                  ...proofs,
                  targetGenerationSha256: chain,
                  lastBatchSha256: page.digest,
                }),
                Date.now(),
                id,
              ],
            );
            return final;
          };
          const final = probe ? await probe.span('journal', journalUpdate) : await journalUpdate();
          cursor = page.end;
          await point('before_commit');
          await guard(tx);
          return final;
        });
      const done = probe ? await probe.span('sqlite_tx', copyTx) : await copyTx();
      await point('after_commit');
      if (done) break;
    }
    {
      const probe = getActivePerfProbe();
      const closeReopen = async () => {
        const closedHandle = db;
        await db.close();
        await point('closed');
        lastFunction = 'reopen';
        db = await port.reopen();
        check(db !== closedHandle && db.usable !== false, 'integrity');
      };
      if (probe) await probe.span('close_reopen', closeReopen);
      else await closeReopen();
    }
    await point('validating');
    {
      const probe = getActivePerfProbe();
      const validatePublish = () =>
        db.withTransaction(async (tx) => {
          const { j, counts, proofs } = await load(tx);
          check(
            j.state === 'validating' && j.progress_cursor === String(lengthOf(lib)),
            'journal_conflict',
          );
          const verified = await verifyRows(
            tx,
            scope,
            lib,
            counts,
            proofs.targetGenerationSha256,
            proofs.lastBatchSha256,
          );
          const decision = buildMigrationPublishDecision({
            operationId: id,
            ownerId: owner,
            targetGeneration: target,
            sourceDocumentSha256: digest,
            targetGenerationSha256: verified,
          });
          await point('before_publish');
          check(
            j.state === decision.expectedJournalState &&
              proofs.targetGenerationSha256 === decision.requiredDigests.targetGenerationSha256,
            'digest_mismatch',
          );
          const publishBody = async () => {
            await put(tx, owner, 'publication_proof', verified);
            await put(tx, owner, 'active_generation', String(decision.targetGeneration));
            await put(tx, owner, 'active_backend', 'sqlite_v1');
            await put(tx, owner, 'preparing_generation', '');
            await tx.run(
              "UPDATE migration_operations SET state='published',updated_at=? WHERE operation_id=? AND owner_id=? AND state='validating' AND source_revision=? AND target_generation=?",
              [
                Date.now(),
                decision.operationId,
                decision.ownerId,
                decision.requiredDigests.sourceDocumentSha256,
                target,
              ],
            );
            await point('publishing');
            await source(kv, proof);
            const final = await inspect(tx);
            check(
              final.epoch === initial.epoch &&
                final.remote === initial.remote &&
                final.backend === 'sqlite_v1' &&
                final.lock === id &&
                final.generation === String(target),
              'generation_changed',
            );
          };
          if (probe) await probe.span('publish', publishBody);
          else await publishBody();
        });
      if (probe) await probe.span('sqlite_tx', validatePublish);
      else await validatePublish();
    }
    await point('published');
    return await db.withTransaction(inspect);
  } catch (error) {
    if (port.labCapture) {
      const anon = anonymizeLabMessage(error);
      port.labCapture({
        phase: lastPhase,
        functionName: lastFunction,
        cursor,
        operationId: operation,
        elapsedMs: Date.now() - startedMs,
        ...anon,
      });
    }
    const code = safeFailure(error);
    if (operation && db.usable !== false)
      await db
        .withTransaction(async (tx) => {
          const current = await journal(tx, operation);
          if (current && current.state !== 'published' && current.owner_id === owner)
            await put(tx, owner, 'error.' + operation, code);
        })
        .catch(() => {});
    throw Error(code);
  }
}
