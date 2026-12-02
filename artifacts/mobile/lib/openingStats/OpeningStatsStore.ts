/**
 * Segmented local store for opening training events and sessions.
 *
 * Layout:
 * - `anychess.openingStats.meta.v1` — index + voluntary-reset tombstones
 * - `anychess.openingStats.batch.YYYY-MM.v1` — events + sessions for that month
 *
 * Sync merges by unique event/session ids (not LWW of the whole history).
 * Tombstones hide reset scopes across devices without deleting raw batches.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { monthKeyFromIso } from './identity.ts';
import {
  OPENING_STATS_BATCH_PREFIX,
  OPENING_STATS_META_KEY,
  OPENING_STATS_SCHEMA_VERSION,
  isOpeningStatsBatchKey,
  openingStatsBatchKey,
  type OpeningMoveAttemptEvent,
  type OpeningStatsBatchDocument,
  type OpeningStatsMetaDocument,
  type OpeningStatsResetScope,
  type OpeningStatsTombstone,
  type OpeningTrainingSession,
} from './types.ts';

function emptyMeta(): OpeningStatsMetaDocument {
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [],
    tombstones: [],
    updatedAt: new Date().toISOString(),
  };
}

function emptyBatch(month: string): OpeningStatsBatchDocument {
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    month,
    events: [],
    sessions: [],
    updatedAt: new Date().toISOString(),
  };
}

function validateMeta(raw: unknown): OpeningStatsMetaDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.schemaVersion !== OPENING_STATS_SCHEMA_VERSION) return null;
  if (!Array.isArray(row.batchMonths)) return null;
  const batchMonths = row.batchMonths.filter(
    (m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m),
  );
  const tombstones: OpeningStatsTombstone[] = [];
  if (Array.isArray(row.tombstones)) {
    for (const t of row.tombstones) {
      if (!t || typeof t !== 'object') continue;
      const tr = t as Record<string, unknown>;
      if (typeof tr.id !== 'string' || !tr.id) continue;
      if (
        tr.scope !== 'line' &&
        tr.scope !== 'folder' &&
        tr.scope !== 'all' &&
        tr.scope !== 'file'
      ) {
        continue;
      }
      if (typeof tr.atIso !== 'string') continue;
      tombstones.push({
        id: tr.id,
        scope: tr.scope,
        fileId: typeof tr.fileId === 'string' ? tr.fileId : undefined,
        pathId: typeof tr.pathId === 'string' ? tr.pathId : undefined,
        folderId: typeof tr.folderId === 'string' ? tr.folderId : undefined,
        atIso: tr.atIso,
        deviceId: typeof tr.deviceId === 'string' ? tr.deviceId : undefined,
      });
    }
  }
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [...new Set(batchMonths)].sort(),
    tombstones,
    updatedAt:
      typeof row.updatedAt === 'string' ? row.updatedAt : new Date().toISOString(),
  };
}

function validateBatch(raw: unknown, month: string): OpeningStatsBatchDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.schemaVersion !== OPENING_STATS_SCHEMA_VERSION) return null;
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    month: typeof row.month === 'string' ? row.month : month,
    events: Array.isArray(row.events) ? (row.events as OpeningMoveAttemptEvent[]) : [],
    sessions: Array.isArray(row.sessions)
      ? (row.sessions as OpeningTrainingSession[])
      : [],
    updatedAt:
      typeof row.updatedAt === 'string' ? row.updatedAt : new Date().toISOString(),
  };
}

function atOrBeforeTombstone(iso: string, tomb: OpeningStatsTombstone): boolean {
  const eventMs = Date.parse(iso);
  const tombMs = Date.parse(tomb.atIso);
  if (Number.isNaN(eventMs) || Number.isNaN(tombMs)) return true;
  return eventMs <= tombMs;
}

/** Line keys (`fileId:pathId`) belonging to each folder (incl. descendants). */
export type FolderLineKeyIndex = ReadonlyMap<string, ReadonlySet<string>>;

function lineKeyInFolder(
  fileId: string | undefined,
  pathId: string | undefined,
  folderId: string | undefined,
  folderLineKeys?: FolderLineKeyIndex,
): boolean {
  if (!fileId || !pathId || !folderId || !folderLineKeys) return false;
  return folderLineKeys.get(folderId)?.has(`${fileId}:${pathId}`) === true;
}

export function eventMatchesTombstone(
  event: OpeningMoveAttemptEvent,
  tomb: OpeningStatsTombstone,
  folderLineKeys?: FolderLineKeyIndex,
): boolean {
  // Voluntary resets hide history at-or-before the tombstone timestamp so
  // later trainings on the same line remain visible after sync.
  if (!atOrBeforeTombstone(event.atIso, tomb)) return false;
  if (tomb.scope === 'all') return true;
  if (tomb.scope === 'file') return Boolean(tomb.fileId && event.line.fileId === tomb.fileId);
  if (tomb.scope === 'line') {
    return Boolean(
      tomb.fileId &&
        tomb.pathId &&
        event.line.fileId === tomb.fileId &&
        event.line.pathId === tomb.pathId,
    );
  }
  if (tomb.scope === 'folder') {
    return lineKeyInFolder(event.line.fileId, event.line.pathId, tomb.folderId, folderLineKeys);
  }
  return false;
}

function lineIndexMatchesTombstone(
  session: OpeningTrainingSession,
  index: number,
  tomb: OpeningStatsTombstone,
  folderLineKeys?: FolderLineKeyIndex,
): boolean {
  const sessionIso = session.endedAtIso || session.startedAtIso;
  if (!atOrBeforeTombstone(sessionIso, tomb)) return false;
  if (tomb.scope === 'all') return true;
  const pathId = session.lineIds[index]!;
  const fileId = session.fileIds[index] ?? session.fileIds[0];
  if (!fileId || !pathId) return false;
  if (tomb.scope === 'file') return Boolean(tomb.fileId && fileId === tomb.fileId);
  if (tomb.scope === 'line') {
    return Boolean(tomb.fileId && tomb.pathId && fileId === tomb.fileId && pathId === tomb.pathId);
  }
  if (tomb.scope === 'folder') {
    return lineKeyInFolder(fileId, pathId, tomb.folderId, folderLineKeys);
  }
  return false;
}

/**
 * True when the session should be hidden entirely after tombstones.
 * Multi-line sessions are kept when at least one line survives a line/folder reset
 * (PR09) — survivors keep their per-line events; reset lines are stripped via
 * {@link projectSessionAfterTombstones}.
 */
export function sessionMatchesTombstone(
  session: OpeningTrainingSession,
  tomb: OpeningStatsTombstone,
  folderLineKeys?: FolderLineKeyIndex,
): boolean {
  const sessionIso = session.endedAtIso || session.startedAtIso;
  if (!atOrBeforeTombstone(sessionIso, tomb)) return false;
  if (tomb.scope === 'all') return true;
  if (tomb.scope === 'file') {
    return Boolean(tomb.fileId && session.fileIds.includes(tomb.fileId));
  }
  if (tomb.scope === 'line') {
    if (
      !tomb.fileId ||
      !tomb.pathId ||
      !session.fileIds.includes(tomb.fileId) ||
      !session.lineIds.includes(tomb.pathId)
    ) {
      return false;
    }
    // Dedicated single-line session → hide. Mixed sessions stay (projected).
    return session.lineIds.length <= 1;
  }
  if (tomb.scope === 'folder' && tomb.folderId && folderLineKeys) {
    // Hide only when every line in the session belongs to the reset folder.
    if (session.lineIds.length === 0) return false;
    return session.lineIds.every((pathId, i) =>
      lineKeyInFolder(session.fileIds[i] ?? session.fileIds[0], pathId, tomb.folderId, folderLineKeys),
    );
  }
  return false;
}

/** Strip tombstoned lines from a multi-line session; null if nothing remains. */
export function projectSessionAfterTombstones(
  session: OpeningTrainingSession,
  tombstones: readonly OpeningStatsTombstone[],
  folderLineKeys?: FolderLineKeyIndex,
): OpeningTrainingSession | null {
  if (!tombstones.length) return session;
  if (tombstones.some((t) => sessionMatchesTombstone(session, t, folderLineKeys))) {
    return null;
  }
  const keepIdx: number[] = [];
  for (let i = 0; i < session.lineIds.length; i += 1) {
    const hit = tombstones.some((t) =>
      lineIndexMatchesTombstone(session, i, t, folderLineKeys),
    );
    if (!hit) keepIdx.push(i);
  }
  if (keepIdx.length === session.lineIds.length) return session;
  if (keepIdx.length === 0) return null;
  // Duration / aggregate session counters are session-global and cannot be
  // split safely — mark as partial by zeroing ambiguous totals when mixed.
  return {
    ...session,
    lineIds: keepIdx.map((i) => session.lineIds[i]!),
    fileIds: keepIdx.map((i) => session.fileIds[i] ?? session.fileIds[0]!),
    // Keep eventIds; filtered events drive ply metrics. Session-level rates
    // become unavailable for mixed survivors (nullish via zeros + note).
    expectedUserMoves: 0,
    presentedUserMoves: 0,
    resolvedUserMoves: 0,
    firstTryCorrect: 0,
    autonomousCorrect: 0,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    activeDurationMs: 0,
  };
}

export function applyTombstonesToEvents(
  events: readonly OpeningMoveAttemptEvent[],
  tombstones: readonly OpeningStatsTombstone[],
  folderLineKeys?: FolderLineKeyIndex,
): OpeningMoveAttemptEvent[] {
  if (!tombstones.length) return [...events];
  return events.filter(
    (e) => !tombstones.some((t) => eventMatchesTombstone(e, t, folderLineKeys)),
  );
}

export function applyTombstonesToSessions(
  sessions: readonly OpeningTrainingSession[],
  tombstones: readonly OpeningStatsTombstone[],
  folderLineKeys?: FolderLineKeyIndex,
): OpeningTrainingSession[] {
  if (!tombstones.length) return [...sessions];
  const out: OpeningTrainingSession[] = [];
  for (const s of sessions) {
    const projected = projectSessionAfterTombstones(s, tombstones, folderLineKeys);
    if (projected) out.push(projected);
  }
  return out;
}

export function mergeOpeningStatsBatches(
  local: OpeningStatsBatchDocument,
  remote: OpeningStatsBatchDocument,
): OpeningStatsBatchDocument {
  const month = local.month || remote.month;
  const eventMap = new Map<string, OpeningMoveAttemptEvent>();
  for (const e of local.events) {
    if (e?.id) eventMap.set(e.id, e);
  }
  for (const e of remote.events) {
    if (e?.id && !eventMap.has(e.id)) eventMap.set(e.id, e);
  }
  const sessionMap = new Map<string, OpeningTrainingSession>();
  const rank = (x: OpeningTrainingSession) =>
    x.status === 'completed' ? 3 : x.status === 'abandoned' ? 2 : x.status === 'interrupted' ? 1 : 0;
  for (const s of local.sessions) {
    if (s?.id) sessionMap.set(s.id, s);
  }
  for (const s of remote.sessions) {
    if (!s?.id) continue;
    const existing = sessionMap.get(s.id);
    if (!existing) {
      sessionMap.set(s.id, s);
      continue;
    }
    if (rank(s) > rank(existing) || (s.endedAtIso || '') > (existing.endedAtIso || '')) {
      sessionMap.set(s.id, s);
    }
  }
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    month,
    events: [...eventMap.values()].sort((a, b) => a.atMs - b.atMs),
    sessions: [...sessionMap.values()].sort((a, b) =>
      a.startedAtIso.localeCompare(b.startedAtIso),
    ),
    updatedAt: new Date().toISOString(),
  };
}

export function mergeOpeningStatsMeta(
  local: OpeningStatsMetaDocument,
  remote: OpeningStatsMetaDocument,
): OpeningStatsMetaDocument {
  const months = new Set([...(local.batchMonths ?? []), ...(remote.batchMonths ?? [])]);
  const tombMap = new Map<string, OpeningStatsTombstone>();
  for (const t of [...(local.tombstones ?? []), ...(remote.tombstones ?? [])]) {
    if (t?.id) tombMap.set(t.id, t);
  }
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [...months].sort(),
    tombstones: [...tombMap.values()].sort((a, b) => a.atIso.localeCompare(b.atIso)),
    updatedAt: new Date().toISOString(),
  };
}

function stripStatsUpdatedAt(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return JSON.stringify({ ...parsed, updatedAt: null });
  } catch {
    return raw;
  }
}

/** Prefer an existing updatedAt when merge is content-identical (sync idempotency). */
function stabilizeStatsMerge(
  mergedRaw: string,
  localRaw: string,
  remoteRaw: string,
): string {
  const mergedStrip = stripStatsUpdatedAt(mergedRaw);
  if (mergedStrip === stripStatsUpdatedAt(localRaw)) {
    try {
      const local = JSON.parse(localRaw) as { updatedAt?: string };
      const merged = JSON.parse(mergedRaw) as Record<string, unknown>;
      return JSON.stringify({ ...merged, updatedAt: local.updatedAt ?? merged.updatedAt });
    } catch {
      return mergedRaw;
    }
  }
  if (mergedStrip === stripStatsUpdatedAt(remoteRaw)) {
    try {
      const remote = JSON.parse(remoteRaw) as { updatedAt?: string };
      const merged = JSON.parse(mergedRaw) as Record<string, unknown>;
      return JSON.stringify({ ...merged, updatedAt: remote.updatedAt ?? merged.updatedAt });
    } catch {
      return mergedRaw;
    }
  }
  return mergedRaw;
}

export function mergeOpeningStatsMetaPayload(
  localRaw: string | null,
  remoteRaw: string | null,
): string | null {
  if (!localRaw) return remoteRaw;
  if (!remoteRaw) return localRaw;
  let localParsed: unknown;
  let remoteParsed: unknown;
  try {
    localParsed = JSON.parse(localRaw);
    remoteParsed = JSON.parse(remoteRaw);
  } catch {
    return localRaw;
  }
  const local = validateMeta(localParsed) ?? emptyMeta();
  const remote = validateMeta(remoteParsed) ?? emptyMeta();
  return stabilizeStatsMerge(
    JSON.stringify(mergeOpeningStatsMeta(local, remote)),
    localRaw,
    remoteRaw,
  );
}

export function mergeOpeningStatsBatchPayload(
  localRaw: string | null,
  remoteRaw: string | null,
  monthHint = '1970-01',
): string | null {
  if (!localRaw) return remoteRaw;
  if (!remoteRaw) return localRaw;
  let localParsed: unknown;
  let remoteParsed: unknown;
  try {
    localParsed = JSON.parse(localRaw);
    remoteParsed = JSON.parse(remoteRaw);
  } catch {
    return localRaw;
  }
  const local = validateBatch(localParsed, monthHint) ?? emptyBatch(monthHint);
  const remote = validateBatch(remoteParsed, monthHint) ?? emptyBatch(monthHint);
  return stabilizeStatsMerge(
    JSON.stringify(mergeOpeningStatsBatches(local, remote)),
    localRaw,
    remoteRaw,
  );
}

export class OpeningStatsStore {
  private meta: OpeningStatsMetaDocument | null = null;
  private readonly batchCache = new Map<string, OpeningStatsBatchDocument>();
  private writeChain: Promise<void> = Promise.resolve();
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  discardCached(): void {
    this.meta = null;
    this.batchCache.clear();
  }

  async loadMeta(): Promise<OpeningStatsMetaDocument> {
    if (this.meta) return this.meta;
    try {
      const raw = await this.storage.getItem(OPENING_STATS_META_KEY);
      if (!raw) {
        this.meta = emptyMeta();
        return this.meta;
      }
      const parsed = validateMeta(JSON.parse(raw));
      this.meta = parsed ?? emptyMeta();
      return this.meta;
    } catch {
      this.meta = emptyMeta();
      return this.meta;
    }
  }

  private async saveMeta(meta: OpeningStatsMetaDocument): Promise<void> {
    const next = { ...meta, updatedAt: new Date().toISOString() };
    this.meta = next;
    await this.storage.setItem(OPENING_STATS_META_KEY, JSON.stringify(next));
  }

  async loadBatch(month: string): Promise<OpeningStatsBatchDocument> {
    const cached = this.batchCache.get(month);
    if (cached) return cached;
    try {
      const raw = await this.storage.getItem(openingStatsBatchKey(month));
      if (!raw) {
        const empty = emptyBatch(month);
        this.batchCache.set(month, empty);
        return empty;
      }
      const parsed = validateBatch(JSON.parse(raw), month) ?? emptyBatch(month);
      this.batchCache.set(month, parsed);
      return parsed;
    } catch {
      const empty = emptyBatch(month);
      this.batchCache.set(month, empty);
      return empty;
    }
  }

  private async saveBatch(batch: OpeningStatsBatchDocument): Promise<void> {
    const next = { ...batch, updatedAt: new Date().toISOString() };
    this.batchCache.set(batch.month, next);
    await this.storage.setItem(openingStatsBatchKey(batch.month), JSON.stringify(next));
  }

  /**
   * Persist a session + events. Idempotent by session/event ids.
   * Safe to call twice on the same records (unmount + bilan).
   */
  async appendSession(
    session: OpeningTrainingSession,
    events: readonly OpeningMoveAttemptEvent[],
  ): Promise<void> {
    const run = async () => {
      const month = monthKeyFromIso(session.endedAtIso || session.startedAtIso);
      const meta = await this.loadMeta();
      const batch = await this.loadBatch(month);
      const next = mergeOpeningStatsBatches(batch, {
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month,
        events: [...events],
        sessions: [session],
        updatedAt: new Date().toISOString(),
      });
      await this.saveBatch(next);
      if (!meta.batchMonths.includes(month)) {
        await this.saveMeta({
          ...meta,
          batchMonths: [...meta.batchMonths, month].sort(),
        });
      } else {
        await this.saveMeta(meta);
      }
    };
    const next = this.writeChain.then(run, run);
    this.writeChain = next;
    await next;
  }

  async loadAll(options?: {
    applyTombstones?: boolean;
    /** Preferred: line keys per folder for scoped folder tombstones. */
    folderLineKeys?: FolderLineKeyIndex;
    /** @deprecated Prefer folderLineKeys — path-only sets cannot scope per folder. */
    folderPathIds?: ReadonlySet<string>;
  }): Promise<{
    meta: OpeningStatsMetaDocument;
    events: OpeningMoveAttemptEvent[];
    sessions: OpeningTrainingSession[];
  }> {
    const meta = await this.loadMeta();
    const events: OpeningMoveAttemptEvent[] = [];
    const sessions: OpeningTrainingSession[] = [];
    for (const month of meta.batchMonths) {
      const batch = await this.loadBatch(month);
      events.push(...batch.events);
      sessions.push(...batch.sessions);
    }
    if (options?.applyTombstones === false) {
      return { meta, events, sessions };
    }
    const folderLineKeys =
      options?.folderLineKeys ??
      (options?.folderPathIds
        ? new Map(
            meta.tombstones
              .filter((t) => t.scope === 'folder' && t.folderId)
              .map((t) => [t.folderId!, options.folderPathIds!] as const),
          )
        : undefined);
    return {
      meta,
      events: applyTombstonesToEvents(events, meta.tombstones, folderLineKeys),
      sessions: applyTombstonesToSessions(sessions, meta.tombstones, folderLineKeys),
    };
  }

  /** Voluntary reset — keeps raw history, hides via tombstone (sync-safe). */
  async reset(scope: {
    scope: OpeningStatsResetScope;
    fileId?: string;
    pathId?: string;
    folderId?: string;
    deviceId?: string;
  }): Promise<OpeningStatsTombstone> {
    const meta = await this.loadMeta();
    const tomb: OpeningStatsTombstone = {
      id: `tomb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      scope: scope.scope,
      fileId: scope.fileId,
      pathId: scope.pathId,
      folderId: scope.folderId,
      atIso: new Date().toISOString(),
      deviceId: scope.deviceId,
    };
    await this.saveMeta({
      ...meta,
      tombstones: [...meta.tombstones, tomb],
    });
    return tomb;
  }

  async listBatchStorageKeys(): Promise<string[]> {
    const meta = await this.loadMeta();
    return meta.batchMonths.map((m) => openingStatsBatchKey(m));
  }
}

let _openingStatsStore: OpeningStatsStore | null = null;

/** Lazy singleton — avoids TDZ if storage modules import sync helpers. */
export function getOpeningStatsStore(): OpeningStatsStore {
  if (!_openingStatsStore) _openingStatsStore = new OpeningStatsStore();
  return _openingStatsStore;
}

export const openingStatsStore: OpeningStatsStore = new Proxy({} as OpeningStatsStore, {
  get(_target, prop, receiver) {
    const store = getOpeningStatsStore() as unknown as Record<PropertyKey, unknown>;
    const value = Reflect.get(store, prop, receiver);
    return typeof value === 'function' ? value.bind(store) : value;
  },
});

export { listOpeningStatsBatchKeysFromStorage } from './batchKeys.ts';

export {
  OPENING_STATS_META_KEY,
  OPENING_STATS_BATCH_PREFIX,
  openingStatsBatchKey,
  isOpeningStatsBatchKey,
};
