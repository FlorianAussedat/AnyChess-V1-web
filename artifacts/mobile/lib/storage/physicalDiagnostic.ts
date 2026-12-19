/**
 * Autonomous physical storage diagnostic.
 * Reads the physical backend only. Never reconstructs documents through a
 * logical adapter, never writes, migrates, repairs, or authorizes cleanup.
 */
import type { KeyValueStorage } from './KeyValueStorage.ts';
import {
  isSharedBlock,
  SHARED_INLINE_LIMIT,
  sharedReferences,
  usesSharedStorage,
} from './sharedDocuments.ts';
import { isSnapshotKey, snapshotReferences } from './snapshotStorage.ts';
import { approximateBytes, type StorageFailure } from './storageDiagnostics.ts';
import { reconstructSharedLogical } from './sharedDocuments.ts';
import { utf8ByteLength } from '../personalBackup/integrity.ts';
import { CLOUD_SESSION_KEY, SYNCABLE_STORAGE_KEYS } from '../cloud/syncableKeys.ts';
import { storageCategoryForKey } from './storageCategories.ts';
import { PREVIEW_ASYNC_STORAGE_CEILING_BYTES } from './storageCauseAnalysis.ts';
import type { PhysicalProbeReport } from './physicalStorageProbe.ts';

export type ObservationStatus =
  | 'measured'
  | 'absent'
  | 'unavailable'
  | 'corrupt'
  | 'api_error'
  | 'timeout'
  | 'budget';

export type DiagnosticError = {
  source: string;
  status: ObservationStatus;
};

export type PhysicalDiagnosticFacts = {
  physicalValueBytes: number | null;
  logicalDocumentBytes: number | null;
  databaseFileBytes: number | null;
  walBytes: number | null;
  shmBytes: number | null;
  journalBytes: number | null;
  openingsDatabaseBytes: number | null;
  openingsWalBytes: number | null;
  scoreDatabaseBytes: number | null;
  scoreWalBytes: number | null;
  freeBytes: number | null;
  pageSize: number | null;
  pageCount: number | null;
  freelistCount: number | null;
  maxPageCount: number | null;
  configuredQuotaBytes: number;
  measuredQuotaBytes: number | null;
  quotaKind: 'configured' | 'measured' | 'unknown';
  keyCount: number | null;
  blockCount: number | null;
  referencedBlockCount: number | null;
  protectedBlockCount: number | null;
  unreferencedCandidateCount: number | null;
  unreferencedCandidateBytes: number | null;
  referencesComplete: boolean;
  concurrentMutation: boolean;
  inventoryComplete: boolean;
  skippedSensitiveRows: number;
  sessionSecretsRead: 0;
  writes: 0;
  cleanupAllowed: false;
};

export type PhysicalHypothesis = {
  code:
    | 'no_recent_failure'
    | 'sqlite_full_quota_pressure'
    | 'sqlite_full_cause_unconfirmed'
    | 'insufficient_evidence'
    | 'concurrent_mutation'
    | 'inventory_incomplete';
  confidence: 'low' | 'medium' | 'high';
};

export type PhysicalCategoryMeasure = {
  category: string;
  bytes: number | null;
  unreadable: boolean;
};

export type PhysicalDiagnosticReport = {
  version: 1;
  readOnly: true;
  status: 'complete' | 'partial' | 'unavailable';
  durationMs: number;
  facts: PhysicalDiagnosticFacts;
  categories: PhysicalCategoryMeasure[];
  scannedRows: number;
  hypotheses: PhysicalHypothesis[];
  errors: DiagnosticError[];
  lastFailure: {
    stage: string;
    kind: string;
    nativeCode: string | null;
  } | null;
  steps: Array<{ phase: string; status: ObservationStatus | 'ok' | 'partial' }>;
};

export type PhysicalDiagnosticOptions = {
  deadlineMs?: number;
  maxRows?: number;
  maxReads?: number;
  maxBytes?: number;
  probe?: () => Promise<PhysicalProbeReport>;
  readLastFailure?: () => StorageFailure | null;
  onPartial?: (report: PhysicalDiagnosticReport) => void;
  onProgress?: (progress: { scannedRows: number; keyCount: number | null }) => void;
  now?: () => number;
};

const DEFAULT_DEADLINE_MS = 8000;
const DEFAULT_MAX_ROWS = 20000;
const DEFAULT_MAX_READS = 40000;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const SHARED_ROOT = '@anychess/shared-documents/1:';

function isSecretKey(key: string): boolean {
  return key === CLOUD_SESSION_KEY;
}

function isBlockKey(key: string): boolean {
  return isSharedBlock(key) || /\.v1\.chunks\.[a-z0-9-]+\.\d+$/.test(key);
}

function referencesFromPhysicalRoot(key: string, raw: string | null): {
  keys: string[];
  uncertain: boolean;
} {
  if (raw == null) return { keys: [], uncertain: false };
  try {
    if (raw.startsWith(SHARED_ROOT)) {
      const keys = sharedReferences(raw);
      if (!keys) return { keys: [], uncertain: true };
      return { keys, uncertain: false };
    }
    if (isSnapshotKey(key) || raw.startsWith('@anychess/snapshot-chunks/1:')) {
      const snap = snapshotReferences(key, raw);
      if (raw.startsWith('@anychess/snapshot-chunks/1:') && !snap) {
        return { keys: [], uncertain: true };
      }
      return { keys: snap?.keys ?? [], uncertain: false };
    }
    if (usesSharedStorage(key) && raw.startsWith('@')) {
      return { keys: [], uncertain: true };
    }
    return { keys: [], uncertain: false };
  } catch {
    return { keys: [], uncertain: true };
  }
}

class Budget {
  reads = 0;
  rows = 0;
  bytes = 0;
  maxReads: number;
  maxRows: number;
  maxBytes: number;
  constructor(maxReads: number, maxRows: number, maxBytes: number) {
    this.maxReads = maxReads;
    this.maxRows = maxRows;
    this.maxBytes = maxBytes;
  }
  takeRead(extraBytes = 0): boolean {
    if (this.reads + 1 > this.maxReads) return false;
    if (this.bytes + extraBytes > this.maxBytes) return false;
    this.reads += 1;
    this.bytes += extraBytes;
    return true;
  }
  takeRow(): boolean {
    if (this.rows + 1 > this.maxRows) return false;
    this.rows += 1;
    return true;
  }
}

async function settle<T>(
  work: Promise<T>,
  deadlineAt: number,
  now: () => number,
  generation: { current: number },
  expected: number,
): Promise<{ ok: true; value: T } | { ok: false; status: 'timeout' | 'late' }> {
  const remaining = Math.max(0, deadlineAt - now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      work.then((value) => ({ kind: 'value' as const, value })),
      new Promise<{ kind: 'timeout' }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), remaining);
      }),
    ]);
    if (generation.current !== expected) return { ok: false, status: 'late' };
    if (result.kind === 'timeout') return { ok: false, status: 'timeout' };
    if (now() > deadlineAt) return { ok: false, status: 'late' };
    return { ok: true, value: result.value };
  } catch {
    if (generation.current !== expected) return { ok: false, status: 'late' };
    throw new Error('api_error');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function emptyFacts(): PhysicalDiagnosticFacts {
  return {
    physicalValueBytes: null,
    logicalDocumentBytes: null,
    databaseFileBytes: null,
    walBytes: null,
    shmBytes: null,
    journalBytes: null,
    openingsDatabaseBytes: null,
    openingsWalBytes: null,
    scoreDatabaseBytes: null,
    scoreWalBytes: null,
    freeBytes: null,
    pageSize: null,
    pageCount: null,
    freelistCount: null,
    maxPageCount: null,
    configuredQuotaBytes: PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
    measuredQuotaBytes: null,
    quotaKind: 'configured',
    keyCount: null,
    blockCount: null,
    referencedBlockCount: null,
    protectedBlockCount: null,
    unreferencedCandidateCount: null,
    unreferencedCandidateBytes: null,
    referencesComplete: false,
    concurrentMutation: false,
    inventoryComplete: false,
    skippedSensitiveRows: 0,
    sessionSecretsRead: 0,
    writes: 0,
    cleanupAllowed: false,
  };
}

function sumMeasured(values: Array<number | undefined>): number | null {
  const present = values.filter((value): value is number => typeof value === 'number');
  if (!present.length) return null;
  return present.reduce((sum, value) => sum + value, 0);
}

function applyProbe(facts: PhysicalDiagnosticFacts, probe: PhysicalProbeReport): void {
  facts.freeBytes = probe.freeBytes;
  facts.configuredQuotaBytes = probe.configuredQuotaBytes;
  facts.measuredQuotaBytes = probe.measuredQuotaBytes;
  facts.quotaKind = probe.quotaKind;
  const primary =
    probe.asyncStorage.find((db) => db.file.status === 'measured') ?? null;
  if (primary) {
    facts.databaseFileBytes = primary.file.bytes ?? null;
    facts.walBytes = primary.wal.bytes ?? (primary.wal.status === 'absent' ? 0 : null);
    facts.shmBytes = primary.shm.bytes ?? (primary.shm.status === 'absent' ? 0 : null);
    facts.journalBytes =
      primary.journal.bytes ?? (primary.journal.status === 'absent' ? 0 : null);
    if (primary.header.status === 'measured') {
      facts.pageSize = primary.header.pageSize ?? null;
      facts.pageCount = primary.header.pageCount ?? null;
      facts.freelistCount = primary.header.freelistCount ?? null;
      facts.maxPageCount = primary.header.maxPageCount;
    }
  }
  const openings = probe.expoSqlite.filter((db) => db.name === 'anychess_openings_v1.db');
  const scores = probe.expoSqlite.filter((db) => db.name.startsWith('anychess-opening-score-'));
  facts.openingsDatabaseBytes = sumMeasured(
    openings.map((db) => (db.file.status === 'measured' ? db.file.bytes : undefined)),
  );
  facts.openingsWalBytes = sumMeasured(
    openings
      .filter((db) => db.file.status === 'measured')
      .map((db) =>
        db.wal.status === 'measured' ? db.wal.bytes : db.wal.status === 'absent' ? 0 : undefined,
      ),
  );
  facts.scoreDatabaseBytes = sumMeasured(
    scores.map((db) => (db.file.status === 'measured' ? db.file.bytes : undefined)),
  );
  facts.scoreWalBytes = sumMeasured(
    scores
      .filter((db) => db.file.status === 'measured')
      .map((db) =>
        db.wal.status === 'measured' ? db.wal.bytes : db.wal.status === 'absent' ? 0 : undefined,
      ),
  );
}

function looksReconstructed(key: string, raw: string | null): boolean {
  if (raw == null || !usesSharedStorage(key)) return false;
  if (
    raw.startsWith(SHARED_ROOT) ||
    raw.startsWith('@anychess/snapshot-chunks/1:') ||
    raw.startsWith('@literal/1:') ||
    raw.startsWith('@deflate/1:')
  ) {
    return false;
  }
  return raw.length >= SHARED_INLINE_LIMIT;
}

function hypothesesAfterErrors(input: {
  facts: PhysicalDiagnosticFacts;
  errors: DiagnosticError[];
  lastFailure: PhysicalDiagnosticReport['lastFailure'];
}): PhysicalHypothesis[] {
  const out: PhysicalHypothesis[] = [];
  if (input.facts.concurrentMutation) {
    out.push({ code: 'concurrent_mutation', confidence: 'high' });
  }
  if (!input.facts.inventoryComplete || input.errors.length > 0) {
    out.push({ code: 'inventory_incomplete', confidence: 'high' });
  }
  const failure = input.lastFailure;
  if (!failure) {
    out.push({
      code: input.errors.length || !input.facts.inventoryComplete
        ? 'insufficient_evidence'
        : 'no_recent_failure',
      confidence: input.facts.inventoryComplete && input.errors.length === 0 ? 'medium' : 'low',
    });
    return out;
  }
  if (failure.kind === 'local_quota' || failure.nativeCode === 'SQLITE_FULL') {
    // DB+WAL+SHM against the configured ceiling does not prove the writer hit SQLITE_FULL.
    out.push({ code: 'sqlite_full_cause_unconfirmed', confidence: 'low' });
    return out;
  }
  out.push({ code: 'insufficient_evidence', confidence: 'low' });
  return out;
}

export async function runPhysicalDiagnostic(
  storage: KeyValueStorage,
  options: PhysicalDiagnosticOptions = {},
): Promise<PhysicalDiagnosticReport> {
  const now = options.now ?? Date.now;
  const started = now();
  const deadlineAt = started + (options.deadlineMs ?? DEFAULT_DEADLINE_MS);
  const generation = { current: 1 };
  const budget = new Budget(
    options.maxReads ?? DEFAULT_MAX_READS,
    options.maxRows ?? DEFAULT_MAX_ROWS,
    options.maxBytes ?? DEFAULT_MAX_BYTES,
  );
  const errors: DiagnosticError[] = [];
  const steps: PhysicalDiagnosticReport['steps'] = [];
  const facts = emptyFacts();
  const reconstructing = typeof storage.diagnoseStorage === 'function';
  if (reconstructing) {
    errors.push({ source: 'inventory', status: 'unavailable' });
    facts.inventoryComplete = false;
    facts.referencesComplete = false;
    steps.push({ phase: 'inventory', status: 'unavailable' });
  }
  const values = new Map<string, string | null>();
  const unreadableKeys = new Set<string>();
  const referenced = new Set<string>();
  let uncertain = false;
  let keys: string[] = [];
  let scannedRows = 0;

  const measureCategories = (): PhysicalCategoryMeasure[] =>
    SYNCABLE_STORAGE_KEYS.map((key) => {
      const category = storageCategoryForKey(key) ?? 'unmapped';
      if (unreadableKeys.has(key)) return { category, bytes: null, unreadable: true };
      if (!values.has(key)) return { category, bytes: null, unreadable: false };
      const raw = values.get(key) ?? null;
      if (raw == null) return { category, bytes: 0, unreadable: false };
      if (raw.startsWith(SHARED_ROOT) || isSnapshotKey(key)) {
        const refs = referencesFromPhysicalRoot(key, raw);
        if (refs.uncertain) return { category, bytes: null, unreadable: true };
        let bytes = 0;
        for (const part of refs.keys) {
          const chunk = values.get(part);
          if (chunk == null) return { category, bytes: null, unreadable: true };
          bytes += chunk.length;
        }
        return { category, bytes: refs.keys.length ? bytes : raw.length, unreadable: false };
      }
      return { category, bytes: raw.length, unreadable: false };
    });

  const publish = (status: PhysicalDiagnosticReport['status']) => {
    const report: PhysicalDiagnosticReport = {
      version: 1,
      readOnly: true,
      status,
      durationMs: now() - started,
      facts: { ...facts },
      categories: measureCategories(),
      scannedRows,
      hypotheses: [],
      errors: [...errors],
      lastFailure: null,
      steps: [...steps],
    };
    options.onPartial?.(report);
    return report;
  };

  const fail = (source: string, status: ObservationStatus) => {
    errors.push({ source, status });
  };

  if (reconstructing) {
    steps.push({ phase: 'enumerate', status: 'unavailable' });
  } else if (typeof storage.getAllKeys !== 'function') {
    fail('enumerate', 'unavailable');
    steps.push({ phase: 'enumerate', status: 'unavailable' });
  } else {
    try {
      const listed = await settle(
        Promise.resolve(storage.getAllKeys()),
        deadlineAt,
        now,
        generation,
        1,
      );
      if (!listed.ok) {
        fail('enumerate', 'timeout');
        steps.push({ phase: 'enumerate', status: 'timeout' });
      } else {
        keys = [...listed.value];
        facts.keyCount = keys.length;
        steps.push({ phase: 'enumerate', status: 'ok' });
      }
    } catch {
      fail('enumerate', 'api_error');
      steps.push({ phase: 'enumerate', status: 'api_error' });
    }
  }
  publish('partial');

  let physicalBytes = 0;
  let measuredValues = 0;
  for (const key of reconstructing ? [] : keys) {
    if (now() >= deadlineAt) {
      fail('read', 'timeout');
      break;
    }
    if (!budget.takeRow()) {
      fail('rows', 'budget');
      break;
    }
    if (isSecretKey(key)) {
      facts.skippedSensitiveRows += 1;
      continue;
    }
    if (!budget.takeRead()) {
      fail('reads', 'budget');
      break;
    }
    try {
      const read = await settle(
        storage.getItem(key),
        deadlineAt,
        now,
        generation,
        1,
      );
      if (!read.ok) {
        fail('read', 'timeout');
        uncertain = true;
        break;
      }
      const raw = read.value;
      if (raw == null) {
        fail('read', 'unavailable');
        uncertain = true;
        break;
      }
      if (looksReconstructed(key, raw)) {
        fail('inventory', 'unavailable');
        uncertain = true;
        break;
      }
      values.set(key, raw);
      if (raw != null) {
        const size = approximateBytes(raw);
        if (!budget.takeRead(size)) {
          // The value was already read; count bytes even if the byte budget trips.
          physicalBytes += size;
          measuredValues += 1;
          fail('bytes', 'budget');
          break;
        }
        budget.reads -= 1;
        physicalBytes += size;
      }
      measuredValues += 1;
      if (usesSharedStorage(key) || (raw != null && (raw.startsWith(SHARED_ROOT) || raw.startsWith('@anychess/snapshot-chunks/1:')))) {
        const refs = referencesFromPhysicalRoot(key, raw);
        if (refs.uncertain) uncertain = true;
        for (const part of refs.keys) referenced.add(part);
      }
    } catch {
      fail('read', 'api_error');
      unreadableKeys.add(key);
      uncertain = true;
    }
    scannedRows += 1;
    options.onProgress?.({ scannedRows, keyCount: facts.keyCount });
    if (scannedRows % 250 === 0) publish('partial');
  }
  if (measuredValues > 0 || facts.keyCount === 0) facts.physicalValueBytes = physicalBytes;
  steps.push({
    phase: 'values',
    status: errors.some((error) => error.source === 'read' || error.source === 'bytes' || error.source === 'rows')
      ? 'partial'
      : 'ok',
  });
  publish('partial');

  const blocks = keys.filter(isBlockKey);
  facts.blockCount = facts.keyCount == null ? null : blocks.length;
  facts.referencedBlockCount = referenced.size;

  let mutated = false;
  if (!reconstructing && typeof storage.getAllKeys === 'function' && facts.keyCount != null) {
    try {
      const again = await settle(
        Promise.resolve(storage.getAllKeys()),
        deadlineAt,
        now,
        generation,
        1,
      );
      if (!again.ok) {
        fail('stability', 'timeout');
        mutated = true;
      } else {
        const after = new Set(again.value);
        if (after.size !== keys.length || keys.some((key) => !after.has(key))) mutated = true;
        for (const [key, raw] of values) {
          if (isSecretKey(key)) continue;
          if (now() >= deadlineAt) {
            fail('stability', 'timeout');
            mutated = true;
            break;
          }
          try {
            const read = await settle(storage.getItem(key), deadlineAt, now, generation, 1);
            if (!read.ok || read.value !== raw) mutated = true;
          } catch {
            mutated = true;
            fail('stability', 'api_error');
          }
        }
      }
    } catch {
      mutated = true;
      fail('stability', 'api_error');
    }
  }
  facts.concurrentMutation = mutated;
  if (mutated) fail('stability', 'unavailable');

  const missingReference = [...referenced].some((key) => values.get(key) == null);
  if (missingReference) uncertain = true;
  const inventoryComplete =
    !reconstructing &&
    facts.keyCount != null &&
    !errors.some((error) =>
      ['inventory', 'enumerate', 'read', 'rows', 'reads', 'bytes', 'stability'].includes(
        error.source,
      ),
    ) &&
    !uncertain &&
    !mutated;
  facts.inventoryComplete = inventoryComplete;
  facts.referencesComplete = inventoryComplete;

  if (!inventoryComplete) {
    facts.protectedBlockCount = blocks.length;
    facts.unreferencedCandidateCount = null;
    facts.unreferencedCandidateBytes = null;
  } else {
    const candidates = blocks.filter((key) => !referenced.has(key));
    facts.protectedBlockCount = blocks.length - candidates.length;
    facts.unreferencedCandidateCount = candidates.length;
    facts.unreferencedCandidateBytes = candidates.reduce(
      (sum, key) => sum + approximateBytes(values.get(key) ?? ''),
      0,
    );
  }
  steps.push({ phase: 'references', status: inventoryComplete ? 'ok' : 'partial' });
  publish('partial');

  // Logical size is computed from the same physical backend, never from a
  // reconstructing adapter, and only after references have been recorded.
  if (inventoryComplete) {
    let logical = 0;
    let logicalOk = true;
    for (const key of keys) {
      if (!usesSharedStorage(key)) continue;
      const raw = values.get(key);
      if (raw == null) continue;
      if (raw.startsWith(SHARED_ROOT) || isSnapshotKey(key)) {
        const refs = referencesFromPhysicalRoot(key, raw);
        if (refs.uncertain) {
          logicalOk = false;
          break;
        }
        for (const part of refs.keys) {
          if (values.get(part) == null) {
            logicalOk = false;
            break;
          }
        }
        if (!logicalOk) break;
        try {
          const logicalText = isSnapshotKey(key)
            ? refs.keys.map((part) => values.get(part) ?? '').join('')
            : reconstructSharedLogical(raw, (part) => values.get(part));
          if (logicalText == null) {
            logicalOk = false;
            break;
          }
          logical += utf8ByteLength(logicalText);
        } catch {
          logicalOk = false;
          break;
        }
      } else {
        logical += utf8ByteLength(raw);
      }
    }
    facts.logicalDocumentBytes = logicalOk ? logical : null;
  }
  steps.push({
    phase: 'logical',
    status: facts.logicalDocumentBytes == null ? 'unavailable' : 'ok',
  });

  if (options.probe) {
    try {
      const probeDeadline = now() + (options.deadlineMs ?? DEFAULT_DEADLINE_MS);
      const probed = await settle(
        options.probe(),
        probeDeadline,
        now,
        generation,
        1,
      );
      if (!probed.ok) {
        fail('probe', 'timeout');
        steps.push({ phase: 'probe', status: 'timeout' });
      } else {
        applyProbe(facts, probed.value);
        for (const error of probed.value.errors) {
          fail(error.source, error.status);
        }
        steps.push({
          phase: 'probe',
          status: probed.value.status === 'measured' ? 'ok' : 'partial',
        });
      }
    } catch {
      fail('probe', 'api_error');
      steps.push({ phase: 'probe', status: 'api_error' });
    }
  } else {
    fail('probe', 'unavailable');
    steps.push({ phase: 'probe', status: 'unavailable' });
  }
  publish('partial');

  generation.current += 1;

  let lastFailure: PhysicalDiagnosticReport['lastFailure'] = null;
  try {
    const recorded = options.readLastFailure?.() ?? null;
    if (recorded) {
      lastFailure = {
        stage: recorded.stage,
        kind: recorded.kind,
        nativeCode:
          'nativeCode' in recorded && typeof (recorded as { nativeCode?: unknown }).nativeCode === 'string'
            ? ((recorded as { nativeCode?: string }).nativeCode ?? null)
            : null,
      };
    }
  } catch {
    fail('lastFailure', 'api_error');
  }

  const hypotheses = hypothesesAfterErrors({ facts, errors, lastFailure });
  const unavailable =
    facts.keyCount == null &&
    facts.physicalValueBytes == null &&
    facts.databaseFileBytes == null;
  const complete =
    facts.inventoryComplete &&
    errors.length === 0 &&
    facts.databaseFileBytes != null &&
    !facts.concurrentMutation;
  const report: PhysicalDiagnosticReport = {
    version: 1,
    readOnly: true,
    status: unavailable ? 'unavailable' : complete ? 'complete' : 'partial',
    durationMs: now() - started,
    facts,
    categories: measureCategories(),
    scannedRows,
    hypotheses,
    errors,
    lastFailure,
    steps,
  };
  options.onPartial?.(report);
  return report;
}

export function physicalDatabaseBytes(probe: PhysicalProbeReport): number | null {
  return sumMeasured(
    probe.asyncStorage
      .filter((db) => db.file.status === 'measured')
      .map((db) => db.file.bytes),
  );
}
