/**
 * Persistent Storage Lab result history (AsyncStorage). Lab-only.
 */
import type { StorageLabReport } from './report.ts';
import type { EnvProbeReport } from './envProbe.ts';
import type { ForcedCloseReport } from './forcedClose.ts';

const HISTORY_KEY = 'anychess.storagelab.history.v1';
const MAX_ENTRIES = 40;

export type HistoryEntry = {
  id: string;
  savedAt: string;
  kind: 'matrix' | 'forced_close' | 'env_probe' | 'consolidated';
  summary: string;
  report?: StorageLabReport;
  envProbe?: EnvProbeReport;
  forcedClose?: ForcedCloseReport;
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
    report: entry.report,
    envProbe: entry.envProbe,
    forcedClose: entry.forcedClose,
  };
  const next = [nextEntry, ...prev].slice(0, MAX_ENTRIES);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}

export async function clearLabHistory(): Promise<void> {
  const AsyncStorage = await storage();
  await AsyncStorage.removeItem(HISTORY_KEY);
}
