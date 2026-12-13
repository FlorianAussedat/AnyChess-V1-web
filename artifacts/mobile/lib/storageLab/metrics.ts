import type { Point } from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { sampleProcessMemory } from '../gameLibrary/sqlite/migrationResources.ts';

export type PhaseTiming = {
  stage: Point | 'total' | 'resume';
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
};

export type MetricAvailability = {
  processMemory: 'native' | 'unavailable';
  freeDiskBytes: 'native' | 'injected' | 'unavailable';
  sqliteFileBytes: 'native' | 'unavailable';
  journalBytes: 'native' | 'unavailable';
  androidPss: 'native' | 'unavailable';
  /**
   * True only when native PSS sampling ran for the recipe.
   * Never true when the probe is missing — keep false / do not claim pass.
   */
  memoryRecipeValidated: boolean;
};

export type AndroidPssMetrics = {
  /** Point sample before migration — not a peak. */
  beforePssKb: number | null;
  /** Point sample after migration — not a peak. */
  afterPssKb: number | null;
  /** Observed max across the sampling window (not a guaranteed absolute peak). */
  observedPeakPssKb: number | null;
  sampleCount: number;
  /** Requested sampler interval (ms). */
  intervalMs: number | null;
  /** Mean observed interval between first and last sample (ms), when ≥2 samples. */
  observedIntervalMs?: number | null;
  firstSampleAtMs?: number | null;
  lastSampleAtMs?: number | null;
  windowStartedAtMs?: number | null;
  windowEndedAtMs?: number | null;
  windowMs?: number | null;
  expectedSampleCount?: number | null;
  missedSampleEstimate?: number | null;
  cursorWindowSuspected: boolean;
  cursorWindowEvidence: string | null;
  note: string;
};

export type LabMetrics = {
  timings: PhaseTiming[];
  decodeMemory: { rssDelta: number; heapDelta: number } | null;
  freeDiskBytes: number | null;
  sqliteFileBytes: number | null;
  journalBytes: number | null;
  shmBytes: number | null;
  walBytes: number | null;
  freeDiskBytesAfter: number | null;
  androidPss: AndroidPssMetrics | null;
  availability: MetricAvailability;
  notes: string[];
};

export function createLabMetrics(): LabMetrics {
  const nodeMemory = sampleProcessMemory() != null;
  return {
    timings: [],
    decodeMemory: null,
    freeDiskBytes: null,
    sqliteFileBytes: null,
    journalBytes: null,
    shmBytes: null,
    walBytes: null,
    freeDiskBytesAfter: null,
    androidPss: null,
    availability: {
      processMemory: nodeMemory ? 'native' : 'unavailable',
      freeDiskBytes: 'unavailable',
      sqliteFileBytes: 'unavailable',
      journalBytes: 'unavailable',
      androidPss: 'unavailable',
      memoryRecipeValidated: false,
    },
    notes: [
      'Android PSS: use StorageLabMemory module when linked; a sample is never a guaranteed absolute peak.',
      'Memory recipe stays failed/not_run when the PSS probe is unavailable.',
      'Do not treat Node heap deltas as Pixel budgets.',
      'Native free disk (expo-file-system) is separate from injected freeBytes used only for disk_full simulation.',
    ],
  };
}

export class MetricsClock {
  private readonly metrics: LabMetrics;
  private open: Map<string, number> = new Map();

  constructor(metrics: LabMetrics) {
    this.metrics = metrics;
  }

  start(stage: PhaseTiming['stage']) {
    this.open.set(stage, Date.now());
  }

  end(stage: PhaseTiming['stage']) {
    const startedAt = this.open.get(stage);
    if (startedAt == null) return;
    const endedAt = Date.now();
    this.open.delete(stage);
    this.metrics.timings.push({
      stage,
      startedAt,
      endedAt,
      durationMs: endedAt - startedAt,
    });
  }

  markDecode(before: ReturnType<typeof sampleProcessMemory>, after: ReturnType<typeof sampleProcessMemory>) {
    if (!before || !after) {
      this.metrics.decodeMemory = null;
      this.metrics.availability.processMemory = 'unavailable';
      return;
    }
    this.metrics.decodeMemory = {
      rssDelta: after.rss - before.rss,
      heapDelta: after.heapUsed - before.heapUsed,
    };
    this.metrics.availability.processMemory = 'native';
  }

  setInjectedFreeDisk(bytes: number | null) {
    // Simulation only — never overwrite a native free-disk sample.
    this.metrics.notes.push(
      bytes == null
        ? 'disk_full injection cleared'
        : `disk_full injection freeBytes=${bytes} (simulation, not phone fill)`,
    );
    if (this.metrics.availability.freeDiskBytes === 'native') return;
    this.metrics.freeDiskBytes = bytes;
    this.metrics.availability.freeDiskBytes = bytes == null ? 'unavailable' : 'injected';
  }

  setNativeFreeDisk(bytes: number | null) {
    this.metrics.freeDiskBytes = bytes;
    this.metrics.availability.freeDiskBytes = bytes == null ? 'unavailable' : 'native';
  }

  setSqliteSizes(
    fileBytes: number | null,
    journalBytes: number | null,
    extras?: { walBytes?: number | null; shmBytes?: number | null },
  ) {
    this.metrics.sqliteFileBytes = fileBytes;
    this.metrics.journalBytes = journalBytes;
    if (extras?.walBytes !== undefined) this.metrics.walBytes = extras.walBytes;
    if (extras?.shmBytes !== undefined) this.metrics.shmBytes = extras.shmBytes;
    this.metrics.availability.sqliteFileBytes = fileBytes == null ? 'unavailable' : 'native';
    this.metrics.availability.journalBytes = journalBytes == null ? 'unavailable' : 'native';
  }

  setAndroidPss(sample: AndroidPssMetrics | null) {
    this.metrics.androidPss = sample;
    if (!sample || sample.observedPeakPssKb == null) {
      this.metrics.availability.androidPss = 'unavailable';
      this.metrics.availability.memoryRecipeValidated = false;
      this.metrics.notes.push(
        'Android PSS unavailable or empty — memory recipe NOT validated (do not treat as passed).',
      );
      return;
    }
    this.metrics.availability.androidPss = 'native';
    this.metrics.availability.memoryRecipeValidated = true;
    this.metrics.notes.push(
      `Android PSS observedPeak=${sample.observedPeakPssKb} KiB over ${sample.sampleCount} samples @ ${sample.intervalMs ?? '?'} ms — observed peak only, not a guaranteed absolute max.`,
    );
  }

  setNativeFreeDiskAfter(bytes: number | null) {
    this.metrics.freeDiskBytesAfter = bytes;
  }
}
