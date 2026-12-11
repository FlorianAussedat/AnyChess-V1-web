import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningLineIdentity } from '../openingStats/types.ts';

export type ScoreCompletion = {
  credit: 'full' | 'partial-from-join' | 'withheld';
  expectedPlies: number;
  observedPlies: number;
  contentRevision: number;
};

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
  completion?: ScoreCompletion;
  action?: { ply: number; detail?: 'basic' | 'precise' | 'move' | 'line'; san?: string };
  durationMs?: number;
};

export type ScoreResult = {
  id: string;
  episodeId: string;
  line: OpeningLineIdentity;
  mode: ScoreEvent['mode'];
  startedAt: number;
  endedAt: number;
  knowledge: ScoreEvent['knowledge'];
  eligible: boolean;
  completed: boolean;
  wrong: number;
  hints: number;
  revealed: boolean;
  bonus: number;
  delta: number;
  version: 1;
  durationMs: number | null;
  attempts: ScoreEvent[];
};

export function revisionDelta(bonus: number, wrong: number, hints: number, revealed: boolean) {
  return revealed ? -10 : Math.max(-10, bonus - 3 * wrong - 2 * hints);
}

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
        startedAt: event.at, endedAt: event.at, knowledge: event.knowledge, eligible: false,
        completed: false, wrong: 0, hints: 0, revealed: false, bonus: 0, delta: 0,
        version: event.rulesVersion, durationMs: null, attempts: [],
      };
      byLine.set(id, result);
      initialAttempts.set(id, event.attemptId);
    }
    result.attempts.push(event);
    if (event.kind === 'knowledge') {
      if (initialAttempts.get(id) === event.attemptId) result.knowledge = event.knowledge;
      continue;
    }
    if (event.kind !== 'start') result.endedAt = event.at;
    if (event.durationMs !== undefined) result.durationMs = (result.durationMs ?? 0) + event.durationMs;
    if (event.kind === 'wrong') result.wrong++;
    if (event.kind === 'hint') result.hints++;
    if (event.kind === 'reveal') result.revealed = true;
    if (event.kind === 'complete' && event.completion) {
      const proof = event.completion;
      const proven = proof.expectedPlies > 0 && proof.expectedPlies === proof.observedPlies;
      result.completed ||= proven;
      result.eligible ||= proven && proof.credit === 'full' &&
        proof.contentRevision === result.line.contentRevision;
    }
  }
  return [...byLine.values()].filter(r => r.attempts.some(e => e.kind !== 'start' && e.kind !== 'knowledge')).map(r => {
    const bonus = r.eligible && r.knowledge !== undefined ? (r.knowledge === 'acquired' ? 1 : 10) : 0;
    return { ...r, bonus, delta: revisionDelta(bonus, r.wrong, r.hints, r.revealed) };
  }).sort((a, b) => a.endedAt - b.endedAt || a.id.localeCompare(b.id));
}

export type ScoreSummary = Omit<ScoreResult, 'attempts'>;

export function scorePeriod<T extends ScoreSummary>(results: readonly T[], start: number, end: number) {
  let balance = 0;
  let record = 0;
  for (const result of results) {
    if (result.endedAt >= start) break;
    balance += result.delta;
    record = Math.max(record, balance);
  }
  const opening = balance;
  const points = [{ at: start, balance }];
  const entries = results.filter(r => r.endedAt >= start && r.endedAt <= end);
  for (const result of entries) {
    balance += result.delta;
    record = Math.max(record, balance);
    points.push({ at: result.endedAt, balance });
  }
  points.push({ at: end, balance });
  return { points, opening, balance, change: balance - opening, record, entries };
}

export function scoreQuality(entries: readonly ScoreSummary[], mode?: ScoreEvent['mode']) {
  const episodes = new Map<string, {
    completed: boolean;
    wrong: number;
    hints: number;
    revealed: boolean;
    mode: ScoreEvent['mode'];
    startedAt: number;
    durationMs: number | null;
  }>();
  for (const r of entries) {
    const row = episodes.get(r.episodeId) ?? {
      completed: false, wrong: 0, hints: 0, revealed: false,
      mode: r.mode, startedAt: r.startedAt, durationMs: null,
    };
    if (r.startedAt < row.startedAt) {
      row.startedAt = r.startedAt;
      row.mode = r.mode;
    }
    row.completed ||= r.completed;
    row.wrong += r.wrong;
    row.hints += r.hints;
    row.revealed ||= r.revealed;
    episodes.set(r.episodeId, row);
    if (r.durationMs !== null) row.durationMs = (row.durationMs ?? 0) + r.durationMs;
  }
  const result = { perfect: 0, corrected: 0, assisted: 0, revealed: 0,
    hints: 0, reveals: 0, ended: 0, interruptions: 0, activeMs: null as number | null };
  for (const exercise of episodes.values()) {
    if (mode && exercise.mode !== mode) continue;
    if (exercise.durationMs !== null) result.activeMs = (result.activeMs ?? 0) + exercise.durationMs;
    result.hints += exercise.hints;
    if (exercise.revealed) result.reveals++;
    if (!exercise.completed) {
      result.interruptions++;
      continue;
    }
    result.ended++;
    if (exercise.revealed) result.revealed++;
    else if (exercise.hints) result.assisted++;
    else if (exercise.wrong) result.corrected++;
    else result.perfect++;
  }
  return result;
}
