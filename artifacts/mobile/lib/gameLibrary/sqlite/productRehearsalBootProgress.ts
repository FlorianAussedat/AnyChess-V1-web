/**
 * Rehearsal-only boot instrumentation — live stages, elapsed time, watchdog.
 * Never resets storage, never starts a concurrent migration, never assumes cancel.
 */
export type RehearsalBootStepId =
  | 'detect'
  | 'inspect'
  | 'classify'
  | 'stamp_marker'
  | 'stamp_owner'
  | 'read_source'
  | 'prepare_migration'
  | 'copy_progress'
  | 'sqlite_reopen'
  | 'validate'
  | 'publish'
  | 'inject_store'
  | 'load_preferences'
  | 'mount_ui'
  | 'ready'
  | 'blocked'
  | 'stalled';

export type RehearsalBootStep = {
  id: RehearsalBootStepId;
  label: string;
  startedAtIso: string;
  startedAtMs: number;
  endedAtMs: number | null;
  status: 'running' | 'done' | 'error' | 'stalled';
  detail: string | null;
};

export type RehearsalSessionSubstep = {
  id: string;
  label: string;
  detail: string | null;
  startedAtMs: number;
  updatedAtMs: number;
};

export type RehearsalBootProgressSnapshot = {
  kind: 'anychess.product-rehearsal.boot-progress.v1';
  startedAtMs: number;
  elapsedMs: number;
  currentStep: RehearsalBootStepId | null;
  lastStartedLabel: string | null;
  stalled: boolean;
  stallAfterMs: number;
  steps: RehearsalBootStep[];
  durableLog: string[];
  sessionSubstep: RehearsalSessionSubstep | null;
  sessionTrace: RehearsalSessionSubstep[];
};

type Listener = (snap: RehearsalBootProgressSnapshot) => void;

const STALL_MS = 15_000;
const DURABLE_KEY = 'anychess.rehearsal.bootTrace.v1';
/** Keep the attach start and the latest restore cursor. A 1001-game resume exceeds a short tail. */
const SESSION_TRACE_HEAD = 12;
const SESSION_TRACE_TAIL = 32;

let startedAtMs = 0;
let steps: RehearsalBootStep[] = [];
let durableLog: string[] = [];
let stalled = false;
let stallTimer: ReturnType<typeof setTimeout> | null = null;
let listeners = new Set<Listener>();
let watchdogEnabled = false;
let sessionSubstep: RehearsalSessionSubstep | null = null;
let sessionTrace: RehearsalSessionSubstep[] = [];

function now() {
  return Date.now();
}

function snapshot(): RehearsalBootProgressSnapshot {
  const current = [...steps].reverse().find((s) => s.status === 'running') ?? steps[steps.length - 1];
  return {
    kind: 'anychess.product-rehearsal.boot-progress.v1',
    startedAtMs: startedAtMs || now(),
    elapsedMs: startedAtMs ? now() - startedAtMs : 0,
    currentStep: current?.id ?? null,
    lastStartedLabel: current?.label ?? null,
    stalled,
    stallAfterMs: STALL_MS,
    steps: steps.map((s) => ({ ...s })),
    durableLog: [...durableLog],
    sessionSubstep: sessionSubstep ? { ...sessionSubstep } : null,
    sessionTrace: sessionTrace.map((row) => ({ ...row })),
  };
}

function emit() {
  const snap = snapshot();
  for (const listener of listeners) {
    try {
      listener(snap);
    } catch {
      /* ignore UI listener errors */
    }
  }
}

function armWatchdog() {
  if (!watchdogEnabled) return;
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = setTimeout(() => {
    stalled = true;
    const running = steps.find((s) => s.status === 'running');
    if (running) running.status = 'stalled';
    durableLog.push(
      `${new Date().toISOString()} stalled after ${STALL_MS}ms on ${running?.id ?? 'unknown'}`,
    );
    void persistDurableLog();
    emit();
  }, STALL_MS);
}

async function persistDurableLog() {
  try {
    const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
    const payload = JSON.stringify({
      version: 1,
      updatedAtIso: new Date().toISOString(),
      lines: durableLog.slice(-40),
    });
    await rawAsyncKeyValueStorage.setItem(DURABLE_KEY, payload);
  } catch {
    /* best-effort */
  }
}

export async function loadDurableRehearsalBootTrace(): Promise<string[]> {
  try {
    const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
    const raw = await rawAsyncKeyValueStorage.getItem(DURABLE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { lines?: string[] };
    return Array.isArray(parsed.lines) ? parsed.lines.map(String) : [];
  } catch {
    return [];
  }
}

export function resetRehearsalBootProgress(opts?: { enableWatchdog?: boolean }) {
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = null;
  startedAtMs = now();
  steps = [];
  durableLog = [];
  sessionSubstep = null;
  sessionTrace = [];
  stalled = false;
  watchdogEnabled = opts?.enableWatchdog !== false;
  emit();
  if (watchdogEnabled) armWatchdog();
}

export function beginRehearsalBootStep(
  id: RehearsalBootStepId,
  label: string,
  detail?: string | null,
) {
  if (!startedAtMs) startedAtMs = now();
  for (const step of steps) {
    if (step.status === 'running') {
      step.status = 'done';
      step.endedAtMs = now();
    }
  }
  const entry: RehearsalBootStep = {
    id,
    label,
    startedAtIso: new Date().toISOString(),
    startedAtMs: now(),
    endedAtMs: null,
    status: 'running',
    detail: detail ?? null,
  };
  steps.push(entry);
  durableLog.push(`${entry.startedAtIso} begin ${id} — ${label}`);
  stalled = false;
  void persistDurableLog();
  armWatchdog();
  emit();
}

export function endRehearsalBootStep(
  id: RehearsalBootStepId,
  status: 'done' | 'error' = 'done',
  detail?: string | null,
) {
  const step = [...steps].reverse().find((s) => s.id === id);
  if (step) {
    step.status = status;
    step.endedAtMs = now();
    if (detail) step.detail = detail;
  }
  durableLog.push(`${new Date().toISOString()} end ${id} — ${status}`);
  void persistDurableLog();
  if (status === 'done') armWatchdog();
  emit();
}

/**
 * Internal ensureProductRehearsalSession marker.
 * A changed substep or cursor re-arms the stall watchdog. An identical repeat does not.
 * This records progress. It does not extend STALL_MS and does not skip a barrier.
 */
export function noteRehearsalSessionSubstep(
  id: string,
  label: string,
  detail?: string | null,
) {
  const nextDetail = detail ?? null;
  const changed =
    !sessionSubstep || sessionSubstep.id !== id || sessionSubstep.detail !== nextDetail;
  const stamp = now();
  sessionSubstep = {
    id,
    label,
    detail: nextDetail,
    startedAtMs: changed || !sessionSubstep ? stamp : sessionSubstep.startedAtMs,
    updatedAtMs: stamp,
  };
  if (changed) {
    sessionTrace.push({ ...sessionSubstep });
    if (sessionTrace.length > SESSION_TRACE_HEAD + SESSION_TRACE_TAIL) {
      sessionTrace = sessionTrace
        .slice(0, SESSION_TRACE_HEAD)
        .concat(sessionTrace.slice(-SESSION_TRACE_TAIL));
    }
    durableLog.push(
      `${new Date().toISOString()} session ${id}${nextDetail ? ` — ${nextDetail}` : ''}`,
    );
    const step = [...steps].reverse().find((s) => s.status === 'running' || s.status === 'stalled');
    if (step) step.detail = `${label}${nextDetail ? ` — ${nextDetail}` : ''}`;
    void persistDurableLog();
    armWatchdog();
  }
  emit();
}

export function noteRehearsalBootDetail(detail: string) {
  const step = [...steps].reverse().find((s) => s.status === 'running' || s.status === 'stalled');
  if (step) step.detail = detail;
  durableLog.push(`${new Date().toISOString()} ${detail}`);
  void persistDurableLog();
  armWatchdog();
  emit();
}

export function getRehearsalBootProgress(): RehearsalBootProgressSnapshot {
  return snapshot();
}

export function subscribeRehearsalBootProgress(listener: Listener): () => void {
  listeners.add(listener);
  listener(snapshot());
  return () => {
    listeners.delete(listener);
  };
}

/** Read-only diagnostic including progress — safe while a promise is still pending. */
export async function buildRehearsalBootProgressDiagnostic(opts?: {
  reason?: string | null;
}): Promise<string> {
  const snap = snapshot();
  const prior = await loadDurableRehearsalBootTrace();
  let identity: Record<string, unknown> = {};
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { android?: { package?: string }; extra?: Record<string, unknown> } };
      expoConfig?: { android?: { package?: string }; extra?: Record<string, unknown> };
    };
    const Constants = mod?.default ?? mod;
    identity = {
      packageName: Constants?.expoConfig?.android?.package ?? null,
      variant: Constants?.expoConfig?.extra?.anychessVariant ?? null,
      gitSha: Constants?.expoConfig?.extra?.gitSha ?? null,
      productRehearsal: Constants?.expoConfig?.extra?.productRehearsal === true,
    };
  } catch {
    identity = {};
  }
  let lastBoot: {
    technicalCause?: string | null;
    technicalFunction?: string | null;
    technicalStep?: string | null;
    stage?: string | null;
    error?: string | null;
  } | null = null;
  try {
    const { getLastRehearsalBootReport } = await import('./productRehearsalBootstrap.ts');
    lastBoot = getLastRehearsalBootReport();
  } catch {
    lastBoot = null;
  }
  return JSON.stringify(
    {
      kind: 'anychess.product-rehearsal.boot-progress-diagnostic.v1',
      generatedAtIso: new Date().toISOString(),
      reason:
        opts?.reason ??
        lastBoot?.error ??
        lastBoot?.technicalCause ??
        (snap.stalled ? 'boot_stalled' : null),
      version: '0.0.9',
      ...identity,
      technicalCause: lastBoot?.technicalCause ?? null,
      technicalFunction: lastBoot?.technicalFunction ?? null,
      technicalStep: lastBoot?.technicalStep ?? lastBoot?.stage ?? snap.currentStep,
      bootStage: lastBoot?.stage ?? null,
      progress: snap,
      sessionSubstep: snap.sessionSubstep,
      sessionTrace: snap.sessionTrace,
      restoreDiagnostic: await (async () => {
        try {
          const { getRehearsalRestoreDiagnosticSample } = await import(
            './productRehearsalSession.ts'
          );
          return getRehearsalRestoreDiagnosticSample();
        } catch {
          return null;
        }
      })(),
      priorBootTrace: prior,
      note: 'Read-only. No PGN, emails, tokens or absolute paths. Safe while boot awaits. Exports even when a step is stalled.',
    },
    null,
    2,
  );
}
