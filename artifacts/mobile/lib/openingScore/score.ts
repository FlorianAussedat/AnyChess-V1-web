import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningLineIdentity } from '../openingStats/types.ts';
import { OPENING_SRS_INDEPENDENT_GAP_MS } from '../openingRevision/config.ts';

export type ScoreCompletion = {
  credit: 'full' | 'partial-from-join' | 'withheld';
  expectedPlies: number;
  observedPlies: number;
  contentRevision: number;
};

export type ScoreBonusReason =
  | 'awarded'
  | 'not-due'
  | 'recent-bonus'
  | 'knowledge-unavailable'
  | 'ineligible-completion'
  | 'none';

export type ScoreEvent = {
  episodeId: string;
  rulesVersion: 1;
  attemptId: string;
  sequence: number;
  at: number;
  mode: 'play' | 'recite';
  line: OpeningLineIdentity | null;
  kind: 'start' | 'knowledge' | 'progress' | 'wrong' | 'hint' | 'reveal' | 'complete' | 'interrupt' | 'leave';
  knowledge?: 'acquired' | 'consolidate' | 'learning' | 'unworked';
  /** SRS due/overdue at presentation. null = mastery projection unavailable. */
  srsDue?: boolean | null;
  /** Exact deadline used to deduplicate one SRS opportunity across devices. */
  srsDueAt?: number;
  completion?: ScoreCompletion;
  action?: { ply: number; detail?: 'basic' | 'precise' | 'move' | 'line'; san?: string };
  durationMs?: number;
};

export type ScoreModeSlice = {
  wrong: number;
  hints: number;
  revealed: boolean;
  durationMs: number | null;
  /** Full-credit proven completion observed in this mode. */
  eligibleComplete: boolean;
  /** Mode saw a close without a full-credit completion. */
  interrupted: boolean;
};

export type ScoreResult = {
  id: string;
  episodeId: string;
  line: OpeningLineIdentity;
  mode: ScoreEvent['mode'];
  startedAt: number;
  /** First scoring close used for period charts (retries do not move the bucket). */
  accountedAt: number;
  endedAt: number;
  knowledge: ScoreEvent['knowledge'];
  srsDue: boolean | null | undefined;
  srsDueAt?: number;
  eligible: boolean;
  completed: boolean;
  credit: ScoreCompletion['credit'] | null;
  wrong: number;
  hints: number;
  revealed: boolean;
  bonus: number;
  bonusReason: ScoreBonusReason;
  delta: number;
  version: 1;
  durationMs: number | null;
  byMode: Record<ScoreEvent['mode'], ScoreModeSlice>;
  attempts: ScoreEvent[];
};

export function revisionDelta(bonus: number, wrong: number, hints: number, revealed: boolean) {
  return revealed ? -10 : Math.max(-10, bonus - 3 * wrong - 2 * hints);
}

function emptyModeSlice(): ScoreModeSlice {
  return {
    wrong: 0, hints: 0, revealed: false, durationMs: null,
    eligibleComplete: false, interrupted: false,
  };
}

function classifyExclusive(slice: {
  eligible: boolean;
  completed: boolean;
  wrong: number;
  hints: number;
  revealed: boolean;
}): 'perfect' | 'corrected' | 'assisted' | 'revealed' | 'interrupted' {
  if (!slice.eligible || !slice.completed) return 'interrupted';
  if (slice.revealed) return 'revealed';
  if (slice.hints) return 'assisted';
  if (slice.wrong) return 'corrected';
  return 'perfect';
}

/**
 * Bonus eligibility (score-only; does not write SRS):
 * - Full-credit completion required.
 * - Knowledge snapshot required.
 * - Acquired: +1 only when SRS was due/overdue at presentation.
 * - Other states: +10 at most once per line per OPENING_SRS_INDEPENDENT_GAP_MS
 *   across episodes (retries in the same episode already share one result).
 * Manual early revision remains allowed; penalties always apply.
 */
export function projectScores(events: readonly ScoreEvent[]): ScoreResult[] {
  const byLine = new Map<string, ScoreResult>();
  const seen = new Set<string>();
  const initialAttempts = new Map<string, string>();
  const ordered = [...events].sort((a, b) => a.at - b.at ||
    a.attemptId.localeCompare(b.attemptId) || a.sequence - b.sequence);
  for (const event of ordered) {
    const eventId = JSON.stringify([event.attemptId, event.sequence]);
    if (seen.has(eventId)) continue;
    seen.add(eventId);
    if (event.kind === 'leave' || !event.line) continue;
    const id = JSON.stringify([event.episodeId, openingStatsLineKey(event.line.fileId, event.line.pathId)]);
    let result = byLine.get(id);
    if (!result) {
      result = {
        id, episodeId: event.episodeId, line: event.line, mode: event.mode,
        startedAt: event.at, accountedAt: event.at, endedAt: event.at,
        knowledge: event.knowledge, srsDue: event.srsDue, srsDueAt: event.srsDueAt, eligible: false,
        completed: false, credit: null, wrong: 0, hints: 0, revealed: false,
        bonus: 0, bonusReason: 'none', delta: 0, version: event.rulesVersion,
        durationMs: null,
        byMode: { play: emptyModeSlice(), recite: emptyModeSlice() },
        attempts: [],
      };
      byLine.set(id, result);
      initialAttempts.set(id, event.attemptId);
    }
    result.attempts.push(event);
    const modeSlice = result.byMode[event.mode];
    if (event.kind === 'knowledge') {
      if (initialAttempts.get(id) === event.attemptId) {
        result.knowledge = event.knowledge;
        if (event.srsDue !== undefined) result.srsDue = event.srsDue;
        result.srsDueAt = event.srsDueAt;
      }
      continue;
    }
    if (event.kind !== 'start') {
      result.endedAt = event.at;
      if (result.accountedAt === result.startedAt &&
        (event.kind === 'wrong' || event.kind === 'hint' || event.kind === 'reveal' ||
          event.kind === 'complete' || event.kind === 'interrupt')) {
        result.accountedAt = event.at;
      }
    }
    if (event.durationMs !== undefined) {
      result.durationMs = (result.durationMs ?? 0) + event.durationMs;
      modeSlice.durationMs = (modeSlice.durationMs ?? 0) + event.durationMs;
    }
    if (event.kind === 'wrong') {
      result.wrong++;
      modeSlice.wrong++;
    }
    if (event.kind === 'hint') {
      result.hints++;
      modeSlice.hints++;
    }
    if (event.kind === 'reveal') {
      result.revealed = true;
      modeSlice.revealed = true;
    }
    if (event.kind === 'complete' && event.completion) {
      const proof = event.completion;
      result.credit = proof.credit;
      const proven = proof.expectedPlies > 0 && proof.expectedPlies === proof.observedPlies;
      result.completed ||= proven;
      const full = proven && proof.credit === 'full' &&
        proof.contentRevision === result.line.contentRevision;
      result.eligible ||= full;
      if (full) modeSlice.eligibleComplete = true;
      else modeSlice.interrupted = true;
    }
    if (event.kind === 'interrupt') modeSlice.interrupted = true;
  }

  const drafted = [...byLine.values()]
    .filter(r => r.attempts.some(e => e.kind !== 'start' && e.kind !== 'knowledge'))
    .sort((a, b) => a.accountedAt - b.accountedAt || a.id.localeCompare(b.id));

  const lastBonusAtByLine = new Map<string, number>();
  const awardedDeadlines = new Set<string>();
  return drafted.map(r => {
    const lineKey = openingStatsLineKey(r.line.fileId, r.line.pathId);
    let bonus = 0;
    let bonusReason: ScoreBonusReason = 'none';
    if (!r.eligible) {
      bonusReason = r.completed ? 'ineligible-completion' : 'none';
    } else if (r.knowledge === undefined) {
      bonusReason = 'knowledge-unavailable';
    } else if (r.knowledge === 'acquired') {
      if (r.srsDue === null || r.srsDue === undefined) bonusReason = 'knowledge-unavailable';
      else if (!r.srsDue) bonusReason = 'not-due';
      else {
        const deadline = r.srsDueAt === undefined ? undefined :
          JSON.stringify([lineKey, r.line.contentRevision, r.srsDueAt]);
        if (deadline !== undefined && awardedDeadlines.has(deadline)) {
          bonusReason = 'recent-bonus';
        } else {
          bonus = 1;
          bonusReason = 'awarded';
          if (deadline !== undefined) awardedDeadlines.add(deadline);
        }
      }
    } else {
      const previous = lastBonusAtByLine.get(lineKey);
      if (previous != null && r.accountedAt - previous < OPENING_SRS_INDEPENDENT_GAP_MS) {
        bonusReason = 'recent-bonus';
      } else {
        bonus = 10;
        bonusReason = 'awarded';
      }
    }
    if (bonusReason === 'awarded') lastBonusAtByLine.set(lineKey, r.accountedAt);
    return { ...r, bonus, bonusReason, delta: revisionDelta(bonus, r.wrong, r.hints, r.revealed) };
  }).sort((a, b) => a.accountedAt - b.accountedAt || a.id.localeCompare(b.id));
}

export type ScoreSummary = Omit<ScoreResult, 'attempts'>;

export function scorePeriod<T extends Pick<ScoreSummary, 'accountedAt' | 'delta'>>(
  results: readonly T[],
  start: number,
  end: number,
) {
  const ordered = [...results].sort((a, b) => a.accountedAt - b.accountedAt);
  let balance = 0;
  let record = 0;
  for (const result of ordered) {
    if (result.accountedAt >= start) break;
    balance += result.delta;
    record = Math.max(record, balance);
  }
  const opening = balance;
  const points = [{ at: start, balance }];
  const entries = ordered.filter(r => r.accountedAt >= start && r.accountedAt <= end);
  for (const result of entries) {
    balance += result.delta;
    record = Math.max(record, balance);
    points.push({ at: result.accountedAt, balance });
  }
  points.push({ at: end, balance });
  return { points, opening, balance, change: balance - opening, record, entries };
}

export function scoreQuality(entries: readonly ScoreSummary[], mode?: ScoreEvent['mode']) {
  const result = {
    perfect: 0, corrected: 0, assisted: 0, revealed: 0,
    hints: 0, reveals: 0, ended: 0, interruptions: 0, activeMs: null as number | null,
  };

  if (mode) {
    for (const entry of entries) {
      const slice = entry.byMode?.[mode] ?? emptyModeSlice();
      if (!slice.eligibleComplete && !slice.interrupted &&
        slice.wrong === 0 && slice.hints === 0 && !slice.revealed && slice.durationMs == null) {
        continue;
      }
      if (slice.durationMs !== null) result.activeMs = (result.activeMs ?? 0) + slice.durationMs;
      result.hints += slice.hints;
      if (slice.revealed) result.reveals++;
      const kind = classifyExclusive({
        eligible: slice.eligibleComplete,
        completed: slice.eligibleComplete,
        wrong: slice.wrong,
        hints: slice.hints,
        revealed: slice.revealed,
      });
      if (kind === 'interrupted') {
        result.interruptions++;
        continue;
      }
      result.ended++;
      result[kind]++;
    }
    return result;
  }

  const episodes = new Map<string, ScoreSummary[]>();
  for (const entry of entries) {
    const list = episodes.get(entry.episodeId) ?? [];
    list.push(entry);
    episodes.set(entry.episodeId, list);
  }
  for (const group of episodes.values()) {
    const aggregate = {
      eligible: group.some(r => r.eligible),
      completed: group.some(r => r.completed && r.eligible),
      wrong: group.reduce((n, r) => n + r.wrong, 0),
      hints: group.reduce((n, r) => n + r.hints, 0),
      revealed: group.some(r => r.revealed),
      durationMs: group.reduce<number | null>((n, r) => {
        if (r.durationMs == null) return n;
        return (n ?? 0) + r.durationMs;
      }, null),
    };
    if (aggregate.durationMs !== null) {
      result.activeMs = (result.activeMs ?? 0) + aggregate.durationMs;
    }
    result.hints += aggregate.hints;
    if (aggregate.revealed) result.reveals++;
    const kind = classifyExclusive(aggregate);
    if (kind === 'interrupted') {
      result.interruptions++;
      continue;
    }
    result.ended++;
    result[kind]++;
  }
  return result;
}
