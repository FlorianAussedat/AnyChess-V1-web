/**
 * Live intelligent next-line pick for free-length sessions.
 *
 * Unlike the frozen OpeningSessionPlan queue, this re-scores candidates after
 * each outcome using reconstructed adaptive states. Pedagogy (overdue / due /
 * fragile / new mix) stays above artificial family balancing.
 *
 * Mix target remains ~75 % revisions / 25 % novelties, with overdue pressure
 * shrinking novelty share. When every line is new, or every line is worked,
 * degrade gracefully (documented in docs/openings-selection-algorithm.md).
 */
import {
  OPENING_INTELLIGENT_MIX,
} from './config.ts';
import type { OpeningRevisionClock } from './clock.ts';
import { systemOpeningRevisionClock } from './clock.ts';
import type {
  OpeningRevisionCandidate,
  OpeningSelectionReason,
  OpeningSessionPlanItem,
} from './types.ts';

export type LiveIntelligentPickInput = {
  candidates: readonly OpeningRevisionCandidate[];
  /** Keys already used this free session (fileId:pathId), newest last. */
  usedKeys?: readonly string[];
  /** Soft-avoid immediate repeat of this key. */
  lastKey?: string | null;
  rng?: () => number;
  clock?: OpeningRevisionClock;
};

function keyOf(c: OpeningRevisionCandidate): string {
  return `${c.fileId}:${c.pathId}`;
}

function dueMs(c: OpeningRevisionCandidate, now: number): number {
  if (!c.state.nextDueAtIso) return Number.POSITIVE_INFINITY;
  const t = Date.parse(c.state.nextDueAtIso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t - now;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function pickOne(
  pool: OpeningSessionPlanItem[],
  rng: () => number,
  lastKey: string | null | undefined,
): OpeningSessionPlanItem | null {
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0]!;
  const filtered =
    lastKey != null
      ? pool.filter((i) => keyOf(i.candidate) !== lastKey)
      : pool;
  const use = filtered.length > 0 ? filtered : pool;
  return use[Math.floor(rng() * use.length)] ?? null;
}

/**
 * Choose the next intelligent line for a free session.
 * Returns null only when the candidate pool is empty.
 */
export function pickNextIntelligentLive(
  input: LiveIntelligentPickInput,
): OpeningSessionPlanItem | null {
  const rng = input.rng ?? Math.random;
  const clock = input.clock ?? systemOpeningRevisionClock();
  const now = clock.nowMs();
  const used = new Set(input.usedKeys ?? []);
  const lastKey = input.lastKey ?? null;

  // Prefer unused lines this session; if exhausted, allow reuse (free mode).
  const fresh = input.candidates.filter((c) => !used.has(keyOf(c)));
  const pool = fresh.length > 0 ? fresh : [...input.candidates];
  if (pool.length === 0) return null;

  const overdue: OpeningSessionPlanItem[] = [];
  const due: OpeningSessionPlanItem[] = [];
  const near: OpeningSessionPlanItem[] = [];
  const neu: OpeningSessionPlanItem[] = [];
  const fragile: OpeningSessionPlanItem[] = [];
  const rest: OpeningSessionPlanItem[] = [];

  for (const c of pool) {
    if (c.state.status === 'new' || c.state.scorePercent == null) {
      neu.push({ candidate: c, reason: 'new-line' });
      continue;
    }
    const delta = dueMs(c, now);
    if (delta <= 0) {
      if (delta < -86_400_000) overdue.push({ candidate: c, reason: 'overdue' });
      else due.push({ candidate: c, reason: 'due' });
    } else if (c.state.status === 'fragile') {
      fragile.push({ candidate: c, reason: 'fragile' });
    } else if (delta <= 2 * 86_400_000) {
      near.push({ candidate: c, reason: 'near-due' });
    } else {
      rest.push({ candidate: c, reason: 'fallback' });
    }
  }

  const sortDue = (list: OpeningSessionPlanItem[]) =>
    [...list].sort(
      (a, b) =>
        dueMs(a.candidate, now) - dueMs(b.candidate, now) ||
        keyOf(a.candidate).localeCompare(keyOf(b.candidate)),
    );

  const revisionPool = [
    ...sortDue(overdue),
    ...sortDue(due),
    ...shuffle(fragile, rng),
    ...sortDue(near),
    ...shuffle(rest, rng),
  ];
  const newPool = shuffle(neu, rng);

  if (revisionPool.length === 0) {
    return pickOne(newPool, rng, lastKey);
  }
  if (newPool.length === 0) {
    return pickOne(revisionPool, rng, lastKey);
  }

  // Bernoulli mix ~75/25, with overdue pressure.
  let newShare: number = OPENING_INTELLIGENT_MIX.newShare;
  if (overdue.length >= Math.max(3, Math.ceil(pool.length * 0.3))) {
    newShare = Math.min(newShare, 0.1);
  }
  const wantNew = rng() < newShare;
  if (wantNew) {
    return pickOne(newPool, rng, lastKey) ?? pickOne(revisionPool, rng, lastKey);
  }
  return pickOne(revisionPool, rng, lastKey) ?? pickOne(newPool, rng, lastKey);
}

export type { OpeningSelectionReason };
