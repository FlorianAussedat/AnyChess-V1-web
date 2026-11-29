/**
 * Classic-vs-computer time controls. Extensible catalog — no custom cadence yet.
 */

export type ClassicTimeControlId = 'unlimited' | 'bullet' | 'blitz' | 'rapid';

export type ClassicTimeControl = {
  id: ClassicTimeControlId;
  /** Initial clock for each side, milliseconds. 0 = unlimited (no clocks). */
  initialMs: number;
  /** Increment added after each legal committed move, milliseconds. */
  incrementMs: number;
  /** PGN TimeControl header when timed. */
  pgnTag: string | null;
};

export const CLASSIC_TIME_CONTROLS: readonly ClassicTimeControl[] = [
  {
    id: 'unlimited',
    initialMs: 0,
    incrementMs: 0,
    pgnTag: null,
  },
  {
    id: 'bullet',
    initialMs: 60_000,
    incrementMs: 1_000,
    pgnTag: '60+1',
  },
  {
    id: 'blitz',
    initialMs: 180_000,
    incrementMs: 2_000,
    pgnTag: '180+2',
  },
  {
    id: 'rapid',
    initialMs: 600_000,
    incrementMs: 2_000,
    pgnTag: '600+2',
  },
] as const;

export const DEFAULT_CLASSIC_TIME_CONTROL_ID: ClassicTimeControlId = 'unlimited';

export function isClassicTimeControlId(value: unknown): value is ClassicTimeControlId {
  return (
    value === 'unlimited' ||
    value === 'bullet' ||
    value === 'blitz' ||
    value === 'rapid'
  );
}

export function getClassicTimeControl(
  id: string | null | undefined,
): ClassicTimeControl {
  const found = CLASSIC_TIME_CONTROLS.find((c) => c.id === id);
  return found ?? CLASSIC_TIME_CONTROLS[0]!;
}

export function classicTimeControlIsTimed(control: ClassicTimeControl): boolean {
  return control.initialMs > 0;
}
