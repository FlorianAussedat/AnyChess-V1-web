/**
 * Lot 05 — Mon entraînement programme builder.
 * Reuses openingRevision selection + pedagogy / frequent-error aggregates.
 * Never invents a parallel ranking algorithm.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningExerciseModeId, OpeningMoveAttemptEvent } from '../openingStats/types.ts';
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

export function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function startOfLocalDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Add whole local calendar days (DST-safe via Date.setDate). */
export function addLocalCalendarDays(startOfDayMs: number, days: number): number {
  const d = new Date(startOfDayMs);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Calendar-day distance from `fromStartMs` (start of day) to due day. Negative = overdue. */
export function localCalendarDayOffset(dueMs: number, fromStartMs: number): number {
  const dueStart = startOfLocalDayMs(dueMs);
  // Walk day by day for correctness across DST (max ~400 days searched).
  if (dueStart === fromStartMs) return 0;
  if (dueStart > fromStartMs) {
    for (let i = 1; i <= 400; i += 1) {
      if (addLocalCalendarDays(fromStartMs, i) === dueStart) return i;
    }
    return Math.round((dueStart - fromStartMs) / 86_400_000);
  }
  for (let i = 1; i <= 400; i += 1) {
    if (addLocalCalendarDays(dueStart, i) === fromStartMs) return -i;
  }
  return -Math.round((fromStartMs - dueStart) / 86_400_000);
}

export function daysOverdueCalendar(nextDueAtIso: string | null, nowMs: number): number {
  if (!nextDueAtIso) return 0;
  const due = Date.parse(nextDueAtIso);
  if (Number.isNaN(due)) return 0;
  const offset = localCalendarDayOffset(due, startOfLocalDayMs(nowMs));
  return offset < 0 ? Math.abs(offset) : 0;
}

/**
 * Filter candidates already expected to be scoped by the loader; keep a
 * defensive side/folder check for pure unit tests.
 * Folder id here means exact folder — recursive expansion happens in the loader.
 */
function filterCandidates(
  candidates: readonly OpeningRevisionCandidate[],
  scope: TrainingScopeFilter,
  folderIdSet?: ReadonlySet<string> | null,
): OpeningRevisionCandidate[] {
  return candidates.filter((c) => {
    if (scope.side !== 'all' && c.side !== scope.side) return false;
    if (folderIdSet && folderIdSet.size > 0 && !folderIdSet.has(c.folderId)) return false;
    if (!folderIdSet && scope.folderId && c.folderId !== scope.folderId) return false;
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

/**
 * Seven local calendar days starting today.
 * Overdue lines are folded into today's bar (`overdueCount`) and counted in
 * `count` so the workload of “today” is visible — they are never dropped.
 */
export function buildDueSchedule(
  candidates: readonly OpeningRevisionCandidate[],
  nowMs: number,
  days = 7,
): DueScheduleDay[] {
  const start = startOfLocalDayMs(nowMs);
  const buckets: DueScheduleDay[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const dayStart = addLocalCalendarDays(start, offset);
    buckets.push({
      dayKey: localDayKey(dayStart),
      offset,
      count: 0,
      lineKeys: [],
      overdueCount: offset === 0 ? 0 : undefined,
      overdueLineKeys: offset === 0 ? [] : undefined,
      laterTodayCount: offset === 0 ? 0 : undefined,
    });
  }
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c.state.nextDueAtIso) continue;
    const due = Date.parse(c.state.nextDueAtIso);
    if (Number.isNaN(due)) continue;
    const offset = localCalendarDayOffset(due, start);
    const k = keyOf(c);
    if (offset < 0) {
      // Overdue → today's workload.
      const today = buckets[0]!;
      if (seen.has(`overdue:${k}`)) continue;
      seen.add(`overdue:${k}`);
      today.overdueLineKeys = today.overdueLineKeys ?? [];
      today.overdueLineKeys.push(k);
      today.overdueCount = (today.overdueCount ?? 0) + 1;
      if (!seen.has(`0:${k}`)) {
        seen.add(`0:${k}`);
        today.lineKeys.push(k);
        today.count += 1;
      }
      continue;
    }
    if (offset >= days) continue;
    if (seen.has(`${offset}:${k}`)) continue;
    seen.add(`${offset}:${k}`);
    const b = buckets[offset]!;
    b.lineKeys.push(k);
    b.count += 1;
    if (offset === 0 && due > nowMs) {
      b.laterTodayCount = (b.laterTodayCount ?? 0) + 1;
    }
  }
  return buckets;
}

function buildOverlap(
  candidates: readonly OpeningRevisionCandidate[],
  nowMs: number,
  frequent: readonly FrequentErrorCandidate[],
  pedagogy: ReadonlyMap<string, PedagogicalLineState>,
  candidateKeys: ReadonlySet<string>,
): ProgrammeOverlapIndicators {
  let overdue = 0;
  let dueToday = 0;
  let fragile = 0;
  let neverEvaluated = 0;
  let withoutDue = 0;
  const start = startOfLocalDayMs(nowMs);
  for (const c of candidates) {
    if (c.state.status === 'new' || c.state.scorePercent == null) neverEvaluated += 1;
    if (c.state.status === 'fragile') fragile += 1;
    if (!c.state.nextDueAtIso) {
      withoutDue += 1;
      continue;
    }
    const due = Date.parse(c.state.nextDueAtIso);
    if (Number.isNaN(due)) {
      withoutDue += 1;
      continue;
    }
    const offset = localCalendarDayOffset(due, start);
    if (offset < 0) overdue += 1;
    else if (offset === 0 && due <= nowMs) overdue += 1;
    else if (offset === 0 && due > nowMs) dueToday += 1;
  }

  const currentFe = frequent.filter(
    (f) => f.status === 'current' && candidateKeys.has(openingStatsLineKey(f.fileId, f.pathId)),
  );
  const frequentErrorLines = new Set(
    currentFe.map((f) => openingStatsLineKey(f.fileId, f.pathId)),
  ).size;
  const frequentErrorPositions = currentFe.length;

  let consolidatePedagogy = 0;
  for (const st of pedagogy.values()) {
    if (candidateKeys.has(openingStatsLineKey(st.fileId, st.pathId)) && st.state === 'consolidate') {
      consolidatePedagogy += 1;
    }
  }
  return {
    overdue,
    dueToday,
    fragile,
    frequentErrorLines,
    frequentErrorPositions,
    neverEvaluated,
    consolidatePedagogy,
    withoutDue,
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
  const days = daysOverdueCalendar(c.state.nextDueAtIso, nowMs);
  const freq = frequentByLine.get(keyOf(c));
  const recentAssisted = c.state.outcomeHistory.slice(-3).includes('assisted');
  const recentReveal = c.state.outcomeHistory.slice(-3).includes('revealed');
  const reason = reasonFromSelection(item.reason, {
    daysOverdue: days,
    recentAssisted,
    recentReveal,
    fragile: c.state.status === 'fragile',
    errorCount: freq?.presentationsWithError,
  });
  // Prefer frequent-errors surface reason when engine picked fragile/FE and line is current FE.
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
  /** Pre-expanded recursive folder id set from the loader. */
  folderIdSet?: ReadonlySet<string> | null;
  folderNames?: ReadonlyMap<string, string>;
  learningSuggestions?: LearningSuggestion[];
  noActivation?: boolean;
  exerciseMode?: OpeningExerciseModeId;
  clock?: OpeningRevisionClock;
  rng?: () => number;
  recommendationLimit?: number;
  loadError?: string | null;
}): IntelligentTrainingProgramme {
  const clock = input.clock ?? systemOpeningRevisionClock();
  const nowMs = clock.nowMs();
  const scope = input.scope ?? { side: 'all' };
  const exerciseMode: OpeningExerciseModeId = input.exerciseMode ?? 'play';
  const scoped = filterCandidates(input.candidates, scope, input.folderIdSet);
  const folderNames = input.folderNames ?? new Map();
  const pedagogy = input.pedagogicalStates ?? new Map();
  const candidateKeys = new Set(scoped.map((c) => keyOf(c)));

  // Frequent errors: keep threshold ≥3; restrict to existing activated scoped lines
  // and current content revision when possible.
  const revisionByLine = new Map(
    scoped.map((c) => [keyOf(c), c.contentRevision] as const),
  );
  const scopedEvents = input.events.filter((e) => {
    const k = openingStatsLineKey(e.line.fileId, e.line.pathId);
    if (!candidateKeys.has(k)) return false;
    // Mode-scoped FE: keep matching mode (+ legacy `review` when present).
    if (
      e.exerciseMode &&
      e.exerciseMode !== exerciseMode &&
      e.exerciseMode !== 'review'
    ) {
      return false;
    }
    const rev = revisionByLine.get(k);
    if (rev != null && e.line.contentRevision !== rev) return false;
    return true;
  });
  const frequent = buildFrequentErrorCandidates({ events: scopedEvents });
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

  const fragilityScores = computeFragilityScores(scopedEvents, exerciseMode, nowMs);
  const plan = buildOpeningSessionPlan({
    strategy: 'intelligent',
    candidates: scoped,
    count: OPENING_SESSION_LENGTH_FREE,
    clock,
    rng: input.rng,
    fragilityScores,
  });
  // Align plan exerciseMode with the dashboard mode (SRS states used).
  plan.exerciseMode = exerciseMode;

  const limit = input.recommendationLimit ?? 8;
  const recommendations = plan.items
    .slice(0, limit)
    .map((item) => enrichRecommendation(item, nowMs, frequentByLine, folderNames));

  const exclusive = buildExclusive(scoped, nowMs, frequentLineKeys);
  const overlap = buildOverlap(scoped, nowMs, frequent, pedagogy, candidateKeys);
  const schedule = buildDueSchedule(scoped, nowMs, 7);

  const notes = [...plan.notes];
  const noDue = notes.includes('no-due');
  const emptyPool = scoped.length === 0;
  const noActivation = input.noActivation === true || (emptyPool && !input.loadError);
  const insufficientStats =
    scoped.every((c) => c.state.outcomeHistory.length === 0) && scoped.length > 0;

  return {
    scope,
    exerciseMode,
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
    loadError: input.loadError ?? null,
  };
}
