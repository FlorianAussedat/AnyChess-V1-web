/**
 * Download UI state for one offline dictation model.
 * The banner renders this. The microphone hook asks for the chosen language only.
 * Mobile consent is kept in this session, not in account sync settings.
 */
import {
  getVoskModule,
  readModelLocalStatus,
  startVoskDownload,
  type VoskDownloadEvent,
} from './androidDictation.ts';
import {
  hasRoomForModel,
  initialModelFlow,
  partialFilePlan,
  reduceModelFlow,
  type DownloadReason,
  type DownloadPhase,
  type ModelFlowEffect,
  type ModelFlowEvent,
  type ModelFlowState,
  type NetworkKind,
} from './offlineModelFlow.ts';
import { VOSK_MODELS, type DictationLanguage } from './voskModels.ts';

export type OfflineModelView = {
  language: DictationLanguage;
  phase: Exclude<DownloadPhase, 'hidden'>;
  received: number;
  total: number;
  reason: DownloadReason;
  repairOnly: boolean;
  /** True when the APK embeds the model — no download / Wi-Fi / mobile prompts. */
  bundled: boolean;
};

type Listener = () => void;

let flow: ModelFlowState = initialModelFlow();
let language: DictationLanguage = 'fr';
let view: OfflineModelView | null = null;
const listeners = new Set<Listener>();
let progressSub: { remove(): void } | null = null;
let doneSub: { remove(): void } | null = null;
let downloadWatchdog: ReturnType<typeof setTimeout> | null = null;
/** Rejects the in-flight download waiter when the transfer is cancelled or superseded. */
let rejectDownloadWait: ((err: Error) => void) | null = null;
let generation = 0;
let transferSeq = 0;
let resumeAfterPause = false;
let bundledSession = false;

function nativeHasBundled(native: ReturnType<typeof getVoskModule>, lang: DictationLanguage): boolean {
  return Boolean(native?.hasBundledModel?.(lang) && native?.ensureFromAssets);
}

function emit(): void {
  for (const listener of listeners) listener();
}

function publish(): void {
  if (flow.phase === 'hidden') {
    view = null;
  } else {
    const spec = VOSK_MODELS[language];
    view = {
      language,
      phase: flow.phase,
      received: view && view.language === language ? view.received : 0,
      total:
        view && view.language === language && view.total > 0
          ? view.total
          : spec.downloadBytes,
      reason: flow.reason,
      repairOnly: flow.repairOnly,
      bundled: bundledSession,
    };
  }
  emit();
}

export function getOfflineModelView(): OfflineModelView | null {
  return view;
}

export function subscribeOfflineModel(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function clearDownloadListeners(): void {
  progressSub?.remove();
  doneSub?.remove();
  progressSub = null;
  doneSub = null;
  if (downloadWatchdog) {
    clearTimeout(downloadWatchdog);
    downloadWatchdog = null;
  }
  if (rejectDownloadWait) {
    const reject = rejectDownloadWait;
    rejectDownloadWait = null;
    reject(new Error('cancelled'));
  }
}

function apply(event: ModelFlowEvent): ModelFlowEffect {
  const reduced = reduceModelFlow(flow, event);
  flow = reduced.state;
  publish();
  return reduced.effect;
}

function runEffect(effect: ModelFlowEffect): void {
  if (effect === 'start') {
    void runDownload();
    return;
  }
  if (effect === 'prepare') {
    void runPrepareOnly();
    return;
  }
  if (effect === 'pause' || effect === 'pause-resume') {
    resumeAfterPause = effect === 'pause-resume';
    const native = getVoskModule();
    if (native?.pauseDownload) native.pauseDownload();
    else native?.cancelDownload();
  }
}

export function offerOfflineModel(nextLanguage: DictationLanguage, network: NetworkKind): void {
  const native = getVoskModule();
  const bundled = nativeHasBundled(native, nextLanguage);

  // Language switch always re-evaluates. Same language must not reset an open banner.
  if (language === nextLanguage && flow.phase !== 'hidden' && flow.phase !== 'ready') {
    if (bundled) return;
    runEffect(apply({ type: 'network', network }));
    return;
  }
  language = nextLanguage;
  bundledSession = bundled;
  const spec = VOSK_MODELS[nextLanguage];
  const status = readModelLocalStatus(native, nextLanguage, spec.directory);

  if (bundled) {
    if (status === 'installed') {
      flow = initialModelFlow(network);
      publish();
      return;
    }
    // No consent / Wi-Fi / mobile dialogs — prepare from APK assets immediately.
    flow = {
      ...initialModelFlow(network),
      phase: 'preparing',
      accepted: true,
      repairOnly: true,
    };
    publish();
    void runEnsureFromAssets();
    return;
  }

  runEffect(apply({ type: 'offer', network, status }));
}

export function requestOfflineDownload(network: NetworkKind): void {
  runEffect(apply({ type: 'download', network }));
}

export function requestOfflineMobileDownload(network: NetworkKind): void {
  runEffect(apply({ type: 'download-mobile', network }));
}

export function waitOfflineForWifi(): void {
  runEffect(apply({ type: 'wait-wifi' }));
}

export function dismissOfflineModel(): void {
  runEffect(apply({ type: 'dismiss' }));
  if (flow.phase === 'hidden') {
    generation += 1;
    clearDownloadListeners();
  }
}

export function cancelOfflineModel(): void {
  runEffect(apply({ type: 'cancel' }));
  generation += 1;
  clearDownloadListeners();
}

export function retryOfflineModel(network: NetworkKind): void {
  generation += 1;
  clearDownloadListeners();
  const native = getVoskModule();
  if (bundledSession || nativeHasBundled(native, language)) {
    bundledSession = true;
    // Wipe a broken tree, then reinstall from the immutable APK asset.
    native?.clearModel?.(language, false);
    flow = {
      ...initialModelFlow(network),
      phase: 'preparing',
      accepted: true,
      repairOnly: true,
    };
    publish();
    void runEnsureFromAssets();
    return;
  }
  const spec = VOSK_MODELS[language];
  const status = readModelLocalStatus(native, language, spec.directory);
  if (status === 'unpacked') {
    flow = { ...flow, repairOnly: true };
  } else if (status === 'missing') {
    flow = { ...flow, repairOnly: false };
  }
  runEffect(apply({ type: 'retry', network }));
}

/**
 * Wipe only the dictation model files (and optional zip) for one language.
 * Profile, studies and other storage are untouched. With bundled assets the
 * next Speak / diagnostic reinstall copies again from the APK (no network).
 */
export function wipeOfflineModel(languageToWipe: DictationLanguage, keepZip = false): boolean {
  const native = getVoskModule();
  if (!native?.clearModel) return false;
  native.clearModel(languageToWipe, keepZip);
  if (language === languageToWipe) {
    generation += 1;
    clearDownloadListeners();
    const bundled = bundledSession || nativeHasBundled(native, languageToWipe);
    bundledSession = bundled;
    if (bundled) {
      flow = {
        ...initialModelFlow(flow.network),
        phase: 'preparing',
        accepted: true,
        repairOnly: true,
      };
      publish();
      void runEnsureFromAssets();
    } else {
      flow = { ...initialModelFlow(flow.network), phase: 'ask', repairOnly: false };
      publish();
    }
  }
  return true;
}

let ensureChain: Promise<void> = Promise.resolve();

/**
 * Serialize native ensure/load calls from JS so permission-resume + Speak
 * retries cannot overlap Model() construction.
 */
function enqueueEnsure(task: () => Promise<void>): Promise<void> {
  const run = ensureChain.then(task, task);
  ensureChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function runEnsureFromAssets(): Promise<void> {
  const gen = ++generation;
  const native = getVoskModule();
  const spec = VOSK_MODELS[language];
  if (!native?.ensureFromAssets) {
    apply({ type: 'install-failed', reason: 'unknown' });
    return;
  }
  clearDownloadListeners();
  progressSub = native.addListener('onProgress', (event) => {
    if (gen !== generation || !view) return;
    if (event.transferId != null && event.transferId !== -1) return;
    view = {
      ...view,
      phase: view.phase === 'error' ? view.phase : 'installing',
      received: event.received,
      total: event.total > 0 ? event.total : view.total,
      bundled: true,
    };
    if (flow.phase !== 'installing' && flow.phase !== 'error') {
      flow = { ...flow, phase: 'installing' };
    }
    emit();
  });
  await enqueueEnsure(async () => {
    try {
      // Refuse overlapping native construction without releasing an in-flight engine.
      if (native.isModelBusy?.()) {
        throw new Error('busy');
      }
      apply({ type: 'preparing' });
      await native.ensureFromAssets!(language, spec.directory, spec.sha256);
      if (gen !== generation) return;
      clearDownloadListeners();
      apply({ type: 'installed' });
    } catch (err) {
      if (gen !== generation) return;
      clearDownloadListeners();
      apply({
        type: 'install-failed',
        reason: reasonFromError(err) === 'unknown' ? 'load' : reasonFromError(err),
      });
    }
  });
}

/** Coalesce overlapping warm-ups (Speak + timed preflight) onto one native ensure. */
let prepareInFlight: Promise<boolean> | null = null;
let prepareInFlightLang: DictationLanguage | null = null;

/**
 * Prepare bundled dictation before a timed Classic game starts so the clock
 * does not run during first-time Model() load. No mic permission required.
 * Resolves true when READY; false on failure (keyboard play still OK).
 */
export async function prepareBundledDictation(
  nextLanguage: DictationLanguage,
): Promise<boolean> {
  if (prepareInFlight && prepareInFlightLang === nextLanguage) {
    return prepareInFlight;
  }
  prepareInFlightLang = nextLanguage;
  const run = (async (): Promise<boolean> => {
    const native = getVoskModule();
    const bundled = nativeHasBundled(native, nextLanguage);
    if (!bundled || !native?.ensureFromAssets) return true;
    const spec = VOSK_MODELS[nextLanguage];
    const status = readModelLocalStatus(native, nextLanguage, spec.directory);
    if (status === 'installed' && native.isModelReady?.()) return true;
    language = nextLanguage;
    bundledSession = true;
    if (status === 'installed') {
      // Files READY but Model not resident — load without re-copy.
      try {
        apply({ type: 'preparing' });
        const paths = native.paths(nextLanguage);
        await enqueueEnsure(async () => {
          if (native.isModelBusy?.()) {
            throw new Error('busy');
          }
          await native.load(`${paths.root}/${spec.directory}`);
        });
        apply({ type: 'installed' });
        return true;
      } catch (err) {
        apply({
          type: 'install-failed',
          reason: reasonFromError(err) === 'unknown' ? 'load' : reasonFromError(err),
        });
        return false;
      }
    }
    flow = {
      ...initialModelFlow('unknown'),
      phase: 'preparing',
      accepted: true,
      repairOnly: true,
    };
    publish();
    await runEnsureFromAssets();
    // Re-check after the queue: overlapping callers share one ensure.
    if (flow.phase === 'ready') return true;
    const after = readModelLocalStatus(native, nextLanguage, spec.directory);
    return after === 'installed' && (native.isModelReady?.() ?? true);
  })();
  prepareInFlight = run.finally(() => {
    if (prepareInFlightLang === nextLanguage) {
      prepareInFlight = null;
      prepareInFlightLang = null;
    }
  });
  return prepareInFlight;
}

/** Called while a transfer is running or waiting, including Wi-Fi to mobile. */
export function noteOfflineNetwork(network: NetworkKind): void {
  runEffect(apply({ type: 'network', network }));
}

function reasonFromError(err: unknown): DownloadReason {
  const message = String(err).toLowerCase();
  // Native E_BUSY / "busy": another ensure/load holds the lock. Do not wipe
  // or start a second engine — surface as load so the banner offers Retry.
  if (message.includes('busy') || message.includes('e_busy')) return 'load';
  if (message.includes('integrity')) return 'integrity';
  if (message.includes('incompatible')) return 'incompatible';
  if (message.includes('space') || message.includes('enospc')) return 'space';
  if (message.includes('load') || message.includes('model')) return 'load';
  if (message.includes('offline') || message.includes('network')) return 'network';
  return 'unknown';
}

/**
 * Load the on-disk model. If Model() fails and a verified zip remains,
 * reinstall locally. A failed reinstall wipes the tree so the next retry can
 * download. When there is no zip, keep the tree for another prepare attempt
 * (transient native failures such as memory pressure).
 */
async function loadInstalledModel(
  native: NonNullable<ReturnType<typeof getVoskModule>>,
): Promise<'loaded'> {
  const spec = VOSK_MODELS[language];
  const paths = native.paths(language);
  const modelPath = `${paths.root}/${spec.directory}`;
  apply({ type: 'preparing' });
  try {
    await native.load(modelPath);
    return 'loaded';
  } catch (first) {
    const zipBytes = native.zipBytes?.(language) ?? 0;
    if (zipBytes > 0) {
      apply({ type: 'installing' });
      try {
        const repaired = await native.install(paths.zip, paths.root, spec.sha256, spec.directory);
        apply({ type: 'preparing' });
        await native.load(repaired);
        return 'loaded';
      } catch (second) {
        // Never wipe while the native lock is held (in-flight Model/Recognizer).
        if (!native.isModelBusy?.()) {
          native.clearModel?.(language, false);
        }
        throw second instanceof Error ? second : new Error(String(second));
      }
    }
    throw first instanceof Error ? first : new Error(String(first));
  }
}

async function runPrepareOnly(): Promise<void> {
  const gen = ++generation;
  const native = getVoskModule();
  if (!native) {
    apply({ type: 'install-failed', reason: 'unknown' });
    return;
  }
  try {
    await loadInstalledModel(native);
    if (gen !== generation) return;
    apply({ type: 'installed' });
  } catch (err) {
    if (gen !== generation) return;
    const reason = reasonFromError(err);
    const zipBytes = native.zipBytes?.(language) ?? 0;
    // A broken tree without a kept zip cannot be healed by "Préparer" forever —
    // that produced the Download/Retry (or Prepare/Retry) bounce. Wipe locally
    // so the next retry downloads a fresh archive when online.
    if (zipBytes <= 0) {
      native.clearModel?.(language, false);
      flow = { ...flow, repairOnly: false };
      apply({
        type: 'install-failed',
        reason: reason === 'load' || reason === 'unknown' ? 'integrity' : reason,
      });
      return;
    }
    apply({ type: 'install-failed', reason: reason === 'unknown' ? 'load' : reason });
  }
}

async function runDownload(): Promise<void> {
  const gen = ++generation;
  const transferId = ++transferSeq;
  resumeAfterPause = false;
  const native = getVoskModule();
  const spec = VOSK_MODELS[language];
  if (!native) {
    apply({ type: 'received', ok: false, reason: 'unknown' });
    return;
  }

  try {
    const status = readModelLocalStatus(native, language, spec.directory);
    if (status === 'installed') {
      // Still probe load so a stale READY cannot hide a broken tree.
      try {
        await loadInstalledModel(native);
        if (gen !== generation) return;
        apply({ type: 'installed' });
        return;
      } catch (err) {
        if (gen !== generation) return;
        const after = readModelLocalStatus(native, language, spec.directory);
        const zipBytes = native.zipBytes?.(language) ?? 0;
        if (after === 'missing' && zipBytes <= 0) {
          // Local repair wiped the tree — continue into download.
        } else {
          apply({
            type: 'install-failed',
            reason: reasonFromError(err) === 'unknown' ? 'load' : reasonFromError(err),
          });
          return;
        }
      }
    }
    if (status === 'unpacked' || readModelLocalStatus(native, language, spec.directory) === 'unpacked') {
      try {
        await loadInstalledModel(native);
        if (gen !== generation) return;
        apply({ type: 'installed' });
        return;
      } catch (err) {
        if (gen !== generation) return;
        const after = readModelLocalStatus(native, language, spec.directory);
        const zipBytes = native.zipBytes?.(language) ?? 0;
        if (after === 'missing' && zipBytes <= 0) {
          // Tree wiped after a failed zip repair — fall through to download.
        } else {
          apply({
            type: 'install-failed',
            reason: reasonFromError(err) === 'unknown' ? 'load' : reasonFromError(err),
          });
          return;
        }
      }
    }

    const paths = native.paths(language);
    const zipBytes = native.zipBytes?.(language) ?? 0;
    const plan = partialFilePlan({
      installed: false,
      unpacked: false,
      bytes: zipBytes,
      expectedBytes: spec.downloadBytes,
      hash: 'unknown',
    });

    if (plan === 'discard' && native.zipBytes) {
      // Oversized/corrupt partial: native download resumes or replaces.
    }

    const free = native.freeBytes?.() ?? null;
    if (
      free != null &&
      !hasRoomForModel({
        freeBytes: free,
        downloadBytes: spec.downloadBytes,
        installedBytes: spec.installedBytes,
        partialBytes: zipBytes > 0 && zipBytes < spec.downloadBytes ? zipBytes : 0,
      })
    ) {
      apply({ type: 'no-space' });
      return;
    }

    view = view && {
      ...view,
      phase: 'downloading',
      received: zipBytes > 0 && zipBytes < spec.downloadBytes ? zipBytes : 0,
      total: spec.downloadBytes,
    };
    emit();
    clearDownloadListeners();

    progressSub = native.addListener('onProgress', (event) => {
      if (gen !== generation || !view || view.phase !== 'downloading') return;
      if (event.transferId != null && event.transferId !== transferId) return;
      view = {
        ...view,
        received: event.received,
        total: event.total > 0 ? event.total : view.total,
      };
      emit();
    });

    const done = new Promise<VoskDownloadEvent>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        rejectDownloadWait = null;
        if (downloadWatchdog) {
          clearTimeout(downloadWatchdog);
          downloadWatchdog = null;
        }
        fn();
      };
      if (downloadWatchdog) clearTimeout(downloadWatchdog);
      downloadWatchdog = setTimeout(() => {
        downloadWatchdog = null;
        finish(() => reject(new Error('network')));
      }, 15 * 60 * 1000);
      rejectDownloadWait = (err) => finish(() => reject(err));
      doneSub = native.addListener('onDownloadDone', (event) => {
        if (event.transferId != null && event.transferId !== transferId) return;
        finish(() => resolve(event));
      });
    });

    try {
      await startVoskDownload(native, spec.url, paths.zip, spec.sha256, transferId);
    } catch (err) {
      if (gen !== generation) return;
      // Drop the waiter without rejecting — nothing is awaiting `done` yet.
      rejectDownloadWait = null;
      clearDownloadListeners();
      apply({ type: 'received', ok: false, reason: reasonFromError(err) });
      return;
    }

    let result: VoskDownloadEvent;
    try {
      result = await done;
    } catch (err) {
      if (gen !== generation) return;
      rejectDownloadWait = null;
      clearDownloadListeners();
      apply({ type: 'received', ok: false, reason: reasonFromError(err) });
      return;
    }

    if (gen !== generation) return;
    clearDownloadListeners();

    if (!result.ok && result.reason === 'paused') {
      if (resumeAfterPause && flow.phase === 'downloading' && flow.mobileAllowed) {
        resumeAfterPause = false;
        void runDownload();
      }
      return;
    }
    if (!result.ok) {
      const reason = (result.reason ?? 'unknown') as DownloadReason;
      apply({ type: 'received', ok: false, reason });
      return;
    }

    // received → verifying so the banner can paint before the long unpack.
    apply({ type: 'received', ok: true });
    apply({ type: 'verifying' });
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    if (gen !== generation) return;
    apply({ type: 'installing' });
    const modelPath = await native.install(paths.zip, paths.root, spec.sha256, spec.directory);
    if (gen !== generation) return;
    apply({ type: 'preparing' });
    await native.load(modelPath);
    if (gen !== generation) return;
    apply({ type: 'installed' });
  } catch (err) {
    if (gen !== generation) return;
    clearDownloadListeners();
    if (flow.phase === 'downloading') {
      apply({ type: 'received', ok: false, reason: reasonFromError(err) });
      return;
    }
    apply({
      type: 'install-failed',
      reason: reasonFromError(err) === 'unknown' ? 'load' : reasonFromError(err),
    });
  }
}

/** Test hook. Production code leaves the session module-scoped. */
export function resetOfflineModelSessionForTests(): void {
  generation += 1;
  clearDownloadListeners();
  flow = initialModelFlow();
  view = null;
  resumeAfterPause = false;
  transferSeq = 0;
  bundledSession = false;
  ensureChain = Promise.resolve();
  prepareInFlight = null;
  prepareInFlightLang = null;
}
