/**
 * Persistent Storage Lab result history (AsyncStorage). Lab-only.
 * Keeps one matrix report per volume size (latest wins for that size).
 */
import type { StorageLabReport } from './report.ts';
import type { EnvProbeReport } from './envProbe.ts';
import type { ForcedCloseReport } from './forcedClose.ts';
import type { VerifyPublishedResult } from './verifyPublished.ts';

const HISTORY_KEY = 'anychess.storagelab.history.v1';
const MAX_ENTRIES = 60;

export type HistoryEntry = {
  id: string;
  savedAt: string;
  kind: 'matrix' | 'forced_close' | 'env_probe' | 'consolidated' | 'verify_published';
  summary: string;
  /** Selected volume when kind=matrix. */
  size?: number;
  /** Git SHA of the binary that produced this entry. */
  gitSha?: string | null;
  report?: StorageLabReport;
  envProbe?: EnvProbeReport;
  forcedClose?: ForcedCloseReport;
  verifyPublished?: VerifyPublishedResult;
};

async function storage() {
  return (await import('@react-native-async-storage/async-storage')).default;
}

export async function readLabHistory(): Promise<HistoryEntry[]> {
  try {
    const AsyncStorage = await storage();
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function appendLabHistory(
  entry: Omit<HistoryEntry, 'id' | 'savedAt'> & { id?: string; savedAt?: string },
): Promise<HistoryEntry[]> {
  const AsyncStorage = await storage();
  const prev = await readLabHistory();
  const nextEntry: HistoryEntry = {
    id: entry.id ?? `lab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    savedAt: entry.savedAt ?? new Date().toISOString(),
    kind: entry.kind,
    summary: entry.summary,
    size: entry.size,
    gitSha: entry.gitSha,
    report: entry.report,
    envProbe: entry.envProbe,
    forcedClose: entry.forcedClose,
    verifyPublished: entry.verifyPublished,
  };
  // For matrix entries with a size, drop older same-size matrix rows so each volume is retained once.
  const filtered =
    nextEntry.kind === 'matrix' && nextEntry.size != null
      ? prev.filter(
          (h) => !(h.kind === 'matrix' && h.size === nextEntry.size),
        )
      : prev;
  const next = [nextEntry, ...filtered].slice(0, MAX_ENTRIES);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}

export async function clearLabHistory(): Promise<void> {
  const AsyncStorage = await storage();
  await AsyncStorage.removeItem(HISTORY_KEY);
}

/** Latest matrix report per volume size (from durable history). */
export function matrixReportsBySizeFromHistory(
  hist: HistoryEntry[],
): Record<string, StorageLabReport> {
  const out: Record<string, StorageLabReport> = {};
  // hist is newest-first; first win per size.
  for (const h of hist) {
    if (h.kind !== 'matrix' || !h.report) continue;
    const key = String(
      h.size ?? h.report.diagnostics?.selectedSize ?? 'unknown',
    );
    if (!out[key]) out[key] = h.report.gitSha || !h.gitSha ? h.report : { ...h.report, gitSha: h.gitSha };
  }
  return out;
}

export function latestEnvFromHistory(hist: HistoryEntry[]): EnvProbeReport | null {
  return hist.find((h) => h.envProbe)?.envProbe ?? null;
}

export function latestMatrixFromHistory(hist: HistoryEntry[]): {
  report: StorageLabReport;
  historical: boolean;
  gitSha: string | null | undefined;
} | null {
  const hit = hist.find((h) => h.kind === 'matrix' && h.report);
  if (!hit?.report) return null;
  return {
    report: hit.report,
    historical: true,
    gitSha: hit.gitSha,
  };
}
