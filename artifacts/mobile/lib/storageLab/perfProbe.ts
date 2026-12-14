/**
 * Lab-only performance probe (vc12). Optional sink — when inactive, zero overhead
 * beyond a null check. Does not alter digests, journal, or migration semantics.
 *
 * Inclusive = wall time of a span including nested spans.
 * Exclusive = inclusive minus nested children's inclusive (no double-count).
 */
export type PerfCategory =
  | 'generate_library'
  | 'read_source'
  | 'decode_validate'
  | 'sha256'
  | 'fingerprints'
  | 'canonical'
  | 'sqlite_insert'
  | 'sqlite_select'
  | 'sqlite_tx'
  | 'journal'
  | 'copy'
  | 'verify_projections'
  | 'recompute_digests'
  | 'fk_check'
  | 'integrity_check'
  | 'publish'
  | 'close_reopen'
  | 'instrumentation';

export type PerfBucket = {
  category: PerfCategory;
  /** Wall ms including nested categories. */
  inclusiveMs: number;
  /** Wall ms attributable only to this category (children subtracted). */
  exclusiveMs: number;
  calls: number;
};

export type PerfSnapshot = {
  kind: 'anychess.storage_lab.perf.v1';
  enabled: boolean;
  startedAt: string;
  endedAt: string | null;
  totalInclusiveMs: number;
  buckets: PerfBucket[];
  /** Time spent inside probe accounting (enter/leave bookkeeping). */
  instrumentationMs: number;
  instrumentationCalls: number;
};

type Frame = {
  category: PerfCategory;
  started: number;
  childInclusiveMs: number;
};

function nowMs(): number {
  const p = globalThis.performance;
  if (p && typeof p.now === 'function') return p.now();
  return Date.now();
}

export class PerfProbe {
  private readonly buckets = new Map<PerfCategory, { inclusiveMs: number; exclusiveMs: number; calls: number }>();
  private readonly stack: Frame[] = [];
  private instrumentationMs = 0;
  private instrumentationCalls = 0;
  private readonly startedAt = new Date().toISOString();
  private rootStarted = nowMs();
  private endedAt: string | null = null;

  private bump(category: PerfCategory, inclusiveMs: number, exclusiveMs: number) {
    const cur = this.buckets.get(category) ?? { inclusiveMs: 0, exclusiveMs: 0, calls: 0 };
    cur.inclusiveMs += inclusiveMs;
    cur.exclusiveMs += exclusiveMs;
    cur.calls += 1;
    this.buckets.set(category, cur);
  }

  enter(category: PerfCategory): void {
    const t0 = nowMs();
    this.stack.push({ category, started: t0, childInclusiveMs: 0 });
    this.instrumentationCalls += 1;
    this.instrumentationMs += nowMs() - t0;
  }

  leave(category: PerfCategory): void {
    const t0 = nowMs();
    const frame = this.stack.pop();
    if (!frame || frame.category !== category) {
      // Mismatched leave — restore if we popped wrong, then no-op accounting.
      if (frame) this.stack.push(frame);
      this.instrumentationCalls += 1;
      this.instrumentationMs += nowMs() - t0;
      return;
    }
    const end = nowMs();
    const inclusive = Math.max(0, end - frame.started);
    const exclusive = Math.max(0, inclusive - frame.childInclusiveMs);
    this.bump(category, inclusive, exclusive);
    const parent = this.stack[this.stack.length - 1];
    if (parent) parent.childInclusiveMs += inclusive;
    this.instrumentationCalls += 1;
    this.instrumentationMs += nowMs() - t0;
  }

  async span<T>(category: PerfCategory, fn: () => Promise<T> | T): Promise<T> {
    this.enter(category);
    try {
      return await fn();
    } finally {
      this.leave(category);
    }
  }

  snapshot(): PerfSnapshot {
    const buckets: PerfBucket[] = [...this.buckets.entries()]
      .map(([category, b]) => ({
        category,
        inclusiveMs: b.inclusiveMs,
        exclusiveMs: b.exclusiveMs,
        calls: b.calls,
      }))
      .sort((a, b) => b.exclusiveMs - a.exclusiveMs);
    return {
      kind: 'anychess.storage_lab.perf.v1',
      enabled: true,
      startedAt: this.startedAt,
      endedAt: this.endedAt ?? new Date().toISOString(),
      totalInclusiveMs: Math.max(0, nowMs() - this.rootStarted),
      buckets,
      instrumentationMs: this.instrumentationMs,
      instrumentationCalls: this.instrumentationCalls,
    };
  }

  finish(): PerfSnapshot {
    this.endedAt = new Date().toISOString();
    return this.snapshot();
  }
}

let active: PerfProbe | null = null;

/** Activate probe for the duration of fn (nested calls restore previous). */
export async function withPerfProbe<T>(
  probe: PerfProbe | null,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = active;
  active = probe;
  try {
    return await fn();
  } finally {
    active = prev;
  }
}

export function getActivePerfProbe(): PerfProbe | null {
  return active;
}

/** Merge two snapshots by summing buckets / instrumentation (lab matrix aggregate). */
export function mergePerfSnapshots(
  a: PerfSnapshot | null,
  b: PerfSnapshot,
): PerfSnapshot {
  if (!a) return b;
  const map = new Map<PerfCategory, PerfBucket>();
  for (const bucket of [...a.buckets, ...b.buckets]) {
    const cur = map.get(bucket.category) ?? {
      category: bucket.category,
      inclusiveMs: 0,
      exclusiveMs: 0,
      calls: 0,
    };
    cur.inclusiveMs += bucket.inclusiveMs;
    cur.exclusiveMs += bucket.exclusiveMs;
    cur.calls += bucket.calls;
    map.set(bucket.category, cur);
  }
  return {
    kind: 'anychess.storage_lab.perf.v1',
    enabled: true,
    startedAt: a.startedAt,
    endedAt: b.endedAt,
    totalInclusiveMs: a.totalInclusiveMs + b.totalInclusiveMs,
    buckets: [...map.values()].sort((x, y) => y.exclusiveMs - x.exclusiveMs),
    instrumentationMs: a.instrumentationMs + b.instrumentationMs,
    instrumentationCalls: a.instrumentationCalls + b.instrumentationCalls,
  };
}

export function summarizePerf(snapshot: PerfSnapshot): {
  copyExclusiveMs: number;
  verifyExclusiveMs: number;
  sha256Calls: number;
  sqliteInsertCalls: number;
  sqliteSelectCalls: number;
  top: Array<{ category: PerfCategory; exclusiveMs: number; calls: number; avgMs: number }>;
} {
  const by = (c: PerfCategory) => snapshot.buckets.find((b) => b.category === c);
  const copyExclusiveMs = by('copy')?.exclusiveMs ?? 0;
  const verifyExclusiveMs = by('verify_projections')?.exclusiveMs ?? 0;
  const sha = by('sha256');
  const ins = by('sqlite_insert');
  const sel = by('sqlite_select');
  const top = snapshot.buckets.slice(0, 8).map((b) => ({
    category: b.category,
    exclusiveMs: b.exclusiveMs,
    calls: b.calls,
    avgMs: b.calls ? b.exclusiveMs / b.calls : 0,
  }));
  return {
    copyExclusiveMs,
    verifyExclusiveMs,
    sha256Calls: sha?.calls ?? 0,
    sqliteInsertCalls: ins?.calls ?? 0,
    sqliteSelectCalls: sel?.calls ?? 0,
    top,
  };
}
