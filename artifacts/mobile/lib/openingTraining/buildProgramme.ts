/**
 * Lot 05 — Mon entraînement programme builder.
 * Reuses openingRevision selection + pedagogy / frequent-error aggregates.
 * Never invents a parallel ranking algorithm.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import {
  buildOpeningSessionPlan,
  OPENING_SESSION_LENGTH_FREE,
} from '../openingRevision/index.ts';
import type {
  OpeningRevisionCandidate,
  OpeningSelectionReason,
} from '../openingRevision/types.ts';
import type { OpeningRevisionClock } from '../openingRevision/clock.ts';
import { systemOpeningRevisionClock } from '../openingRevision/clock.ts';
import { computeFragilityScores } from '../openingRevision/fragility.ts';
import type { PedagogicalLineState } from '../openingPedagogy/types.ts';
import {
  buildFrequentErrorCandidates,
  type FrequentErrorCandidate,
} from '../openingStatsDashboard/frequentErrorCandidates.ts';
import { reasonFromSelection } from './reasonCodes.ts';
import type {
  DueScheduleDay,
  IntelligentTrainingProgramme,
  LearningSuggestion,
  ProgrammeExclusiveCounts,
  ProgrammeOverlapIndicators,
  TrainingRecommendation,
  TrainingScopeFilter,
} from './types.ts';

function keyOf(c: { fileId: string; pathId: string }): string {
  return openingStatsLineKey(c.fileId, c.pathId);
}

function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfLocalDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function daysOverdue(nextDueAtIso: string | null, nowMs: number): number {
  if (!nextDueAtIso) return 0;
  const due = Date.parse(nextDueAtIso);
  if (Number.isNaN(due) || nowMs < due) return 0;
  return Math.max(1, Math.floor((nowMs - due) / 86_400_000));
}

function filterCandidates(
  candidates: readonly OpeningRevisionCandidate[],
  scope: TrainingScopeFilter,
): OpeningRevisionCandidate[] {
  return candidates.filter((c) => {
    if (scope.side !== 'all' && c.side !== scope.side) return false;
    if (scope.folderId && c.folderId !== scope.folderId) return false;
    return true;
  });
}

/**
 * Exclusive bucket assignment — one primary counter per line.
 * Priority: overdue/due → frequentErrors → fragile → neverEvaluated → (none).
 */
export function assignExclusiveBucket(
  c: OpeningRevisionCandidate,
  nowMs: number,
  frequentLineKeys: ReadonlySet<string>,
): keyof ProgrammeExclusiveCounts | null {
  const due =
    c.state.status === 'due' ||
    (c.state.nextDueAtIso != null && Date.parse(c.state.nextDueAtIso) <= nowMs);
  if (due) return 'toReview';
  if (frequentLineKeys.has(keyOf(c))) return 'frequentErrors';
  if (c.state.status === 'fragile') return 'toConsolidate';
  if (c.state.status === 'new' || c.state.scorePercent == null) return 'toLearnActivated';
  return null;
}

export function buildDueSchedule(
  candidates: readonly OpeningRevisionCandidate[],
  nowMs: number,
  days = 7,
): DueScheduleDay[] {
  const start = startOfLocalDayMs(nowMs);
  const buckets: DueScheduleDay[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const dayStart = start + offset * 86_400_000;
    const dayKey = localDayKey(dayStart);
    buckets.push({ dayKey, offset, count: 0, lineKeys: [] });
  }
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c.state.nextDueAtIso) continue;
    const due = Date.parse(c.state.nextDueAtIso);
    if (Number.isNaN(due)) continue;
    const offset = Math.floor((startOfLocalDayMs(due) - start) / 86_400_000);
    if (offset < 0 || offset >= days) continue;
    const k = keyOf(c);
    if (seen.has(`${offset}:${k}`)) continue;
    seen.add(`${offset}:${k}`);
    const b = buckets[offset]!;
    b.lineKeys.push(k);
    b.count += 1;
  }
  return buckets;
}

function buildOverlap(
  candidates: readonly OpeningRevisionCandidate[],
  nowMs: number,
  frequent: readonly FrequentErrorCandidate[],
  pedagogy: ReadonlyMap<string, PedagogicalLineState>,
): ProgrammeOverlapIndicators {
  let overdue = 0;
  let dueToday = 0;
  let fragile = 0;
  let neverEvaluated = 0;
  const start = startOfLocalDayMs(nowMs);
  const endToday = start + 86_400_000;
  for (const c of candidates) {
    if (c.state.status === 'new' || c.state.scorePercent == null) neverEvaluated += 1;
    if (c.state.status === 'fragile') fragile += 1;
    if (!c.state.nextDueAtIso) continue;
    const due = Date.parse(c.state.nextDueAtIso);
    if (Number.isNaN(due)) continue;
    if (due < start) overdue += 1;
    else if (due < endToday || c.state.status === 'due') dueToday += 1;
  }
  const frequentErrors = new Set(
    frequent.filter((f) => f.status === 'current').map((f) => openingStatsLineKey(f.fileId, f.pathId)),
  ).size;
  let consolidatePedagogy = 0;
  for (const st of pedagogy.values()) {
    if (st.state === 'consolidate') consolidatePedagogy += 1;
  }
  return {
    overdue,
    dueToday,
    fragile,
    frequentErrors,
    neverEvaluated,
    consolidatePedagogy,
  };
}

function buildExclusive(
  candidates: readonly OpeningRevisionCandidate[],
  nowMs: number,
  frequentLineKeys: ReadonlySet<string>,
): ProgrammeExclusiveCounts {
  const counts: ProgrammeExclusiveCounts = {
    toReview: 0,
    toConsolidate: 0,
    frequentErrors: 0,
    toLearnActivated: 0,
  };
  for (const c of candidates) {
    const bucket = assignExclusiveBucket(c, nowMs, frequentLineKeys);
    if (bucket) counts[bucket] += 1;
  }
  return counts;
}

function enrichRecommendation(
  item: { candidate: OpeningRevisionCandidate; reason: OpeningSelectionReason },
  nowMs: number,
  frequentByLine: ReadonlyMap<string, FrequentErrorCandidate>,
  folderNames: ReadonlyMap<string, string>,
): TrainingRecommendation {
  const c = item.candidate;
  const days = daysOverdue(c.state.nextDueAtIso, nowMs);
  const freq = frequentByLine.get(keyOf(c));
  const recentAssisted = c.state.outcomeHistory.slice(-3).includes('assisted');
  const reason = reasonFromSelection(item.reason, {
    daysOverdue: days,
    recentAssisted,
    errorCount: freq?.presentationsWithError,
  });
  // Prefer frequent-errors surface reason when engine picked fragile but line is current FE.
  if (freq && (item.reason === 'fragile' || item.reason === 'frequent-errors')) {
    reason.code = 'frequent-errors';
    reason.errorCount = freq.presentationsWithError;
  }
  return {
    fileId: c.fileId,
    pathId: c.pathId,
    folderId: c.folderId,
    side: c.side,
    displayName: c.displayName,
    subtitle: folderNames.get(c.folderId) ?? c.displayName,
    reason,
    selectionReason: item.reason,
    nextDueAtIso: c.state.nextDueAtIso,
    contentRevision: c.contentRevision,
    pathSans: c.pathSans,
    candidate: c,
  };
}

/**
 * Pure programme projection for Mon entraînement.
 */
export function buildIntelligentTrainingProgramme(input: {
  candidates: readonly OpeningRevisionCandidate[];
  events: readonly OpeningMoveAttemptEvent[];
  pedagogicalStates?: ReadonlyMap<string, PedagogicalLineState>;
  scope?: TrainingScopeFilter;
  folderNames?: ReadonlyMap<string, string>;
  learningSuggestions?: LearningSuggestion[];
  noActivation?: boolean;
  clock?: OpeningRevisionClock;
  rng?: () => number;
  recommendationLimit?: number;
}): IntelligentTrainingProgramme {
  const clock = input.clock ?? systemOpeningRevisionClock();
  const nowMs = clock.nowMs();
  const scope = input.scope ?? { side: 'all' };
  const scoped = filterCandidates(input.candidates, scope);
  const folderNames = input.folderNames ?? new Map();
  const pedagogy = input.pedagogicalStates ?? new Map();

  const frequent = buildFrequentErrorCandidates({ events: input.events });
  const frequentLineKeys = new Set(
    frequent.filter((f) => f.status === 'current').map((f) => openingStatsLineKey(f.fileId, f.pathId)),
  );
  const frequentByLine = new Map<string, FrequentErrorCandidate>();
  for (const f of frequent) {
    if (f.status !== 'current') continue;
    const k = openingStatsLineKey(f.fileId, f.pathId);
    const prev = frequentByLine.get(k);
    if (!prev || f.presentationsWithError > prev.presentationsWithError) {
      frequentByLine.set(k, f);
    }
  }

  const fragilityScores = computeFragilityScores(input.events, 'play', nowMs);
  const plan = buildOpeningSessionPlan({
    strategy: 'intelligent',
    candidates: scoped,
    count: OPENING_SESSION_LENGTH_FREE,
    clock,
    rng: input.rng,
    fragilityScores,
  });

  const limit = input.recommendationLimit ?? 8;
  const recommendations = plan.items
    .slice(0, limit)
    .map((item) => enrichRecommendation(item, nowMs, frequentByLine, folderNames));

  const exclusive = buildExclusive(scoped, nowMs, frequentLineKeys);
  const overlap = buildOverlap(scoped, nowMs, frequent, pedagogy);
  const schedule = buildDueSchedule(scoped, nowMs, 7);

  const notes = [...plan.notes];
  const noDue = notes.includes('no-due');
  const emptyPool = scoped.length === 0;
  const noActivation = input.noActivation === true || emptyPool;
  const insufficientStats =
    scoped.every((c) => c.state.outcomeHistory.length === 0) && scoped.length > 0;

  return {
    scope,
    nowMs,
    exclusive,
    overlap,
    recommendations,
    schedule,
    learning: input.learningSuggestions ?? [],
    plan,
    notes,
    emptyPool,
    noActivation,
    noDue,
    insufficientStats,
  };
}
