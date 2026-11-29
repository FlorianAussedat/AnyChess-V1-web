/**
 * Formats the native Vosk diagnose payload for copy/paste from Dev.
 * No secrets — only paths, sizes, ABI and exception text.
 */
import { VOSK_MODELS, VOSK_REQUIRED_FILES, type DictationLanguage } from './voskModels.ts';

export type VoskFileDiag = {
  relativePath: string;
  exists: boolean;
  bytes: number;
  minBytes: number;
  ok: boolean;
};

export type VoskLanguageDiag = {
  language: DictationLanguage;
  status: string;
  zipPath: string;
  zipBytes: number;
  zipShaOk: boolean | null;
  rootPath: string;
  modelPath: string;
  readyMarker: string | null;
  files: VoskFileDiag[];
  treeOk: boolean;
  lastLoadError: string | null;
  loadProbeOk: boolean | null;
  loadProbeError: string | null;
  /** Clarifies that loadProbeOk is Model-only, not engine READY. */
  loadProbeNote?: string | null;
  bundledAsset?: boolean;
  bundledAssetBytes?: number;
  loadedInProcess?: boolean;
};

export type VoskGrammarDiag = {
  kind: string;
  byteLength: number;
  phraseCount: number;
  preview: string;
};

export type VoskNativeDiag = {
  capturedAt: string | number;
  packageName: string;
  variant: string;
  androidSdk: number;
  device?: string;
  abis: string[];
  freeBytes: number;
  totalMemoryMb: number | null;
  availMemoryMb?: number | null;
  voskMaven: string;
  nativeLibLoaded?: boolean;
  gitSha?: string;
  bundledFr?: boolean;
  bundledEn?: boolean;
  modelBusy?: boolean;
  /** How long modelBusy has been true (ms); 0 when idle. */
  modelBusyForMs?: number | null;
  loadedPath?: string | null;
  /** True only when Model + Recognizer are both resident. */
  engineReady?: boolean | null;
  modelResident?: boolean | null;
  recognizerResident?: boolean | null;
  speechActive?: boolean | null;
  grammar?: VoskGrammarDiag | null;
  loadProbeMeaning?: string | null;
  lastNativeOp?: string | null;
  pageSizeHint?: string;
  workerThread?: string | null;
  modulesQueueNote?: string | null;
  languages: VoskLanguageDiag[];
};

export function formatVoskDiagnostic(report: VoskNativeDiag): string {
  const captured =
    typeof report.capturedAt === 'number'
      ? new Date(report.capturedAt).toISOString()
      : String(report.capturedAt);
  const lines: string[] = [
    'AnyChess Vosk diagnostic',
    `capturedAt=${captured}`,
    `gitSha=${report.gitSha ?? 'n/a'}`,
    `package=${report.packageName}`,
    `variant=${report.variant}`,
    `androidSdk=${report.androidSdk}`,
    `device=${report.device ?? 'n/a'}`,
    `abis=${report.abis.join(',')}`,
    `freeBytes=${report.freeBytes}`,
    `totalMemoryMb=${report.totalMemoryMb ?? 'n/a'}`,
    `availMemoryMb=${report.availMemoryMb ?? 'n/a'}`,
    `voskMaven=${report.voskMaven}`,
    `nativeLibLoaded=${report.nativeLibLoaded ?? 'n/a'}`,
    `bundledFr=${report.bundledFr ?? 'n/a'}`,
    `bundledEn=${report.bundledEn ?? 'n/a'}`,
    `modelBusy=${report.modelBusy ?? 'n/a'}`,
    `modelBusyForMs=${report.modelBusyForMs ?? 'n/a'}`,
    `engineReady=${report.engineReady ?? 'n/a'}`,
    `modelResident=${report.modelResident ?? 'n/a'}`,
    `recognizerResident=${report.recognizerResident ?? 'n/a'}`,
    `speechActive=${report.speechActive ?? 'n/a'}`,
    `loadedPath=${report.loadedPath ?? 'n/a'}`,
    `lastNativeOp=${report.lastNativeOp ?? 'n/a'}`,
    `pageSizeHint=${report.pageSizeHint ?? 'n/a'}`,
    `workerThread=${report.workerThread ?? 'n/a'}`,
    `loadProbeMeaning=${report.loadProbeMeaning ?? 'n/a'}`,
  ];
  if (report.grammar) {
    lines.push(
      `grammar.kind=${report.grammar.kind} bytes=${report.grammar.byteLength} phrases=${report.grammar.phraseCount}`,
    );
    lines.push(`grammar.preview=${report.grammar.preview}`);
  } else {
    lines.push('grammar=n/a');
  }
  if (report.modulesQueueNote) {
    lines.push(`modulesQueueNote=${report.modulesQueueNote}`);
  }
  lines.push('');
  for (const lang of report.languages) {
    const spec = VOSK_MODELS[lang.language];
    lines.push(`## ${lang.language} (${spec.directory})`);
    lines.push(`status=${lang.status}`);
    lines.push(`zipPath=${lang.zipPath}`);
    lines.push(`zipBytes=${lang.zipBytes} expected=${spec.downloadBytes} shaOk=${lang.zipShaOk}`);
    lines.push(
      `bundledAsset=${lang.bundledAsset ?? 'n/a'} bundledAssetBytes=${lang.bundledAssetBytes ?? 'n/a'}`,
    );
    lines.push(`rootPath=${lang.rootPath}`);
    lines.push(`modelPath=${lang.modelPath}`);
    lines.push(`readyMarker=${lang.readyMarker ?? 'none'}`);
    lines.push(`treeOk=${lang.treeOk}`);
    lines.push(`lastLoadError=${lang.lastLoadError ?? 'none'}`);
    lines.push(`loadProbeOk=${lang.loadProbeOk}`);
    lines.push(`loadProbeError=${lang.loadProbeError ?? 'none'}`);
    lines.push(`loadProbeNote=${lang.loadProbeNote ?? 'n/a'}`);
    lines.push(`loadedInProcess=${lang.loadedInProcess ?? 'n/a'}`);
    for (const file of lang.files) {
      lines.push(
        `file ${file.ok ? 'OK' : 'BAD'} ${file.relativePath} bytes=${file.bytes} min=${file.minBytes} exists=${file.exists}`,
      );
    }
    lines.push('');
  }
  lines.push(`requiredFileCount=${VOSK_REQUIRED_FILES.length}`);
  return lines.join('\n');
}
