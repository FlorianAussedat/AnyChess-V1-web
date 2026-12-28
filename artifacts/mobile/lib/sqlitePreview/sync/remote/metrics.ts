/**
 * Optional measurements of a sync cycle. A failing collector never changes the
 * outcome of the work being measured.
 */
export type SyncMeasure =
  | { kind: 'validate'; method: string; ms: number }
  | { kind: 'transaction'; waitMs: number; workMs: number; totalMs: number }
  | { kind: 'content'; reused: number; fetched: number };

export type SyncCollector<T> = (measure: T) => void;

export function collect<T>(collector: SyncCollector<T> | undefined, measure: () => T): void {
  if (!collector) return;
  try {
    const result = collector(measure()) as unknown;
    if (result && typeof (result as Promise<unknown>).catch === 'function') (result as Promise<unknown>).catch(() => undefined);
  } catch {
    // Measurements are advisory.
  }
}

export const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
