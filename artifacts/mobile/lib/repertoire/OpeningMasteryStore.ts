/**
 * Sidecar persistence for opening-line Review history.
 *
 * Keyed by `${fileId}:${ContinueLinePath.id}` so PGN text is never rewritten
 * just to attach mastery. Missing keys = never reviewed = À travailler.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import {
  appendRevisionResult,
  isOpeningLineMastered,
  lastFiveRevisionResults,
  openingLineKey,
  type OpeningRevisionResult,
} from './openingMastery.ts';

const KEY = StorageKeys.openingLineMastery.key;

/** Durable multi-device attempt identity (Lot 10 sync). */
export type OpeningMasteryAttemptLedgerEntry = {
  id: string;
  result: OpeningRevisionResult;
  atIso: string;
};

export type OpeningLineMasteryRecord = {
  recent: OpeningRevisionResult[];
  totalAttempts: number;
  totalSuccesses: number;
  lastRevisionAt: string;
  /** Optional durable attempts — required for correct multi-device merge. */
  attemptLedger?: OpeningMasteryAttemptLedgerEntry[];
};

export type OpeningRetiredMasteryRecord = OpeningLineMasteryRecord & {
  /** Active key before retirement (`fileId:pathId`). */
  originalKey: string;
  retiredAt: string;
  /** Stable line revision at retirement (enrichment contentRevision). */
  contentRevision?: number;
};

export type OpeningLineMasterySnapshot = {
  version: 1;
  lines: Record<string, OpeningLineMasteryRecord>;
  /**
   * Historical results no longer attributed to current line mastery.
   * Keys are opaque (`retired:<fileId>:<stamp>:<n>`).
   */
  retired?: Record<string, OpeningRetiredMasteryRecord>;
  syncDeletedIds?: string[];
};

function emptySnapshot(): OpeningLineMasterySnapshot {
  return { version: 1, lines: {} };
}

function isResult(value: unknown): value is OpeningRevisionResult {
  return value === 'success' || value === 'failure';
}

function validateLedger(raw: unknown): OpeningMasteryAttemptLedgerEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: OpeningMasteryAttemptLedgerEntry[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== 'string' || !row.id || seen.has(row.id)) continue;
    if (!isResult(row.result)) continue;
    if (typeof row.atIso !== 'string' || !row.atIso) continue;
    seen.add(row.id);
    out.push({ id: row.id, result: row.result, atIso: row.atIso });
  }
  return out.length ? out : undefined;
}

function validateRecord(raw: unknown): OpeningLineMasteryRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (!Array.isArray(row.recent) || !row.recent.every(isResult)) return null;
  if (typeof row.totalAttempts !== 'number' || !Number.isFinite(row.totalAttempts)) return null;
  if (typeof row.totalSuccesses !== 'number' || !Number.isFinite(row.totalSuccesses)) return null;
  if (typeof row.lastRevisionAt !== 'string') return null;
  const attemptLedger = validateLedger(row.attemptLedger);
  return {
    recent: lastFiveRevisionResults(row.recent),
    totalAttempts: Math.max(0, Math.floor(row.totalAttempts)),
    totalSuccesses: Math.max(0, Math.floor(row.totalSuccesses)),
    lastRevisionAt: row.lastRevisionAt,
    ...(attemptLedger ? { attemptLedger } : {}),
  };
}

function readDeletedIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = raw.filter((id): id is string => typeof id === 'string' && id.length > 0);
  return ids.length ? ids : undefined;
}

function validateRetired(raw: unknown): OpeningRetiredMasteryRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const base = validateRecord(raw);
  if (!base) return null;
  if (typeof row.originalKey !== 'string' || !row.originalKey) return null;
  if (typeof row.retiredAt !== 'string') return null;
  return {
    ...base,
    originalKey: row.originalKey,
    retiredAt: row.retiredAt,
    contentRevision:
      typeof row.contentRevision === 'number' && Number.isFinite(row.contentRevision)
        ? Math.max(0, Math.floor(row.contentRevision))
        : undefined,
  };
}

function validate(parsed: unknown): OpeningLineMasterySnapshot | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as {
    version?: unknown;
    lines?: unknown;
    retired?: unknown;
    syncDeletedIds?: unknown;
  };
  if (row.version !== 1) return null;
  if (!row.lines || typeof row.lines !== 'object' || Array.isArray(row.lines)) return null;
  const lines: Record<string, OpeningLineMasteryRecord> = {};
  for (const [key, value] of Object.entries(row.lines as Record<string, unknown>)) {
    const rec = validateRecord(value);
    if (!rec) continue;
    lines[key] = rec;
  }
  let retired: Record<string, OpeningRetiredMasteryRecord> | undefined;
  if (row.retired && typeof row.retired === 'object' && !Array.isArray(row.retired)) {
    retired = {};
    for (const [key, value] of Object.entries(row.retired as Record<string, unknown>)) {
      const rec = validateRetired(value);
      if (!rec) continue;
      retired[key] = rec;
    }
    if (Object.keys(retired).length === 0) retired = undefined;
  }
  const syncDeletedIds = readDeletedIds(row.syncDeletedIds);
  return {
    version: 1,
    lines,
    ...(retired ? { retired } : {}),
    ...(syncDeletedIds ? { syncDeletedIds } : {}),
  };
}

function withLines(
  prev: OpeningLineMasterySnapshot,
  lines: Record<string, OpeningLineMasteryRecord>,
  extraDeleted: string[] = [],
  retired: Record<string, OpeningRetiredMasteryRecord> | undefined = prev.retired,
): OpeningLineMasterySnapshot {
  const syncDeletedIds = [...new Set([...(prev.syncDeletedIds ?? []), ...extraDeleted])];
  return {
    version: 1,
    lines,
    ...(retired && Object.keys(retired).length ? { retired } : {}),
    ...(syncDeletedIds.length ? { syncDeletedIds } : {}),
  };
}

export class OpeningMasteryStore {
  private readonly storage: KeyValueStorage;
  private snapshot: OpeningLineMasterySnapshot | null = null;
  private loadedScope = 0;
  private readonly listeners = new Set<() => void>();

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  async ensureLoaded(): Promise<OpeningLineMasterySnapshot> {
    if (this.snapshot && privateCacheMatches(this.loadedScope)) return this.snapshot;
    this.snapshot = null;
    const scope = privateDataScope();
    const result = await loadStoredJson(this.storage, KEY, emptySnapshot(), validate);
    if (!privateCacheMatches(scope)) return this.ensureLoaded();
    this.snapshot = result.value;
    this.loadedScope = scope;
    return this.snapshot;
  }

  getSnapshot(): OpeningLineMasterySnapshot {
    if (!this.snapshot || !privateCacheMatches(this.loadedScope)) return emptySnapshot();
    return this.snapshot;
  }

  historyFor(fileId: string, pathId: string): OpeningRevisionResult[] {
    const rec = this.getSnapshot().lines[openingLineKey(fileId, pathId)];
    return rec ? [...rec.recent] : [];
  }

  historyByKey(key: string): OpeningRevisionResult[] {
    const rec = this.getSnapshot().lines[key];
    return rec ? [...rec.recent] : [];
  }

  isLineMastered(fileId: string, pathId: string): boolean {
    return isOpeningLineMastered(this.historyFor(fileId, pathId));
  }

  async recordResult(
    fileId: string,
    pathId: string,
    result: OpeningRevisionResult,
    at: string = new Date().toISOString(),
    attemptId?: string,
  ): Promise<OpeningLineMasteryRecord> {
    await this.ensureLoaded();
    const key = openingLineKey(fileId, pathId);
    const prev = this.snapshot!.lines[key];
    const id =
      attemptId ??
      `mst-${key}-${at}-${(prev?.totalAttempts ?? 0) + 1}-${Math.random().toString(36).slice(2, 8)}`;
    const priorLedger = prev?.attemptLedger ?? [];
    if (priorLedger.some((entry) => entry.id === id)) {
      return prev!;
    }
    const attemptLedger = [...priorLedger, { id, result, atIso: at }];
    const recent = lastFiveRevisionResults(
      appendRevisionResult(prev?.recent ?? [], result),
    );
    const next: OpeningLineMasteryRecord = {
      recent,
      totalAttempts: (prev?.totalAttempts ?? 0) + 1,
      totalSuccesses: (prev?.totalSuccesses ?? 0) + (result === 'success' ? 1 : 0),
      lastRevisionAt: at,
      attemptLedger,
    };
    // Clear tombstone so a re-trained line after chess reset can sync again.
    const clearedDeleted = (this.snapshot!.syncDeletedIds ?? []).filter((id) => id !== key);
    const base = withLines(this.snapshot!, { ...this.snapshot!.lines, [key]: next });
    this.snapshot = clearedDeleted.length
      ? { ...base, syncDeletedIds: clearedDeleted }
      : { version: 1, lines: base.lines, ...(base.retired ? { retired: base.retired } : {}) };
    await this.persist();
    this.emit();
    return next;
  }

  /**
   * Retire ALL active mastery for a file after a chess-content / side change.
   * History is kept under `retired` and active keys are tombstoned so a later
   * restore of the same SAN sequence does not revive prior mastery.
   */
  async retireFileMastery(
    fileId: string,
    options?: { contentRevision?: number; at?: string },
  ): Promise<number> {
    await this.ensureLoaded();
    const prefix = `${fileId}:`;
    const lines = { ...this.snapshot!.lines };
    const retired = { ...(this.snapshot!.retired ?? {}) };
    const removed: string[] = [];
    const stamp = options?.at ?? new Date().toISOString();
    let n = 0;
    for (const [key, rec] of Object.entries(lines)) {
      if (!key.startsWith(prefix)) continue;
      delete lines[key];
      removed.push(key);
      const retiredKey = `retired:${fileId}:${stamp}:${n}`;
      retired[retiredKey] = {
        ...rec,
        originalKey: key,
        retiredAt: stamp,
        contentRevision: options?.contentRevision,
      };
      n += 1;
    }
    if (removed.length === 0) return 0;
    this.snapshot = withLines(this.snapshot!, lines, removed, retired);
    await this.persist();
    this.emit();
    return removed.length;
  }

  async pruneFile(fileId: string): Promise<void> {
    await this.ensureLoaded();
    const prefix = `${fileId}:`;
    const lines = { ...this.snapshot!.lines };
    const removed: string[] = [];
    for (const key of Object.keys(lines)) {
      if (key.startsWith(prefix)) {
        delete lines[key];
        removed.push(key);
      }
    }
    if (removed.length === 0) return;
    this.snapshot = withLines(this.snapshot!, lines, removed);
    await this.persist();
    this.emit();
  }

  async pruneFiles(fileIds: readonly string[]): Promise<void> {
    for (const id of fileIds) {
      await this.pruneFile(id);
    }
  }

  /** Drop records for a file whose path ids are no longer in the PGN. */
  async pruneOrphans(fileId: string, livePathIds: readonly string[]): Promise<void> {
    await this.ensureLoaded();
    const keep = new Set(livePathIds.map((pathId) => openingLineKey(fileId, pathId)));
    const prefix = `${fileId}:`;
    const lines = { ...this.snapshot!.lines };
    const removed: string[] = [];
    for (const key of Object.keys(lines)) {
      if (key.startsWith(prefix) && !keep.has(key)) {
        delete lines[key];
        removed.push(key);
      }
    }
    if (removed.length === 0) return;
    this.snapshot = withLines(this.snapshot!, lines, removed);
    await this.persist();
    this.emit();
  }

  /** Drop in-memory snapshot so the next ensureLoaded() re-reads storage. */
  discardCachedSnapshot(): void {
    this.snapshot = null;
    this.loadedScope = -1;
    this.emit();
  }

  /** Test helper. */
  resetForTests(): void {
    this.snapshot = emptySnapshot();
  }

  private async persist(): Promise<void> {
    if (!this.snapshot || !privateCacheMatches(this.loadedScope)) return;
    await this.storage.setItem(KEY, JSON.stringify(this.snapshot satisfies OpeningLineMasterySnapshot));
  }
}

const historicalOpeningMasteryStore = new OpeningMasteryStore(defaultKeyValueStorage);
export const openingMasteryStore: OpeningMasteryStore = privateStoreFacade(
  historicalOpeningMasteryStore,
  'openingMastery',
);
