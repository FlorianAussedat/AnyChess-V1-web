/** Injectable clock for spaced-repetition tests (no real-day waits). */
export type OpeningRevisionClock = {
  nowMs: () => number;
  nowIso: () => string;
};

export function systemOpeningRevisionClock(): OpeningRevisionClock {
  return {
    nowMs: () => Date.now(),
    nowIso: () => new Date().toISOString(),
  };
}

export function fixedOpeningRevisionClock(iso: string): OpeningRevisionClock {
  const ms = Date.parse(iso);
  const safe = Number.isNaN(ms) ? Date.now() : ms;
  return {
    nowMs: () => safe,
    nowIso: () => new Date(safe).toISOString(),
  };
}

export function advanceIso(iso: string, deltaMs: number): string {
  return new Date(Date.parse(iso) + deltaMs).toISOString();
}

export function daysToMs(days: number): number {
  return Math.max(0, days) * 86_400_000;
}
