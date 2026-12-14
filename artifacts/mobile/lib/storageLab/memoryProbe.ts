/**
 * Android Storage Lab memory probe (PSS via ActivityManager / Debug.MemoryInfo).
 * A point sample is never a guaranteed absolute peak — only an observed max
 * across the sampling window.
 *
 * vc12: timestamps + requested vs observed interval + missed-sample diagnosis.
 */
import { STORAGE_LAB_MEMORY_MODULE_NAME } from '../../modules/storage-lab-memory/index.ts';

export type MemorySample = {
  pssKb: number;
  peakPssKb: number;
  sampleCount: number;
  note: string;
  sampledAtMs?: number | null;
  requestedIntervalMs?: number | null;
  observedIntervalMs?: number | null;
  firstSampleAtMs?: number | null;
  lastSampleAtMs?: number | null;
  windowStartedAtMs?: number | null;
  windowEndedAtMs?: number | null;
  windowMs?: number | null;
  expectedSampleCount?: number | null;
  missedSampleEstimate?: number | null;
};

export type MemoryProbeUnavailable = {
  available: false;
  reason: string;
  note: string;
  /** Memory recipe MUST stay failed / not_run when probe is missing. */
  memoryRecipeValidated: false;
};

type NativeBridge = {
  sampleOnce: () => Promise<{
    pssKb: number;
    peakPssKb: number;
    sampleCount: number;
    note: string;
    sampledAtMs?: number;
  }>;
  startSampling: (intervalMs: number) => Promise<{
    started: boolean;
    intervalMs: number;
    note: string;
    windowStartedAtMs?: number;
  }>;
  stopSampling: () => Promise<{
    peakPssKb: number;
    lastPssKb: number;
    sampleCount: number;
    note: string;
    requestedIntervalMs?: number;
    observedIntervalMs?: number;
    firstSampleAtMs?: number;
    lastSampleAtMs?: number;
    windowStartedAtMs?: number;
    windowEndedAtMs?: number;
    windowMs?: number;
    expectedSampleCount?: number;
    missedSampleEstimate?: number;
  }>;
  resetPeak: () => Promise<{ reset: boolean }>;
};

function bridge(): NativeBridge | null {
  try {
    // Lazy require so Node unit tests can import detectCursorWindowLimit / types.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expo = require('expo') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return expo.requireOptionalNativeModule?.(STORAGE_LAB_MEMORY_MODULE_NAME) ?? null;
  } catch {
    return null;
  }
}

export function isMemoryProbeAvailable(): boolean {
  return bridge() != null;
}

export async function probeMemoryAvailability(): Promise<
  | { available: true; sample: MemorySample }
  | MemoryProbeUnavailable
> {
  const native = bridge();
  if (!native) {
    return {
      available: false,
      reason: 'native_module_missing',
      note: 'StorageLabMemory module not linked — memory recipe NOT validated',
      memoryRecipeValidated: false,
    };
  }
  try {
    const s = await native.sampleOnce();
    return {
      available: true,
      sample: {
        pssKb: s.pssKb,
        peakPssKb: s.peakPssKb,
        sampleCount: s.sampleCount,
        note: s.note,
        sampledAtMs: s.sampledAtMs ?? null,
      },
    };
  } catch (e) {
    return {
      available: false,
      reason: e instanceof Error ? e.message : String(e),
      note: 'sampleOnce failed — memory recipe NOT validated',
      memoryRecipeValidated: false,
    };
  }
}

export async function startMemorySampling(intervalMs = 250): Promise<
  | { ok: true; intervalMs: number; note: string; windowStartedAtMs: number | null }
  | MemoryProbeUnavailable
> {
  const native = bridge();
  if (!native) {
    return {
      available: false,
      reason: 'native_module_missing',
      note: 'StorageLabMemory module not linked — memory recipe NOT validated',
      memoryRecipeValidated: false,
    };
  }
  try {
    await native.resetPeak();
    const started = await native.startSampling(intervalMs);
    return {
      ok: true,
      intervalMs: started.intervalMs,
      note: started.note,
      windowStartedAtMs: started.windowStartedAtMs ?? null,
    };
  } catch (e) {
    return {
      available: false,
      reason: e instanceof Error ? e.message : String(e),
      note: 'startSampling failed — memory recipe NOT validated',
      memoryRecipeValidated: false,
    };
  }
}

export async function stopMemorySampling(): Promise<MemorySample | null> {
  const native = bridge();
  if (!native) return null;
  try {
    const s = await native.stopSampling();
    return {
      pssKb: s.lastPssKb,
      peakPssKb: s.peakPssKb,
      sampleCount: s.sampleCount,
      note: s.note,
      requestedIntervalMs: s.requestedIntervalMs ?? null,
      observedIntervalMs: s.observedIntervalMs ?? null,
      firstSampleAtMs: s.firstSampleAtMs ?? null,
      lastSampleAtMs: s.lastSampleAtMs ?? null,
      windowStartedAtMs: s.windowStartedAtMs ?? null,
      windowEndedAtMs: s.windowEndedAtMs ?? null,
      windowMs: s.windowMs ?? null,
      expectedSampleCount: s.expectedSampleCount ?? null,
      missedSampleEstimate: s.missedSampleEstimate ?? null,
    };
  } catch {
    return null;
  }
}

/** Detect CursorWindow-related failures from error text (Android SQLite). */
export function detectCursorWindowLimit(message: string | null | undefined): {
  suspected: boolean;
  evidence: string | null;
} {
  if (!message) return { suspected: false, evidence: null };
  const hit = /CursorWindow|Row too big|Couldn't read row|cursor window/i.test(message);
  return hit ? { suspected: true, evidence: message } : { suspected: false, evidence: null };
}
