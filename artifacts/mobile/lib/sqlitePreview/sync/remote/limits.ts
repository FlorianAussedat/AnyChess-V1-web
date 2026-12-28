/**
 * Durable request sizes learned from refusals, and the earliest time of the next cycle.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { META } from '../technical.ts';
import { DAY_MS, SYNC_LIMITS, SyncTransportError, syncRetryDelayMs, utf8Length } from './contract.ts';
import { InvalidSyncResponse } from './validate.ts';

/**
 * Each size a request or its response can be refused for:
 * - push, lookup, contentItems: number of operations or references sent;
 * - pageRequest, contentRequest: serialized bytes of a read request;
 * - known: optional digests declared on a page request;
 * - page, content: serialized response budget;
 * - fragment: raw bytes of one content chunk;
 * - pageRows: rows of one page.
 */
export type LimitKind = 'push' | 'lookup' | 'page' | 'content' | 'pageRows' | 'known' | 'pageRequest' | 'contentItems' | 'contentRequest' | 'fragment';
const CEILING: Record<LimitKind, number> = {
  push: SYNC_LIMITS.pushOps, lookup: SYNC_LIMITS.pushOps, page: SYNC_LIMITS.responseBytes, content: SYNC_LIMITS.responseBytes,
  pageRows: SYNC_LIMITS.pullRows, known: SYNC_LIMITS.knownDigests, pageRequest: SYNC_LIMITS.requestBytes,
  contentItems: SYNC_LIMITS.contentItems, contentRequest: SYNC_LIMITS.requestBytes, fragment: SYNC_LIMITS.payloadBytes,
};
const FLOOR: Record<LimitKind, number> = {
  push: 1, lookup: 1, page: SYNC_LIMITS.minResponseBytes, content: SYNC_LIMITS.minResponseBytes,
  pageRows: 1, known: 0, pageRequest: 1, contentItems: 1, contentRequest: 1, fragment: SYNC_LIMITS.minFragmentBytes,
};

type Saved = Partial<Record<LimitKind, { value: number; at: number }>>;

export function tooLarge(error: unknown): boolean {
  if (error instanceof InvalidSyncResponse) return error.detail === 'response_too_large';
  return error instanceof SyncTransportError && (error.code === 'batch_too_large' || error.code === 'response_too_large');
}

/** True when the refusal is known to concern the response. HTTP 413 stays ambiguous. */
export function responseTooLarge(error: unknown): boolean {
  if (error instanceof InvalidSyncResponse) return error.detail === 'response_too_large';
  return error instanceof SyncTransportError && error.code === 'response_too_large';
}

/** Serialized bytes of a read request as the RPC transport sends it. */
export const requestSize = (request: unknown) => utf8Length(JSON.stringify({ p_request: request }));

export class SyncLimits {
  private saved: Saved = {};
  private readonly db: OpeningsSqlDatabase;
  private readonly now: () => number;
  private readonly ceiling: Record<LimitKind, number>;
  private readonly successes: Partial<Record<LimitKind, number>> = {};

  constructor(db: OpeningsSqlDatabase, now: () => number, overrides: Partial<Record<LimitKind, number>> = {}) {
    this.db = db;
    this.now = now;
    this.ceiling = { ...CEILING };
    for (const k of Object.keys(overrides) as LimitKind[]) {
      this.ceiling[k] = Math.min(CEILING[k], Math.max(FLOOR[k], Math.floor(overrides[k]!)));
    }
  }

  async load() {
    try {
      this.saved = JSON.parse((await readSyncMeta(this.db, META.limits)) ?? '{}') as Saved;
    } catch {
      this.saved = {};
    }
    // A reduction older than a day is probed again at twice its size.
    for (const k of Object.keys(this.saved) as LimitKind[]) {
      const s = this.saved[k];
      if (!s || !(k in CEILING) || !Number.isSafeInteger(s.value) || s.value < FLOOR[k]) { delete this.saved[k]; continue; }
      if (this.now() - s.at > DAY_MS) this.saved[k] = { value: Math.max(1, s.value * 2), at: this.now() };
    }
    return this;
  }

  get(kind: LimitKind): number {
    return Math.min(this.ceiling[kind], this.saved[kind]?.value ?? this.ceiling[kind]);
  }

  /** Halves the size that was refused. Returns false when it cannot shrink further. */
  async shrink(kind: LimitKind, refused: number, divisor = 2): Promise<boolean> {
    const next = Math.max(FLOOR[kind], Math.floor(Math.min(refused, this.get(kind)) / divisor));
    if (next >= refused) return false;
    this.saved[kind] = { value: next, at: this.now() };
    this.successes[kind] = 0;
    await this.save();
    return true;
  }

  /** Grows back slowly after repeated successes. */
  async succeeded(...kinds: LimitKind[]) {
    let changed = false;
    for (const kind of kinds) {
      const s = this.saved[kind];
      if (!s) continue;
      const n = (this.successes[kind] ?? 0) + 1;
      this.successes[kind] = n;
      if (n < 8) continue;
      this.successes[kind] = 0;
      const next = Math.max(1, Math.ceil(s.value * 1.5));
      if (next >= this.ceiling[kind]) delete this.saved[kind];
      else this.saved[kind] = { value: next, at: this.now() };
      changed = true;
    }
    if (changed) await this.save();
  }

  private async save() {
    if (Object.keys(this.saved).length) await writeSyncMeta(this.db, META.limits, JSON.stringify(this.saved));
    else await this.db.run('DELETE FROM sync_meta WHERE key = ?', [META.limits]);
  }
}

/** Largest number of refusals one read may absorb before it fails explicitly. */
export const MAX_READ_ATTEMPTS = 24;

/**
 * Runs a read that is rebuilt from the current limits on every attempt.
 * `reduce` must lower at least one parameter actually used, or return false.
 */
export async function adaptiveRead<T>(limits: SyncLimits, kinds: LimitKind[], run: () => Promise<T>, reduce: (error: unknown) => Promise<boolean>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const out = await run();
      await limits.succeeded(...kinds);
      return out;
    } catch (error) {
      const oversizedPage = error instanceof InvalidSyncResponse && error.detail === 'page_bytes';
      if (!tooLarge(error) && !oversizedPage) throw error;
      if (attempt >= MAX_READ_ATTEMPTS || !(await reduce(error))) {
        if (oversizedPage) throw error;
        throw new SyncTransportError('response_too_large');
      }
    }
  }
}

export type RetryDeadline = { at: number; attempt: number; code: string };

export async function readRetryDeadline(db: OpeningsSqlDatabase): Promise<RetryDeadline | null> {
  const raw = await readSyncMeta(db, META.retryAt);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as RetryDeadline;
    return Number.isFinite(d.at) && Number.isSafeInteger(d.attempt) ? d : null;
  } catch {
    return null;
  }
}

/** Records when the server allows the next attempt. Only server-requested delays are enforced. */
export async function recordRetryDeadline(db: OpeningsSqlDatabase, error: SyncTransportError, now: number, spread: number) {
  const previous = await readRetryDeadline(db);
  const attempt = (previous?.attempt ?? 0) + 1;
  const at = now + syncRetryDelayMs(attempt, error, spread);
  const enforced = error.retryAfterMs != null && error.retryAfterMs > 0;
  await writeSyncMeta(db, META.retryAt, JSON.stringify({ at: enforced ? at : now, attempt, code: error.code, advised: at }));
  return at;
}

export async function clearRetryDeadline(db: OpeningsSqlDatabase) {
  await db.run('DELETE FROM sync_meta WHERE key = ?', [META.retryAt]);
}
