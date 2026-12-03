/**
 * Selection strategies for openings training sessions (PR06).
 */
import {
  OPENING_INTELLIGENT_MIX,
  OPENING_SESSION_MAX_RETRY_PER_LINE,
  type OpeningRevisionSelectionStrategyId,
} from './config.ts';
import type { OpeningRevisionClock } from './clock.ts';
import { systemOpeningRevisionClock } from './clock.ts';
import type {
  OpeningRevisionCandidate,
  OpeningSelectionReason,
  OpeningSessionPlan,
  OpeningSessionPlanItem,
} from './types.ts';

export type SelectOptions = {
  strategy: OpeningRevisionSelectionStrategyId;
  candidates: readonly OpeningRevisionCandidate[];
  /** Manual picks (fileId:pathId) when strategy === 'manual'. */
  manualKeys?: readonly string[];
  count: number; // 0 = all eligible / unlimited fill
  rng?: () => number;
  clock?: OpeningRevisionClock;
  fragilityScores?: ReadonlyMap<string, number>; // higher = more fragile
};

function keyOf(c: OpeningRevisionCandidate): string {
  return `${c.fileId}:${c.pathId}`;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function takeCount(items: OpeningSessionPlanItem[], count: number): OpeningSessionPlanItem[] {
  if (count <= 0) return items;
  return items.slice(0, count);
}

function dueMs(c: OpeningRevisionCandidate, now: number): number {
  if (!c.state.nextDueAtIso) return Number.POSITIVE_INFINITY;
  const t = Date.parse(c.state.nextDueAtIso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t - now;
}

export function buildOpeningSessionPlan(options: SelectOptions): OpeningSessionPlan {
  const rng = options.rng ?? Math.random;
  const clock = options.clock ?? systemOpeningRevisionClock();
  const now = clock.nowMs();
  const notes: string[] = [];
  const candidates = options.candidates;
  const availableCount = candidates.length;

  if (availableCount === 0) {
    return {
      strategy: options.strategy,
      exerciseMode: 'review',
      items: [],
      requestedCount: options.count,
      availableCount: 0,
      notes: ['empty-pool'],
    };
  }

  let items: OpeningSessionPlanItem[] = [];

  if (options.strategy === 'random') {
    items = shuffle(
      candidates.map((c) => ({ candidate: c, reason: 'random' as const })),
      rng,
    );
  } else if (options.strategy === 'manual') {
    const want = new Set(options.manualKeys ?? []);
    items = candidates
      .filter((c) => want.has(keyOf(c)))
      .map((c) => ({ candidate: c, reason: 'manual' as const }));
    if (items.length === 0) notes.push('manual-empty');
  } else if (options.strategy === 'frequent-errors') {
    const scored = candidates.map((c) => {
      const frag = options.fragilityScores?.get(keyOf(c)) ?? 0;
      const recentReveal = c.state.outcomeHistory.slice(-3).includes('revealed');
      const score =
        frag * 10 +
        (c.state.status === 'fragile' ? 5 : 0) +
        (recentReveal ? 4 : 0) +
        (c.state.scorePercent == null ? 0 : (100 - c.state.scorePercent) / 20);
      return { c, score, recentReveal };
    });
    scored.sort((a, b) => b.score - a.score || keyOf(a.c).localeCompare(keyOf(b.c)));
    items = scored.map(({ c, recentReveal }) => ({
      candidate: c,
      reason: (recentReveal
        ? 'recent-reveal'
        : c.state.status === 'fragile'
          ? 'fragile'
          : 'frequent-errors') as OpeningSelectionReason,
    }));
    if (!options.fragilityScores || options.fragilityScores.size === 0) {
      notes.push('no-error-history');
    }
  } else {
    // intelligent
    const overdue: OpeningRevisionCandidate[] = [];
    const due: OpeningRevisionCandidate[] = [];
    const near: OpeningRevisionCandidate[] = [];
    const neu: OpeningRevisionCandidate[] = [];
    const fragile: OpeningRevisionCandidate[] = [];
    const rest: OpeningRevisionCandidate[] = [];

    for (const c of candidates) {
      if (c.state.status === 'new' || c.state.scorePercent == null) {
        neu.push(c);
        continue;
      }
      const delta = dueMs(c, now);
      if (delta <= 0) {
        if (delta < -86_400_000) overdue.push(c);
        else due.push(c);
      } else if (c.state.status === 'fragile') {
        fragile.push(c);
      } else if (delta <= 2 * 86_400_000) {
        near.push(c);
      } else {
        rest.push(c);
      }
    }

    const sortDue = (list: OpeningRevisionCandidate[]) =>
      [...list].sort((a, b) => dueMs(a, now) - dueMs(b, now) || keyOf(a).localeCompare(keyOf(b)));

    const target = options.count > 0 ? options.count : Math.min(10, availableCount);
    const revisionSlots = Math.round(target * OPENING_INTELLIGENT_MIX.revisionShare);
    const newSlots = Math.max(0, target - revisionSlots);

    const revisionPool = [
      ...sortDue(overdue).map((c) => ({ candidate: c, reason: 'overdue' as const })),
      ...sortDue(due).map((c) => ({ candidate: c, reason: 'due' as const })),
      ...shuffle(
        fragile.map((c) => ({ candidate: c, reason: 'fragile' as const })),
        rng,
      ),
      ...sortDue(near).map((c) => ({ candidate: c, reason: 'near-due' as const })),
      ...shuffle(
        rest.map((c) => ({ candidate: c, reason: 'fallback' as const })),
        rng,
      ),
    ];
    const newPool = shuffle(
      neu.map((c) => ({ candidate: c, reason: 'new-line' as const })),
      rng,
    );

    if (revisionPool.length === 0 && newPool.length > 0) {
      notes.push('all-new');
      items = newPool;
    } else if (newPool.length === 0) {
      notes.push('no-new-lines');
      items = revisionPool;
    } else {
      const revTake = revisionPool.slice(0, Math.max(revisionSlots, 1));
      let neuTake = newPool.slice(0, newSlots);
      // If overdue pressure is high, shrink new share.
      if (overdue.length >= target) {
        neuTake = newPool.slice(0, Math.min(1, newSlots));
        notes.push('overdue-pressure');
      }
      items = shuffle([...revTake, ...neuTake], rng);
      // Fill remaining slots from leftover pools.
      const used = new Set(items.map((i) => keyOf(i.candidate)));
      for (const extra of [...revisionPool, ...newPool]) {
        if (items.length >= target) break;
        if (used.has(keyOf(extra.candidate))) continue;
        items.push(extra);
        used.add(keyOf(extra.candidate));
      }
    }

    if (overdue.length + due.length === 0) {
      notes.push('no-due');
    }
  }

  // Deduplicate while preserving order.
  const seen = new Set<string>();
  const deduped: OpeningSessionPlanItem[] = [];
  for (const item of items) {
    const k = keyOf(item.candidate);
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(item);
  }

  return {
    strategy: options.strategy,
    exerciseMode: candidates[0]?.state.exerciseMode ?? 'review',
    items: takeCount(deduped, options.count),
    requestedCount: options.count,
    availableCount,
    notes,
  };
}

/** Bound retries of a failed line inside an active session queue. */
export function canRequeueFailedLine(
  lineKey: string,
  retryCounts: ReadonlyMap<string, number>,
): boolean {
  return (retryCounts.get(lineKey) ?? 0) < OPENING_SESSION_MAX_RETRY_PER_LINE;
}
