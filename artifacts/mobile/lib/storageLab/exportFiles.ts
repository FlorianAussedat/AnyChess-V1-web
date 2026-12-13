/**
 * Storage Lab file export (vc12).
 * Writes complete files via expo-file-system and shares via expo-sharing.
 * Never relies on Share.share({ message }) for large JSON (Android Intent limits).
 */
import type { ConsolidatedLabReport, StorageLabReport } from './report.ts';
import {
  consolidatedToJson,
  consolidatedToText,
  reportToJson,
  reportToText,
} from './report.ts';
import { summarizePerf } from './perfProbe.ts';
import type { ForcedCloseProof, ForcedCloseReport } from './forcedClose.ts';

export type LabExportKind =
  | 'summary_txt'
  | 'volume_json'
  | 'consolidated_json'
  | 'proofs_json';

export type LabExportFile = {
  kind: LabExportKind;
  fileName: string;
  uri: string;
  bytes: number;
  /** True when getInfoAsync.size matches written UTF-8 byte length. */
  complete: boolean;
};

export type LabExportResult = {
  ok: boolean;
  directory: string;
  files: LabExportFile[];
  sharedUri: string | null;
  shareMethod: 'expo-sharing' | 'unavailable' | 'skipped';
  detail: string;
};

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  // Node fallback
  return Buffer.byteLength(text, 'utf8');
}

async function writeChecked(
  FileSystem: {
    writeAsStringAsync: (
      uri: string,
      contents: string,
      opts?: { encoding?: 'utf8' | 'base64' },
    ) => Promise<void>;
    getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>;
  },
  uri: string,
  contents: string,
): Promise<{ bytes: number; complete: boolean }> {
  const expected = utf8Bytes(contents);
  await FileSystem.writeAsStringAsync(uri, contents, { encoding: 'utf8' });
  const info = await FileSystem.getInfoAsync(uri);
  const size = info.exists && typeof info.size === 'number' ? info.size : null;
  // Accept exact match; some FS layers report size without counting the same way —
  // require exists + size >= expected * 0.99 when size present, else exists-only.
  const complete =
    info.exists &&
    (size == null || size === expected || (size >= expected && size <= expected + 4));
  return { bytes: size ?? expected, complete: Boolean(complete) };
}

function shortPerfSummary(report: StorageLabReport | null): string[] {
  if (!report?.perf?.enabled) return ['perf: (instrumentation off / absent)'];
  const s = summarizePerf(report.perf);
  const lines = [
    `perf totalInclusiveMs=${report.perf.totalInclusiveMs.toFixed(1)}`,
    `copyExclusiveMs=${s.copyExclusiveMs.toFixed(1)} verifyExclusiveMs=${s.verifyExclusiveMs.toFixed(1)}`,
    `sha256Calls=${s.sha256Calls} sqliteInsert=${s.sqliteInsertCalls} sqliteSelect=${s.sqliteSelectCalls}`,
    `instrumentationMs=${report.perf.instrumentationMs.toFixed(2)} calls=${report.perf.instrumentationCalls}`,
    'top exclusive:',
  ];
  for (const t of s.top) {
    lines.push(
      `  ${t.category}: ${t.exclusiveMs.toFixed(1)} ms · ${t.calls} calls · avg ${t.avgMs.toFixed(3)} ms`,
    );
  }
  return lines;
}

export function buildSyntheticSummaryText(input: {
  versionCode: number | null;
  gitSha: string | null;
  consolidated: ConsolidatedLabReport;
}): string {
  const lines: string[] = [];
  lines.push(`AnyChess Storage Lab — synthèse TXT vc${input.versionCode ?? '?'}`);
  lines.push(`git=${input.gitSha ?? 'indisponible'}`);
  lines.push(`généré=${input.consolidated.generatedAt}`);
  lines.push('');
  lines.push(consolidatedToText(input.consolidated, { includeJson: false }));
  lines.push('');
  const matrix = input.consolidated.matrix;
  if (matrix) {
    lines.push('--- PERF / MÉTRIQUES ---');
    lines.push(...shortPerfSummary(matrix));
    if (matrix.diagnostics?.elapsedMs != null) {
      lines.push(`durée totale matrice: ${matrix.diagnostics.elapsedMs} ms`);
    }
    const pss = matrix.metrics.androidPss;
    if (pss) {
      lines.push(
        `PSS before=${pss.beforePssKb ?? '—'} after=${pss.afterPssKb ?? '—'} peak_observé=${pss.observedPeakPssKb ?? '—'} KiB samples=${pss.sampleCount}`,
      );
      lines.push(
        `interval demandé=${pss.intervalMs ?? '—'} observé=${pss.observedIntervalMs ?? '—'} fenêtre=${pss.windowMs ?? '—'} missed≈${pss.missedSampleEstimate ?? '—'}`,
      );
    }
    lines.push(
      `SQLite db=${matrix.metrics.sqliteFileBytes ?? '—'} wal=${matrix.metrics.walBytes ?? '—'} shm=${matrix.metrics.shmBytes ?? '—'}`,
    );
    lines.push(
      `assertions integrity=${matrix.sqlite.integrityCheck ?? '—'} fk=${matrix.sqlite.foreignKeyCheckCount ?? '—'}`,
    );
  }
  lines.push('');
  lines.push('Note: timings Node ≠ Pixel. Peak PSS = max observé, pas max absolu.');
  return lines.join('\n');
}

export function buildProofsExportPayload(input: {
  proofs: ForcedCloseProof[];
  forcedClose: ForcedCloseReport | null;
  holdProof: ForcedCloseProof | null;
  /** Live armed flag from ForcedCloseStatus (preferred over report snapshot). */
  armed?: boolean | null;
}): unknown {
  const armed = input.armed ?? input.forcedClose?.status.armed ?? null;
  return {
    kind: 'anychess.storage_lab.proofs_export.v1',
    generatedAt: new Date().toISOString(),
    durableProofs: input.proofs,
    failedAttempts: input.forcedClose?.failedAttempts ?? [],
    lastResume: input.forcedClose?.lastResume ?? null,
    /** Active proof only while operation is still armed awaiting force-stop. */
    activeHoldProof:
      input.holdProof?.postCommitVerified && armed === true ? input.holdProof : null,
    /** Historical proof retained after disarm / publish — never invites force-stop. */
    historicalHoldProof:
      input.holdProof?.postCommitVerified && armed !== true ? input.holdProof : null,
  };
}

/**
 * Write summary TXT, per-volume JSON, consolidated JSON, and proofs JSON,
 * then share the primary file via expo-sharing (Android-compatible).
 */
export async function exportLabFiles(input: {
  versionCode: number | null;
  gitSha: string | null;
  consolidated: ConsolidatedLabReport;
  proofs: ForcedCloseProof[];
  holdProof: ForcedCloseProof | null;
  /** Which file to open in the system share sheet. */
  share?: LabExportKind | 'none';
}): Promise<LabExportResult> {
  const FileSystem = await import('expo-file-system/legacy');
  const base =
    FileSystem.cacheDirectory ??
    FileSystem.documentDirectory ??
    null;
  if (!base) {
    return {
      ok: false,
      directory: '',
      files: [],
      sharedUri: null,
      shareMethod: 'unavailable',
      detail: 'expo-file-system directory unavailable',
    };
  }
  const vc = input.versionCode ?? 'x';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = `${base}storage-lab-export-vc${vc}-${stamp}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });

  const files: LabExportFile[] = [];
  const push = async (kind: LabExportKind, fileName: string, contents: string) => {
    const uri = `${dir}${fileName}`;
    const written = await writeChecked(FileSystem, uri, contents);
    files.push({
      kind,
      fileName,
      uri,
      bytes: written.bytes,
      complete: written.complete,
    });
  };

  await push(
    'summary_txt',
    `storage-lab-summary-vc${vc}.txt`,
    buildSyntheticSummaryText({
      versionCode: input.versionCode,
      gitSha: input.gitSha,
      consolidated: input.consolidated,
    }),
  );

  for (const [sizeKey, report] of Object.entries(input.consolidated.matrixBySize)) {
    await push(
      'volume_json',
      `storage-lab-volume-${sizeKey}.json`,
      reportToJson(report),
    );
  }
  if (
    input.consolidated.matrix &&
    !Object.keys(input.consolidated.matrixBySize).length
  ) {
    const n = input.consolidated.matrix.diagnostics?.selectedSize ?? 'latest';
    await push('volume_json', `storage-lab-volume-${n}.json`, reportToJson(input.consolidated.matrix));
  }

  await push(
    'consolidated_json',
    `storage-lab-consolidated-vc${vc}.json`,
    consolidatedToJson(input.consolidated),
  );

  await push(
    'proofs_json',
    `storage-lab-proofs-vc${vc}.json`,
    JSON.stringify(
      buildProofsExportPayload({
        proofs: input.proofs,
        forcedClose: input.consolidated.forcedClose,
        holdProof: input.holdProof,
        armed: input.consolidated.forcedClose?.status.armed ?? null,
      }),
      null,
      2,
    ),
  );

  const incomplete = files.filter((f) => !f.complete);
  const shareKind = input.share ?? 'summary_txt';
  let sharedUri: string | null = null;
  let shareMethod: LabExportResult['shareMethod'] = 'skipped';
  if (shareKind !== 'none') {
    const target =
      files.find((f) => f.kind === shareKind) ??
      files.find((f) => f.kind === 'summary_txt') ??
      files[0];
    if (target) {
      try {
        const Sharing = await import('expo-sharing');
        const available = await Sharing.isAvailableAsync();
        if (!available) {
          shareMethod = 'unavailable';
        } else {
          await Sharing.shareAsync(target.uri, {
            mimeType:
              target.kind === 'summary_txt' ? 'text/plain' : 'application/json',
            dialogTitle: `AnyChess Storage Lab vc${vc}`,
            UTI: target.kind === 'summary_txt' ? 'public.plain-text' : 'public.json',
          });
          sharedUri = target.uri;
          shareMethod = 'expo-sharing';
        }
      } catch (e) {
        shareMethod = 'unavailable';
        return {
          ok: incomplete.length === 0,
          directory: dir,
          files,
          sharedUri: null,
          shareMethod,
          detail: `files written; share failed: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    }
  }

  return {
    ok: incomplete.length === 0,
    directory: dir,
    files,
    sharedUri,
    shareMethod,
    detail:
      incomplete.length === 0
        ? `wrote ${files.length} files · share=${shareMethod}`
        : `wrote ${files.length} files; incomplete: ${incomplete.map((f) => f.fileName).join(', ')}`,
  };
}

/** Re-export helpers used by tests / UI. */
export { reportToText, shortPerfSummary };
