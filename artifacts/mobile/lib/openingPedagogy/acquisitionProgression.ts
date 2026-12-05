/**
 * Acquisition progression chart — chronological replay of pedagogical states.
 * Does not extrapolate past states from the current snapshot; only ledger history.
 */
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  derivePedagogicalStates,
  countPedagogicalStates,
  acquiredPercent,
} from './derivePedagogicalState.ts';
import { filterSessionsByPeriod, type StatsPeriod } from '../openingStats/aggregate.ts';
import type { PedagogicalStateCounts } from './types.ts';

export type AcquisitionProgressionPoint = {
  atIso: string;
  label: string;
  acquired: number;
  learning: number;
  consolidate: number;
  unworked: number;
  total: number;
  acquiredPercent: number | null;
};

export type AcquisitionProgressionResult = {
  points: AcquisitionProgressionPoint[];
  /**
   * Documented limits: contentRevision existence / past repertoire membership
   * cannot always be reconstructed from the ledger alone.
   */
  limitations: string[];
};

function localDayLabel(iso: string): string {
  const date = new Date(iso);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

/**
 * Replay acquisitions along session end dates (unique days with activity).
 * Empty-activity days are omitted (not plotted as failures).
 */
export function buildAcquisitionProgression(input: {
  sessions: readonly OpeningTrainingSession[];
  events?: readonly OpeningMoveAttemptEvent[];
  lines: readonly { fileId: string; pathId: string; contentRevision?: number }[];
  modes?: readonly OpeningExerciseModeId[];
  legacyBinaryHistoryByLine?: ReadonlyMap<string, readonly unknown[]>;
  /** Cap samples for large histories (keep first + last + evenly spaced). */
  maxPoints?: number;
  period?: StatsPeriod;
  nowMs?: number;
}): AcquisitionProgressionResult {
  const limitations: string[] = [
    'Past repertoire membership is not reconstructed — only currently scoped lines are projected.',
    'contentRevision filtering uses the current revision map; historical intermediate revisions may be under-counted.',
    'No data is invented before the earliest ledger session.',
  ];

  const modes = input.modes;
  const ordered = [...input.sessions]
    .filter((s) => !modes || modes.includes(s.exerciseMode))
    .sort((a, b) => {
      const at = a.endedAtIso || a.startedAtIso;
      const bt = b.endedAtIso || b.startedAtIso;
      if (at !== bt) return at.localeCompare(bt);
      return a.id.localeCompare(b.id);
    });

  if (ordered.length === 0 || input.lines.length === 0) {
    return { points: [], limitations };
  }

  const dayEnds = new Map<string, string>();
  for (const s of (input.period ? filterSessionsByPeriod(ordered, input.period) : ordered)) {
    const at = s.endedAtIso || s.startedAtIso;
    if (input.nowMs != null && Date.parse(at) > input.nowMs) continue;
    const local = localDayLabel(at);
    let day = input.period?.kind === 'all' ? local.slice(0, 7) : local;
    if (input.period?.kind === 'lastDays' && input.period.days >= 90) {
      const date = new Date(at);
      date.setDate(date.getDate() - (date.getDay() + 6) % 7);
      day = localDayLabel(date.toISOString());
    }
    const prev = dayEnds.get(day);
    if (!prev || at > prev) dayEnds.set(day, at);
  }
  let sampleIsos = [...dayEnds.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, iso]) => iso);

  const maxPoints = input.maxPoints ?? 60;
  if (sampleIsos.length > maxPoints) {
    const picked: string[] = [];
    const last = sampleIsos.length - 1;
    for (let i = 0; i < maxPoints; i += 1) {
      const idx = Math.round((i * last) / (maxPoints - 1));
      picked.push(sampleIsos[idx]!);
    }
    sampleIsos = [...new Set(picked)];
  }

  const points: AcquisitionProgressionPoint[] = [];
  for (const asOfIso of sampleIsos) {
    const states = derivePedagogicalStates({
      sessions: input.sessions,
      events: input.events,
      lines: input.lines,
      modes,
      asOfIso,
    });
    const counts: PedagogicalStateCounts = countPedagogicalStates(states.values());
    points.push({
      atIso: asOfIso,
      label: localDayLabel(asOfIso),
      acquired: counts.acquired,
      learning: counts.learning,
      consolidate: counts.consolidate,
      unworked: counts.unworked,
      total: counts.total,
      acquiredPercent: acquiredPercent(counts),
    });
  }

  return { points, limitations };
}
