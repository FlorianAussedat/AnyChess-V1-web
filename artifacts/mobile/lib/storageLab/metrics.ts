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
  androidPss: 'unavailable';
  memoryRecipeValidated: false;
};

export type LabMetrics = {
  timings: PhaseTiming[];
  decodeMemory: { rssDelta: number; heapDelta: number } | null;
  freeDiskBytes: number | null;
  sqliteFileBytes: number | null;
  journalBytes: number | null;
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
    availability: {
      processMemory: nodeMemory ? 'native' : 'unavailable',
      freeDiskBytes: 'unavailable',
      sqliteFileBytes: 'unavailable',
      journalBytes: 'unavailable',
      androidPss: 'unavailable',
      memoryRecipeValidated: false,
    },
    notes: [
      'Android PSS / CursorWindow peak is unavailable — no dedicated native probe in this lab build.',
      'Memory recipe is NOT validated on Android (PSS unavailable; do not treat as passed).',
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

  setSqliteSizes(fileBytes: number | null, journalBytes: number | null) {
    this.metrics.sqliteFileBytes = fileBytes;
    this.metrics.journalBytes = journalBytes;
    this.metrics.availability.sqliteFileBytes = fileBytes == null ? 'unavailable' : 'native';
    this.metrics.availability.journalBytes = journalBytes == null ? 'unavailable' : 'native';
  }
}
