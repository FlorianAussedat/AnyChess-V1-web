import type { LibrarySize } from './constants.ts';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/**
 * Safety budgets before large-volume recipes.
 * These are gates — not performance claims. Observed PSS is a sampling peak,
 * never a guaranteed absolute maximum.
 */
export type VolumeBudget = {
  size: LibrarySize;
  /** Minimum native free disk before launch (bytes). */
  minFreeDiskBytes: number;
  /**
   * Advisory observed-PSS ceiling (KiB). Soft warn only when probe is present.
   * Null = no advisory ceiling for this size.
   */
  advisoryPeakPssKb: number | null;
  /** Large volumes require the native PSS module; otherwise memory stays failed/not_run. */
  requireMemoryProbe: boolean;
  confirmRequired: boolean;
  noteFr: string;
  noteEn: string;
};

export const VOLUME_BUDGETS: Record<LibrarySize, VolumeBudget> = {
  0: {
    size: 0,
    minFreeDiskBytes: 32 * MiB,
    advisoryPeakPssKb: null,
    requireMemoryProbe: false,
    confirmRequired: false,
    noteFr: 'Volume vide — préflight disque minimal.',
    noteEn: 'Empty volume — minimal disk preflight.',
  },
  100: {
    size: 100,
    minFreeDiskBytes: 64 * MiB,
    advisoryPeakPssKb: 400_000,
    requireMemoryProbe: false,
    confirmRequired: false,
    noteFr: 'Volume de smoke — PSS recommandé mais non bloquant.',
    noteEn: 'Smoke volume — PSS recommended but non-blocking.',
  },
  1000: {
    size: 1000,
    minFreeDiskBytes: 256 * MiB,
    advisoryPeakPssKb: 700_000,
    requireMemoryProbe: true,
    confirmRequired: true,
    noteFr: '1 000 parties — confirmation + sonde PSS obligatoire.',
    noteEn: '1 000 games — confirmation + PSS probe required.',
  },
  5000: {
    size: 5000,
    minFreeDiskBytes: 512 * MiB,
    advisoryPeakPssKb: 1_000_000,
    requireMemoryProbe: true,
    confirmRequired: true,
    noteFr: '5 000 parties — recette vc12 ; confirmation + PSS + disque.',
    noteEn: '5 000 games — vc12 recipe; confirmation + PSS + disk.',
  },
  10000: {
    size: 10000,
    minFreeDiskBytes: 768 * MiB,
    advisoryPeakPssKb: 1_200_000,
    requireMemoryProbe: true,
    confirmRequired: true,
    noteFr: '10 000 parties — long ; confirmation + PSS + disque obligatoires.',
    noteEn: '10 000 games — long; confirmation + PSS + disk required.',
  },
  50000: {
    size: 50000,
    minFreeDiskBytes: 2 * GiB,
    advisoryPeakPssKb: 1_800_000,
    requireMemoryProbe: true,
    confirmRequired: true,
    noteFr: '50 000 parties — très long ; budgets stricts avant lancement.',
    noteEn: '50 000 games — very long; strict budgets before launch.',
  },
};

export type PreflightResult = {
  ok: boolean;
  size: LibrarySize;
  budget: VolumeBudget;
  freeDiskBytes: number | null;
  memoryProbeAvailable: boolean;
  reasons: string[];
  /** Memory validation status for this launch (independent of migrate pass/fail). */
  memoryValidation: 'ok' | 'failed' | 'not_run';
};

export function evaluateVolumePreflight(input: {
  size: LibrarySize;
  freeDiskBytes: number | null;
  memoryProbeAvailable: boolean;
}): PreflightResult {
  const budget = VOLUME_BUDGETS[input.size];
  const reasons: string[] = [];
  if (input.freeDiskBytes == null) {
    reasons.push('free_disk_unavailable');
  } else if (input.freeDiskBytes < budget.minFreeDiskBytes) {
    reasons.push(
      `free_disk_below_budget:${input.freeDiskBytes}<${budget.minFreeDiskBytes}`,
    );
  }
  let memoryValidation: PreflightResult['memoryValidation'] = 'ok';
  if (budget.requireMemoryProbe && !input.memoryProbeAvailable) {
    memoryValidation = 'failed';
    reasons.push('memory_probe_required_unavailable');
  } else if (!input.memoryProbeAvailable) {
    memoryValidation = 'not_run';
  }
  const diskOk =
    input.freeDiskBytes != null && input.freeDiskBytes >= budget.minFreeDiskBytes;
  const memoryGateOk = !budget.requireMemoryProbe || input.memoryProbeAvailable;
  return {
    ok: diskOk && memoryGateOk,
    size: input.size,
    budget,
    freeDiskBytes: input.freeDiskBytes,
    memoryProbeAvailable: input.memoryProbeAvailable,
    reasons,
    memoryValidation,
  };
}
