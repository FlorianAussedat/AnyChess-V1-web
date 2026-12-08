/**
 * Segmented local store for opening training events and sessions.
 *
 * Layout:
 * - `anychess.openingStats.meta.v1` — index + voluntary-reset tombstones
 * - `anychess.openingStats.batch.YYYY-MM.v1` — events + sessions for that month
 * - `anychess.openingStats.batch.YYYY-MM.pN.v1` — optional soft sub-lots (PR09)
 *
 * Sync merges by unique event/session ids (not LWW of the whole history).
 * Tombstones hide reset scopes across devices without deleting raw batches.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { deduplicateOpeningLedger } from './deduplicateLedger.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../cloud/syncableKeys.ts';
import { defaultKeyValueStorage, subscribeKeyValueWrites } from '../storage/AsyncKeyValueStorage.ts';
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
import {
  OPENING_STATS_SOFT_MAX_BYTES,
  openingStatsBatchPartKey,
  planOpeningStatsEventParts,
  shouldShardOpeningStatsBatch,
} from './softLimits.ts';

function emptyMeta(): OpeningStatsMetaDocument {
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [],
    batchParts: {},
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
  const batchParts: Record<string, number> = {};
  if (row.batchParts && typeof row.batchParts === 'object' && !Array.isArray(row.batchParts)) {
    for (const [month, count] of Object.entries(row.batchParts as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) continue;
      batchParts[month] = Math.floor(count);
    }
  }
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [...new Set(batchMonths)].sort(),
    ...(Object.keys(batchParts).length ? { batchParts } : {}),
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
      sessionMap.set(s.id, {
        ...existing,
        ...s,
        feeling: s.feeling ?? existing.feeling ?? null,
        fullSolutionRequested:
          s.fullSolutionRequested ?? existing.fullSolutionRequested ?? null,
      });
    } else {
      sessionMap.set(s.id, {
        ...s,
        ...existing,
        feeling: existing.feeling ?? s.feeling ?? null,
        fullSolutionRequested:
          existing.fullSolutionRequested ?? s.fullSolutionRequested ?? null,
      });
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
  const batchParts: Record<string, number> = {};
  for (const source of [local.batchParts ?? {}, remote.batchParts ?? {}]) {
    for (const [month, count] of Object.entries(source)) {
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) continue;
      batchParts[month] = Math.max(batchParts[month] ?? 0, Math.floor(count));
    }
  }
  return {
    schemaVersion: OPENING_STATS_SCHEMA_VERSION,
    batchMonths: [...months].sort(),
    ...(Object.keys(batchParts).length ? { batchParts } : {}),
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
  private cacheGeneration = 0;
  private readonly batchCache = new Map<string, OpeningStatsBatchDocument>();
  private writeChain: Promise<void> = Promise.resolve();
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  discardCached(): void {
    this.cacheGeneration += 1;
    this.meta = null;
    this.batchCache.clear();
  }

  async loadMeta(): Promise<OpeningStatsMetaDocument> {
    if (this.meta) return this.meta;
    const generation = this.cacheGeneration;
    let result: OpeningStatsMetaDocument;
    try {
      const raw = await this.storage.getItem(OPENING_STATS_META_KEY);
      result = raw ? (validateMeta(JSON.parse(raw)) ?? emptyMeta()) : emptyMeta();
    } catch {
      result = emptyMeta();
    }
    if (generation === this.cacheGeneration) this.meta = result;
    return result;
  }

  private async saveMeta(meta: OpeningStatsMetaDocument): Promise<void> {
    const next = { ...meta, updatedAt: new Date().toISOString() };
    this.meta = next;
    await this.storage.setItem(OPENING_STATS_META_KEY, JSON.stringify(next));
  }

  private async readRawBatch(
    key: string,
    month: string,
  ): Promise<OpeningStatsBatchDocument | null> {
    try {
      const raw = await this.storage.getItem(key);
      if (!raw) return null;
      return validateBatch(JSON.parse(raw), month);
    } catch {
      return null;
    }
  }

  private async discoverPartCount(month: string, _hinted?: number): Promise<number> {
    // Always probe contiguous parts from p0. Do not trust meta alone — an
    // interrupted migration may under-report batchParts while parts exist.
    let part = 0;
    while (part < 256) {
      const raw = await this.storage.getItem(openingStatsBatchPartKey(month, part));
      if (!raw) break;
      part += 1;
    }
    return part;
  }

  async loadBatch(month: string): Promise<OpeningStatsBatchDocument> {
    const cached = this.batchCache.get(month);
    if (cached) return cached;
    const generation = this.cacheGeneration;
    const meta = await this.loadMeta();
    const monthly =
      (await this.readRawBatch(openingStatsBatchKey(month), month)) ?? emptyBatch(month);
    const partCount = await this.discoverPartCount(month, meta.batchParts?.[month]);
    let merged = monthly;
    for (let i = 0; i < partCount; i += 1) {
      const part = await this.readRawBatch(openingStatsBatchPartKey(month, i), month);
      if (part) merged = mergeOpeningStatsBatches(merged, part);
    }
    if (generation === this.cacheGeneration) this.batchCache.set(month, merged);
    return merged;
  }

  private async saveBatch(batch: OpeningStatsBatchDocument): Promise<void> {
    const next = { ...batch, updatedAt: new Date().toISOString() };
    this.batchCache.set(batch.month, next);
    const payload = JSON.stringify(next);
    const approxBytes = payload.length;
    const meta = await this.loadMeta();
    const knownParts = meta.batchParts?.[batch.month] ?? 0;

    if (
      !shouldShardOpeningStatsBatch({
        eventCount: next.events.length,
        approxBytes,
      })
    ) {
      await this.storage.setItem(openingStatsBatchKey(batch.month), payload);
      // Clear stale parts if a prior oversized month shrank (rare).
      if (knownParts > 0) {
        for (let i = 0; i < knownParts; i += 1) {
          await this.storage.removeItem(openingStatsBatchPartKey(batch.month, i));
        }
        const batchParts = { ...(meta.batchParts ?? {}) };
        delete batchParts[batch.month];
        await this.saveMeta({ ...meta, batchParts });
      }
      return;
    }

    const parts = planOpeningStatsEventParts(next.events, (slice) =>
      JSON.stringify({
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month: batch.month,
        events: slice,
        sessions: [] as OpeningTrainingSession[],
        updatedAt: next.updatedAt,
      }).length,
    );

    // Further split any part that still exceeds the hard soft-max byte budget.
    const finalParts: OpeningMoveAttemptEvent[][] = [];
    for (const chunk of parts) {
      let queue = [chunk];
      while (queue.length) {
        const slice = queue.shift()!;
        const probe: OpeningStatsBatchDocument = {
          schemaVersion: OPENING_STATS_SCHEMA_VERSION,
          month: batch.month,
          events: slice,
          sessions: finalParts.length === 0 ? next.sessions : [],
          updatedAt: next.updatedAt,
        };
        const raw = JSON.stringify(probe);
        if (raw.length >= OPENING_STATS_SOFT_MAX_BYTES && slice.length > 1) {
          const half = Math.ceil(slice.length / 2);
          queue.unshift(slice.slice(half), slice.slice(0, half));
          continue;
        }
        finalParts.push(slice);
      }
    }

    // Write parts first (interrupt-safe: load merges by id).
    for (let i = 0; i < finalParts.length; i += 1) {
      const partDoc: OpeningStatsBatchDocument = {
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month: batch.month,
        events: finalParts[i]!,
        sessions: i === 0 ? next.sessions : [],
        updatedAt: next.updatedAt,
      };
      await this.storage.setItem(
        openingStatsBatchPartKey(batch.month, i),
        JSON.stringify(partDoc),
      );
    }

    // Remove leftover higher parts from a previous larger shard.
    const previousParts = Math.max(knownParts, finalParts.length);
    for (let i = finalParts.length; i < previousParts; i += 1) {
      await this.storage.removeItem(openingStatsBatchPartKey(batch.month, i));
    }

    // Replace monthly document with an empty shell so old readers without part
    // discovery still see a valid month key (events live in parts — no truncation).
    await this.storage.setItem(
      openingStatsBatchKey(batch.month),
      JSON.stringify({
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month: batch.month,
        events: [],
        sessions: [],
        updatedAt: next.updatedAt,
        sharded: true,
        partCount: finalParts.length,
      }),
    );

    await this.saveMeta({
      ...meta,
      batchParts: {
        ...(meta.batchParts ?? {}),
        [batch.month]: finalParts.length,
      },
    });
  }

  private async ensureMonthIndexed(month: string): Promise<void> {
    const meta = await this.loadMeta();
    if (meta.batchMonths.includes(month)) {
      await this.saveMeta(meta);
      return;
    }
    await this.saveMeta({
      ...meta,
      batchMonths: [...meta.batchMonths, month].sort(),
    });
  }

  private async writePartDocument(
    month: string,
    partIndex: number,
    doc: OpeningStatsBatchDocument,
  ): Promise<void> {
    await this.storage.setItem(
      openingStatsBatchPartKey(month, partIndex),
      JSON.stringify(doc),
    );
  }

  /**
   * Incremental append into an already-sharded month (avoid O(n²) full rewrite).
   */
  private async appendToShardedMonth(
    month: string,
    partCount: number,
    session: OpeningTrainingSession,
    events: readonly OpeningMoveAttemptEvent[],
  ): Promise<void> {
    const stamp = new Date().toISOString();
    const lastIdx = Math.max(0, partCount - 1);
    const last =
      (await this.readRawBatch(openingStatsBatchPartKey(month, lastIdx), month)) ??
      emptyBatch(month);
    let mergedLast = mergeOpeningStatsBatches(last, {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month,
      events: [...events],
      sessions: lastIdx === 0 ? [session] : [],
      updatedAt: stamp,
    });

    let nextPartCount = partCount;
    const lastPayload = JSON.stringify(mergedLast);
    if (
      shouldShardOpeningStatsBatch({
        eventCount: mergedLast.events.length,
        approxBytes: lastPayload.length,
      })
    ) {
      const planned = planOpeningStatsEventParts(mergedLast.events, (slice) =>
        JSON.stringify({
          schemaVersion: OPENING_STATS_SCHEMA_VERSION,
          month,
          events: slice,
          sessions: [] as OpeningTrainingSession[],
          updatedAt: stamp,
        }).length,
      );
      // Keep first planned chunk on lastIdx; write overflow as new parts.
      for (let i = 0; i < planned.length; i += 1) {
        const idx = lastIdx + i;
        const doc: OpeningStatsBatchDocument = {
          schemaVersion: OPENING_STATS_SCHEMA_VERSION,
          month,
          events: planned[i]!,
          sessions: idx === 0 ? mergedLast.sessions : [],
          updatedAt: stamp,
        };
        await this.writePartDocument(month, idx, doc);
        nextPartCount = Math.max(nextPartCount, idx + 1);
      }
    } else {
      await this.writePartDocument(month, lastIdx, mergedLast);
    }

    if (lastIdx !== 0) {
      const part0 =
        (await this.readRawBatch(openingStatsBatchPartKey(month, 0), month)) ??
        emptyBatch(month);
      const withSession = mergeOpeningStatsBatches(part0, {
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month,
        events: [],
        sessions: [session],
        updatedAt: stamp,
      });
      await this.writePartDocument(month, 0, withSession);
    }

    const meta = await this.loadMeta();
    await this.saveMeta({
      ...meta,
      batchParts: {
        ...(meta.batchParts ?? {}),
        [month]: nextPartCount,
      },
    });

    // Keep in-memory cache coherent when present.
    const cached = this.batchCache.get(month);
    if (cached) {
      this.batchCache.set(
        month,
        mergeOpeningStatsBatches(cached, {
          schemaVersion: OPENING_STATS_SCHEMA_VERSION,
          month,
          events: [...events],
          sessions: [session],
          updatedAt: stamp,
        }),
      );
    }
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
      const partCount = meta.batchParts?.[month] ?? 0;
      if (partCount > 0) {
        await this.appendToShardedMonth(month, partCount, session, events);
        await this.ensureMonthIndexed(month);
        return;
      }

      const batch = await this.loadBatch(month);
      const next = mergeOpeningStatsBatches(batch, {
        schemaVersion: OPENING_STATS_SCHEMA_VERSION,
        month,
        events: [...events],
        sessions: [session],
        updatedAt: new Date().toISOString(),
      });
      await this.saveBatch(next);
      await this.ensureMonthIndexed(month);
    };
    const chained = this.writeChain.then(run, run);
    this.writeChain = chained;
    await chained;
  }

  /**
   * Patch optional session meta (feeling / fullSolutionRequested) without creating
   * a new session id. Additive — never changes objective counters or status.
   */
  async patchSessionMeta(
    sessionId: string,
    patch: {
      feeling?: OpeningTrainingSession['feeling'];
      fullSolutionRequested?: boolean | null;
    },
  ): Promise<boolean> {
    let ok = false;
    const run = async () => {
      const { sessions } = await this.loadAll();
      const found = sessions.find((s) => s.id === sessionId);
      if (!found) {
        ok = false;
        return;
      }
      const next: OpeningTrainingSession = {
        ...found,
        feeling: patch.feeling !== undefined ? patch.feeling : found.feeling,
        fullSolutionRequested:
          patch.fullSolutionRequested !== undefined
            ? patch.fullSolutionRequested
            : found.fullSolutionRequested,
      };
      const month = monthKeyFromIso(next.endedAtIso || next.startedAtIso);
      const batch = await this.loadBatch(month);
      // This is a local edit of an existing record. The sync merge resolves
      // competing copies and may retain the old value on equal timestamps.
      await this.saveBatch({
        ...batch,
        sessions: batch.sessions.map((session) => session.id === sessionId ? next : session),
        updatedAt: new Date().toISOString(),
      });
      await this.ensureMonthIndexed(month);
      ok = true;
    };
    const chained = this.writeChain.then(run, run);
    this.writeChain = chained;
    await chained;
    return ok;
  }


  /**
   * Write a full month snapshot (may soft-shard). Used by tests/migrations.
   * Idempotent merge semantics are the caller's responsibility.
   */
  async writeMonthSnapshot(batch: OpeningStatsBatchDocument): Promise<void> {
    const run = async () => {
      await this.saveBatch(batch);
      await this.ensureMonthIndexed(batch.month);
    };
    const chained = this.writeChain.then(run, run);
    this.writeChain = chained;
    await chained;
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
    const live = deduplicateOpeningLedger(
      applyTombstonesToSessions(sessions, meta.tombstones, folderLineKeys),
      applyTombstonesToEvents(events, meta.tombstones, folderLineKeys),
    );
    return { meta, ...live };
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
    const keys: string[] = [];
    for (const month of meta.batchMonths) {
      keys.push(openingStatsBatchKey(month));
      const parts = meta.batchParts?.[month] ?? 0;
      for (let i = 0; i < parts; i += 1) {
        keys.push(openingStatsBatchPartKey(month, i));
      }
    }
    return keys;
  }
}

let _openingStatsStore: OpeningStatsStore | null = null;

/** Lazy singleton — avoids TDZ if storage modules import sync helpers. */
export function getOpeningStatsStore(): OpeningStatsStore {
  if (!_openingStatsStore) {
    const store = new OpeningStatsStore();
    _openingStatsStore = store;
    subscribeKeyValueWrites((key, source) => {
      if (key === CLOUD_ACTIVE_USER_KEY ||
        (source === 'cloud' && (key === OPENING_STATS_META_KEY || isOpeningStatsBatchKey(key)))) {
        store.discardCached();
      }
    });
  }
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
