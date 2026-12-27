/**
 * Durable request sizes learned from refusals, and the earliest time of the next cycle.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { META } from '../technical.ts';
import { DAY_MS, SYNC_LIMITS, SyncTransportError, syncRetryDelayMs } from './contract.ts';
import { InvalidSyncResponse } from './validate.ts';

export type LimitKind = 'push' | 'lookup' | 'page' | 'content';
const CEILING: Record<LimitKind, number> = {
  push: SYNC_LIMITS.pushOps, lookup: SYNC_LIMITS.pushOps, page: SYNC_LIMITS.responseBytes, content: SYNC_LIMITS.responseBytes,
};
const FLOOR: Record<LimitKind, number> = { push: 1, lookup: 1, page: SYNC_LIMITS.minResponseBytes, content: SYNC_LIMITS.minResponseBytes };

type Saved = Partial<Record<LimitKind, { value: number; at: number }>>;

export function tooLarge(error: unknown): boolean {
  if (error instanceof InvalidSyncResponse) return error.detail === 'response_too_large';
  return error instanceof SyncTransportError && (error.code === 'batch_too_large' || error.code === 'response_too_large');
}

export class SyncLimits {
  private saved: Saved = {};
  private readonly db: OpeningsSqlDatabase;
  private readonly now: () => number;
  private readonly ceiling: Record<LimitKind, number>;
  private readonly successes: Record<LimitKind, number> = { push: 0, lookup: 0, page: 0, content: 0 };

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
      if (this.now() - s.at > DAY_MS) this.saved[k] = { value: s.value * 2, at: this.now() };
    }
    return this;
  }

  get(kind: LimitKind): number {
    return Math.min(this.ceiling[kind], this.saved[kind]?.value ?? this.ceiling[kind]);
  }

  /** Halves the size that was refused. Returns false when it cannot shrink further. */
  async shrink(kind: LimitKind, refused: number): Promise<boolean> {
    const next = Math.max(FLOOR[kind], Math.floor(Math.min(refused, this.get(kind)) / 2));
    if (next >= refused) return false;
    this.saved[kind] = { value: next, at: this.now() };
    this.successes[kind] = 0;
    await this.save();
    return true;
  }

  /** Grows back slowly after repeated successes. */
  async succeeded(kind: LimitKind) {
    const s = this.saved[kind];
    if (!s || ++this.successes[kind] < 8) return;
    this.successes[kind] = 0;
    const next = Math.ceil(s.value * 1.5);
    if (next >= this.ceiling[kind]) delete this.saved[kind];
    else this.saved[kind] = { value: next, at: this.now() };
    await this.save();
  }

  private async save() {
    if (Object.keys(this.saved).length) await writeSyncMeta(this.db, META.limits, JSON.stringify(this.saved));
    else await this.db.run('DELETE FROM sync_meta WHERE key = ?', [META.limits]);
  }
}

/** Runs a read, shrinking its size after each refusal. The number of attempts is bounded. */
export async function withLimit<T>(limits: SyncLimits, kind: LimitKind, run: (size: number) => Promise<T>): Promise<T> {
  for (;;) {
    const size = limits.get(kind);
    try {
      const out = await run(size);
      await limits.succeeded(kind);
      return out;
    } catch (error) {
      if (!tooLarge(error)) throw error;
      if (!(await limits.shrink(kind, size))) throw new SyncTransportError('response_too_large');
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
