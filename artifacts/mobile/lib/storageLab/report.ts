import type { LabMetrics } from './metrics.ts';
import type { ScenarioResult } from './scenarios.ts';
import type { LabFailureCapture } from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { STORAGE_LAB_PACKAGE } from './constants.ts';
import type { EnvProbeReport } from './envProbe.ts';
import type { ForcedCloseReport } from './forcedClose.ts';
import type { PreflightResult } from './budgets.ts';
import type { VerifyPublishedResult } from './verifyPublished.ts';
import type { PerfSnapshot } from './perfProbe.ts';
import { summarizePerf } from './perfProbe.ts';

export type LabDiagnostics = {
  api: {
    textEncoder: boolean;
    webCryptoSubtle: boolean;
    expoCrypto: boolean;
    nodeCrypto: boolean;
    backend: 'webcrypto' | 'expo-crypto' | 'node-crypto' | 'unavailable';
  };
  sha256SelfTest: {
    ok: boolean;
    emptyDigest: string | null;
    backend: string;
    error?: string;
  } | null;
  lastFailure: LabFailureCapture | null;
  journalState: string | null;
  backend: string | null;
  cursor: number | null;
  elapsedMs: number | null;
  selectedSize?: number | null;
  testedSizes?: number[];
  preflight?: PreflightResult | null;
  progress?: LabProgressEvent[];
};

export type LabProgressEvent = {
  at: string;
  phase: string;
  size?: number;
  batch?: number | null;
  cursor?: number | null;
  message?: string;
};

export type StorageLabReport = {
  kind: 'anychess.storage_lab.report.v1';
  package: string;
  client: string;
  gitSha: string | null;
  versionCode?: number | null;
  instrumented?: boolean;
  generatedAt: string;
  scenarios: ScenarioResult[];
  metrics: LabMetrics;
  sqlite: {
    integrityCheck: string | null;
    foreignKeyCheckCount: number | null;
    games: number | null;
    folders: number | null;
    annotations: number | null;
    digests: { source: string | null; target: string | null };
  };
  diagnostics?: LabDiagnostics;
  /** Lab-only perf probe snapshot (vc12). Absent when instrumentation off. */
  perf?: PerfSnapshot | null;
  /** Per-volume SQLite file samples (db/wal/shm) when collected. */
  sqliteFilesByPhase?: Array<{
    phase: string;
    size?: number;
    dbBytes: number | null;
    walBytes: number | null;
    shmBytes: number | null;
    journalBytes: number | null;
    dbStatus?: string;
    walStatus?: string;
    shmStatus?: string;
    journalStatus?: string;
  }>;
  risks: string[];
};

/** Consolidated export: environment + matrix + forced-close + remaining validations. */
export type ConsolidatedLabReport = {
  interruptionHistory?: { savedAt: string; resumeGitSha: string | null; report: ForcedCloseReport }[];
  kind: 'anychess.storage_lab.consolidated.v1';
  package: string;
  generatedAt: string;
  gitSha: string | null;
  /** Installed lab versionCode (never hardcode vcN in titles). */
  versionCode: number | null;
  environment: EnvProbeReport | null;
  /** Latest matrix report for the current binary session (may be historical if restored). */
  matrix: StorageLabReport | null;
  /** All retained matrix reports keyed by selected volume size. */
  matrixBySize: Record<string, StorageLabReport>;
  /** True when `matrix` was restored from history of a previous binary. */
  matrixIsHistorical: boolean;
  forcedClose: ForcedCloseReport | null;
  verifyPublished: VerifyPublishedResult | null;
  remainingValidations: string[];
};

export function buildReport(input: {
  scenarios: ScenarioResult[];
  metrics: LabMetrics;
  gitSha?: string | null;
  versionCode?: number | null;
  instrumented?: boolean;
  sqlite?: StorageLabReport['sqlite'];
  diagnostics?: LabDiagnostics;
  perf?: PerfSnapshot | null;
  sqliteFilesByPhase?: StorageLabReport['sqliteFilesByPhase'];
}): StorageLabReport {
  const pssNative = input.metrics.availability.androidPss === 'native';
  const risks = [
    pssNative
      ? 'Android PSS sampled (observed peak across interval — not a guaranteed absolute max).'
      : 'Android PSS unavailable — memory recipe NOT validated on device.',
    'Forced process death must be performed manually on device (AsyncStorage KV for resume) — distinct from simulated disk_full.',
    'This lab never activates migration in distributed AnyChess builds.',
    'Isolated engine scenarios (incomplete_source, owner_switch_aba, consumer_suspended_under_lock, synthetic_backup_roundtrip) use synthetic data + migrateSynthetic — not live AnyChess product consumers.',
    'Node timings are not Pixel-representative.',
  ];
  return {
    kind: 'anychess.storage_lab.report.v1',
    package: STORAGE_LAB_PACKAGE,
    client: 'storagelab',
    gitSha: input.gitSha ?? null,
    versionCode: input.versionCode,
    instrumented: input.instrumented,
    generatedAt: new Date().toISOString(),
    scenarios: input.scenarios,
    metrics: input.metrics,
    sqlite: input.sqlite ?? {
      integrityCheck: null,
      foreignKeyCheckCount: null,
      games: null,
      folders: null,
      annotations: null,
      digests: { source: null, target: null },
    },
    diagnostics: input.diagnostics,
    perf: input.perf ?? null,
    sqliteFilesByPhase: input.sqliteFilesByPhase,
    risks,
  };
}

export function remainingValidations(input: {
  currentSha?: string | null;
  matrixBySize?: Record<string, StorageLabReport>;
  verification?: VerifyPublishedResult | null;
  matrix: StorageLabReport | null;
  forcedClose: ForcedCloseReport | null;
  envProbe: EnvProbeReport | null;
}): string[] {
  const left: string[] = [];
  if (!input.envProbe) left.push('environment_probe');
  else if (!input.envProbe.passed) left.push('environment_probe_failed');
  if (!input.matrix) left.push('automated_matrix');
  else {
    const failed = input.matrix.scenarios.filter(
      (s) => s.status === 'failed' || s.status === 'not_run',
    );
    if (failed.length) {
      left.push(`matrix_gaps:${failed.map((f) => f.id).join(',')}`);
    }
    if (!input.matrix.metrics.availability.memoryRecipeValidated) {
      left.push('memory_recipe_not_validated');
    }
  }
  if (!input.forcedClose?.lastResume) {
    left.push('physical_force_stop_resume');
  } else {
    const r = input.forcedClose.lastResume;
    if (!r.resumeOk) left.push('forced_close_resume_not_ok');
    if (!r.sameOperationId) left.push('forced_close_operation_id');
    if (
      r.resumeKind !== 'recovery_blocked_before_first_commit' &&
      r.resumeKind !== 'published_without_sufficient_physical_proof' &&
      !r.resumedNotFromZero
    ) {
      left.push('forced_close_resume_cursor');
    }
    if (!r.physicalInterruptValidated && r.resumeKind !== 'recovery_blocked_before_first_commit') {
      left.push('forced_close_physical_proof');
    }
    if (!r.noDuplication) left.push('forced_close_duplication');
    if (!r.integrityAfterReopen?.passed) left.push('forced_close_integrity_reopen');
    if (r.error) left.push(`forced_close_error:${r.error.slice(0, 80)}`);
  }
  if (input.currentSha !== undefined) {
    const current = (sha?: string | null) => !!sha && /^[a-f0-9]{40}$/.test(sha) && sha === input.currentSha;
    for (const n of [1000, 5000]) {
      const m = input.matrixBySize?.[n];
      if (!current(m?.gitSha) || !m?.perf || !m.metrics.availability.memoryRecipeValidated ||
        !m.scenarios.some(r => r.id === 'migrate_happy' && r.status === 'passed') ||
        !m.scenarios.some(r => r.id === 'integrity_after_reopen' && r.status === 'passed')) {
        left.push('current_instrumented_recipe_' + n);
      }
    }
    const resume = input.forcedClose?.lastResume;
    if (!current(resume?.gitSha) || !resume?.physicalInterruptValidated ||
        !current(resume.preInterruptProof?.gitSha) || resume.preInterruptProof?.journalState !== 'copying') {
      left.push('current_physical_copy');
    }
    const v = input.verification;
    if (!current(v?.gitSha) || !v?.passed || !v.operationId || v.operationId !== resume?.operationId ||
        !resume || Date.parse(v.verifiedAt) < Date.parse(input.forcedClose!.generatedAt)) {
      left.push('current_independent_reopen');
    }
  }
  return left;
}

export function buildConsolidatedReport(input: {
  interruptionHistory?: ConsolidatedLabReport['interruptionHistory'];
  gitSha?: string | null;
  versionCode?: number | null;
  environment?: EnvProbeReport | null;
  matrix?: StorageLabReport | null;
  matrixBySize?: Record<string, StorageLabReport>;
  matrixIsHistorical?: boolean;
  forcedClose?: ForcedCloseReport | null;
  verifyPublished?: VerifyPublishedResult | null;
}): ConsolidatedLabReport {
  const environment = input.environment ?? null;
  const matrix = input.matrix ?? null;
  const forcedClose = input.forcedClose ?? null;
  const matrixBySize = { ...input.matrixBySize };
  if (matrix) {
    const sizeKey = String(matrix.diagnostics?.selectedSize ?? 'latest');
    if (!matrixBySize[sizeKey]) matrixBySize[sizeKey] = matrix;
  }
  for (const [size, m] of Object.entries(matrixBySize)) {
    if (m.versionCode == null && m.gitSha && /^[a-f0-9]{40}$/.test(m.gitSha)) {
      matrixBySize[size] = { ...m, versionCode: releasedBuilds[m.gitSha] ?? null };
    }
  }
  return {
    kind: 'anychess.storage_lab.consolidated.v1',
    package: STORAGE_LAB_PACKAGE,
    generatedAt: new Date().toISOString(),
    gitSha: input.gitSha ?? null,
    versionCode: input.versionCode ?? null,
    environment,
    matrix,
    matrixBySize,
    interruptionHistory: input.interruptionHistory,
    matrixIsHistorical: input.matrixIsHistorical ?? false,
    forcedClose,
    verifyPublished: input.verifyPublished ?? null,
    remainingValidations: remainingValidations({ matrix, matrixBySize, forcedClose, envProbe: environment, currentSha: input.gitSha ?? null, verification: input.verifyPublished }),
  };
}

export function reportToJson(report: StorageLabReport): string {
  return JSON.stringify(report, null, 2);
}

/** Short synthetic text — pair with consolidatedToJson for detail. */
// Exact embedded SHAs from the GitHub storage-lab-vcN release notes.
const releasedBuilds: Record<string, number> = {
  '70def5416298ae36cbd6bd99ac0d237004c1c6ab': 1,
  '78db9c8b074ed539d8a4c7294d1081c908c85f91': 2,
  'd77da59eefd7515162a09ed59a70be1c641b827e': 3,
  'bdf53bed1de582c96cfdb3e543809f3eeade05d4': 4,
  'cb5f786cd29d2cc0e3ddcefb91fec1b1fab50fe5': 5,
  '0b030c82547bb810baa50a2c9380d5e12d48ad05': 6,
  '343eed9f1eb85f332a5df3f6a9dde9d32cca2aa3': 7,
  '95adea32e70225f709fb6fd0cf9956b52775290f': 8,
  '34fe7ec9e69efa9cdd7c75369bb6a6f23ba24583': 9,
  '048147e589f62fac459ec2f2b9d0055c5f5b6c54': 10,
  'c61de60c46a4e6a104e002489874ff2bb1bc883f': 11,
  '3dabef8814a8af1e18f0409b27d60ad469de9651': 12,
};

export function recipeOrigin(entry: { gitSha?: string | null; versionCode?: number | null }, current: string | null) {
  const sha = entry.gitSha;
  const vc = entry.versionCode ?? (sha && /^[a-f0-9]{40}$/.test(sha) ? releasedBuilds[sha] : null) ?? '?';
  const same = sha && /^[a-f0-9]{40}$/.test(sha) && sha === current;
  return `vc${vc} · ${sha ?? 'SHA inconnu'} · ${same ? 'même commit' : 'historique / origine à vérifier'}`;
}

export function consolidatedToText(
  report: ConsolidatedLabReport,
  opts?: { includeJson?: boolean },
): string {
  const lines: string[] = [];
  const vc =
    report.versionCode != null ? `vc${report.versionCode}` : 'vc?';
  lines.push(`AnyChess Storage Lab — rapport consolidé ${vc}`);
  lines.push(`package: ${report.package}`);
  lines.push(`généré: ${report.generatedAt}`);
  lines.push(`git: ${report.gitSha ?? 'indisponible'}`);
  lines.push(`versionCode installé: ${report.versionCode ?? 'indisponible'}`);
  lines.push('');
  lines.push(
    `Environnement: ${report.environment ? (report.environment.passed ? 'passed' : 'failed') : 'non exécuté'}`,
  );
  lines.push(
    `Matrice: ${
      report.matrix
        ? `${report.matrixIsHistorical ? 'historique' : 'session'} · sizes=[${Object.keys(report.matrixBySize).join(',') || '?'}]`
        : 'absente'
    }`,
  );
  for (const [n, m] of Object.entries(report.matrixBySize)) {
    lines.push(`n=${n} · ${recipeOrigin(m, report.gitSha)} · PerfProbe=${m.instrumented ?? (m.perf ? true : '?')}`);
  }
  const proofs = report.forcedClose?.preInterruptProofs ?? [];
  if (proofs.length) {
    lines.push(`Preuves after_commit durables: ${proofs.length}`);
    for (const p of proofs) {
      lines.push(
        `  n=${p.size ?? "?"} · ${recipeOrigin(p, report.gitSha)} · #${p.interruptIndex} cursor=${p.cursor} op=${p.operationId ?? '—'} postCommit=${p.postCommitVerified}`,
      );
    }
  }
  const attempts = report.forcedClose?.failedAttempts ?? [];
  if (attempts.length) {
    lines.push(`Tentatives échouées: ${attempts.length}`);
    for (const a of attempts.slice(-5)) {
      lines.push(`  n=${a.size ?? "?"} · ${recipeOrigin(a, report.gitSha)} · ${a.kind} · ${a.safeFailureCode ?? '—'} · ${a.detail.slice(0, 160)}`);
    }
  }
  const resume = report.forcedClose?.lastResume;
  if (!resume) {
    lines.push(
      proofs.length
        ? 'Interruption physique: preuve enregistrée — reprise non complétée'
        : 'Interruption physique: non complétée',
    );
  } else {
    lines.push(`Reprise n=${resume.size ?? "?"} · ${recipeOrigin(resume, report.gitSha)}`);
    const okLabel = resume.resumeOk ? 'reprise ok' : 'reprise ÉCHEC';
    lines.push(
      `Interruption physique: ${okLabel} · kind=${resume.resumeKind} · backend=${resume.backend} games=${resume.games} physicalValidated=${resume.physicalInterruptValidated} resumedNotFromZero=${resume.resumedNotFromZero}`,
    );
    if (resume.resumeRoleNote) lines.push(`  rôle: ${resume.resumeRoleNote}`);
    if (resume.journalStateBeforeResume) {
      lines.push(
        `  journal avant reprise: ${resume.journalStateBeforeResume} · copyComplete=${resume.copyCompleteBeforeResume ?? '?'}`,
      );
    }
    if (resume.error) lines.push(`  erreur: ${resume.error}`);
    if (resume.labCapture) {
      lines.push(
        `  labCapture: ${resume.labCapture.phase}/${resume.labCapture.functionName} cursor=${resume.labCapture.cursor} conn=${resume.labCapture.connectionId ?? '—'}`,
      );
      lines.push(
        `  original: ${resume.labCapture.originalName}: ${resume.labCapture.originalMessage}`,
      );
    }
    if (resume.integrityAfterReopen) {
      lines.push(
        `  integrityAfterReopen: passed=${resume.integrityAfterReopen.passed} · ${resume.integrityAfterReopen.detail}`,
      );
    }
    lines.push(
      `  (distinct de panne simulée · interruptions/preuves=${proofs.length})`,
    );
  }
  for (const h of report.interruptionHistory ?? []) {
    const last = h.report.lastResume;
    lines.push(`Historique reprise n=${h.report.size} · ${h.savedAt} · ${recipeOrigin({ gitSha: last?.gitSha ?? h.resumeGitSha, versionCode: last?.versionCode }, report.gitSha)}`);
    for (const proof of h.report.preInterruptProofs ?? []) {
      lines.push(`  arrêt #${proof.interruptIndex} · curseur=${proof.cursor} · ${recipeOrigin(proof, report.gitSha)}`);
    }
  }
  if (report.verifyPublished) {
    lines.push(`Contrôle n=${report.verifyPublished.expectedGames} · ${recipeOrigin(report.verifyPublished, report.gitSha)}`);
    lines.push(
      `Vérif. publiée: ${report.verifyPublished.passed ? 'passed' : 'failed'} · ${report.verifyPublished.integrity.detail}`,
    );
  }
  lines.push('');
  lines.push('Validations restantes:');
  if (!report.remainingValidations.length) {
    lines.push('- (aucune — dossier complet côté lab)');
  } else {
    for (const r of report.remainingValidations) lines.push(`- ${r}`);
  }
  if (opts?.includeJson) {
    lines.push('');
    lines.push('--- JSON détaillé ---');
    lines.push(JSON.stringify(report, null, 2));
  } else {
    lines.push('');
    lines.push('(JSON détaillé omis — passer includeJson pour l’export complet)');
  }
  return lines.join('\n');
}

export function consolidatedToJson(report: ConsolidatedLabReport): string {
  return JSON.stringify(report, null, 2);
}

export function reportToText(report: StorageLabReport): string {
  const lines: string[] = [];
  lines.push('AnyChess Storage Lab — rapport');
  lines.push(`package: ${report.package}`);
  lines.push(`généré: ${report.generatedAt}`);
  lines.push(`git: ${report.gitSha ?? 'indisponible'}`);
  if (report.diagnostics?.selectedSize != null) {
    lines.push(
      `volume sélectionné / testé: ${report.diagnostics.selectedSize} (exact — pas de substitution silencieuse)`,
    );
  }
  if (report.diagnostics?.testedSizes?.length) {
    lines.push(`volumes exécutés: ${report.diagnostics.testedSizes.join(', ')}`);
  }
  lines.push('');
  lines.push('Scénarios:');
  for (const s of report.scenarios) {
    const exec = s.execution ? ` {${s.execution}}` : '';
    const kind = s.outcomeKind ? ` <${s.outcomeKind}>` : '';
    lines.push(
      `- [${s.status}] ${s.id}${s.size != null ? ` (n=${s.size})` : ''}${exec}${kind}`,
    );
    if (s.detail) lines.push(`    ${s.detail}`);
    if (s.error) lines.push(`    erreur: ${s.error}`);
    if (s.assertions) {
      const failed = Object.entries(s.assertions).filter(
        ([k, v]) => !k.includes('.') && v === false,
      );
      if (failed.length) {
        lines.push(`    assertions échouées: ${failed.map(([k]) => k).join(', ')}`);
      }
    }
    if (s.artifacts) {
      const a = s.artifacts;
      const bits = [
        a.durationMs != null ? `durée=${a.durationMs}ms` : null,
        a.games != null ? `games=${a.games}` : null,
        a.folders != null ? `folders=${a.folders}` : null,
        a.migratedRecords != null ? `migratedRecords=${a.migratedRecords}` : null,
        a.sourceDigest ? `src=${a.sourceDigest.slice(0, 12)}…` : null,
        a.targetDigest ? `tgt=${a.targetDigest.slice(0, 12)}…` : null,
        a.backend ? `backend=${a.backend}` : null,
      ].filter(Boolean);
      if (bits.length) lines.push(`    artefacts: ${bits.join(' · ')}`);
    }
  }
  lines.push('');
  lines.push('Métriques:');
  lines.push(`- mémoire process: ${report.metrics.availability.processMemory}`);
  lines.push(`- PSS Android: ${report.metrics.availability.androidPss}`);
  lines.push(
    `- recette mémoire validée: ${report.metrics.availability.memoryRecipeValidated}`,
  );
  if (report.metrics.androidPss) {
    const p = report.metrics.androidPss;
    lines.push(
      `- PSS observé: before=${p.beforePssKb ?? 'n/d'} after=${p.afterPssKb ?? 'n/d'} peak_observé=${p.observedPeakPssKb ?? 'n/d'} KiB · samples=${p.sampleCount} · interval_demandé=${p.intervalMs ?? 'n/d'} ms · interval_observé=${p.observedIntervalMs ?? 'n/d'} ms`,
    );
    if (p.windowMs != null || p.missedSampleEstimate != null) {
      lines.push(
        `    fenêtre=${p.windowMs ?? 'n/d'} ms · expected≈${p.expectedSampleCount ?? 'n/d'} · missed≈${p.missedSampleEstimate ?? 'n/d'} · firstAt=${p.firstSampleAtMs ?? 'n/d'} · lastAt=${p.lastSampleAtMs ?? 'n/d'}`,
      );
    }
    lines.push(`    note: ${p.note}`);
    if (p.cursorWindowSuspected) {
      lines.push(`- CursorWindow suspecté: ${p.cursorWindowEvidence}`);
    }
  }
  if (report.perf?.enabled) {
    const sum = summarizePerf(report.perf);
    lines.push('');
    lines.push('Perf (inclusif/exclusif):');
    lines.push(
      `- total=${report.perf.totalInclusiveMs.toFixed(1)} ms · instrumentation=${report.perf.instrumentationMs.toFixed(2)} ms (${report.perf.instrumentationCalls} ops)`,
    );
    lines.push(
      `- copy_excl=${sum.copyExclusiveMs.toFixed(1)} · verify_excl=${sum.verifyExclusiveMs.toFixed(1)} · sha256_calls=${sum.sha256Calls} · insert=${sum.sqliteInsertCalls} · select=${sum.sqliteSelectCalls}`,
    );
    for (const b of report.perf.buckets) {
      lines.push(
        `  · ${b.category}: excl=${b.exclusiveMs.toFixed(1)} ms incl=${b.inclusiveMs.toFixed(1)} ms calls=${b.calls} avg=${b.calls ? (b.exclusiveMs / b.calls).toFixed(3) : '0'} ms`,
      );
    }
  }
  if (report.sqliteFilesByPhase?.length) {
    lines.push('');
    lines.push('Fichiers SQLite par phase:');
    for (const f of report.sqliteFilesByPhase) {
      lines.push(
        `  · ${f.phase}${f.size != null ? ` n=${f.size}` : ''}: db=${f.dbBytes ?? '—'}(${f.dbStatus ?? '?'}) wal=${f.walBytes ?? '—'}(${f.walStatus ?? '?'}) shm=${f.shmBytes ?? '—'}(${f.shmStatus ?? '?'}) journal=${f.journalBytes ?? '—'}(${f.journalStatus ?? '?'})`,
      );
    }
  }
  lines.push(
    `- disque libre avant: ${report.metrics.availability.freeDiskBytes}${
      report.metrics.freeDiskBytes != null ? ` (${report.metrics.freeDiskBytes} octets)` : ''
    }`,
  );
  if (report.metrics.freeDiskBytesAfter != null) {
    lines.push(`- disque libre après: ${report.metrics.freeDiskBytesAfter} octets`);
  }
  if (report.metrics.sqliteFileBytes != null) {
    lines.push(`- SQLite db: ${report.metrics.sqliteFileBytes} o`);
  }
  if (report.metrics.walBytes != null) lines.push(`- WAL: ${report.metrics.walBytes} o`);
  if (report.metrics.shmBytes != null) lines.push(`- SHM: ${report.metrics.shmBytes} o`);
  if (report.metrics.journalBytes != null) {
    lines.push(`- journal: ${report.metrics.journalBytes} o`);
  }
  if (report.metrics.decodeMemory) {
    lines.push(
      `- decode Δheap=${report.metrics.decodeMemory.heapDelta} Δrss=${report.metrics.decodeMemory.rssDelta}`,
    );
  }
  for (const t of report.metrics.timings) {
    lines.push(`- phase ${t.stage}: ${t.durationMs ?? '?'} ms`);
  }
  if (report.diagnostics) {
    const d = report.diagnostics;
    lines.push('');
    lines.push('Diagnostics (lab):');
    lines.push(
      `- API SHA: backend=${d.api.backend} TextEncoder=${d.api.textEncoder} subtle=${d.api.webCryptoSubtle} expo-crypto=${d.api.expoCrypto} node:crypto=${d.api.nodeCrypto}`,
    );
    if (d.sha256SelfTest) {
      lines.push(
        `- autotest SHA-256: ${d.sha256SelfTest.ok ? 'ok' : 'FAILED'} empty=${d.sha256SelfTest.emptyDigest?.slice(0, 12) ?? 'n/d'}…`,
      );
      if (d.sha256SelfTest.error) lines.push(`    ${d.sha256SelfTest.error}`);
    }
    lines.push(`- backend publication: ${d.backend ?? 'n/d'}`);
    lines.push(`- curseur: ${d.cursor ?? 'n/d'}`);
    lines.push(`- durée écoulée: ${d.elapsedMs != null ? `${d.elapsedMs} ms` : 'n/d'}`);
    if (d.preflight) {
      lines.push(
        `- préflight volume n=${d.preflight.size}: ${d.preflight.ok ? 'ok' : 'bloqué'} · mémoire=${d.preflight.memoryValidation}`,
      );
      for (const reason of d.preflight.reasons) lines.push(`    ${reason}`);
    }
    if (d.lastFailure) {
      lines.push(
        `- échec: phase=${d.lastFailure.phase} fn=${d.lastFailure.functionName} type=${d.lastFailure.originalName}`,
      );
      lines.push(`    message: ${d.lastFailure.originalMessage}`);
      if (d.lastFailure.stack) {
        lines.push('    stack:');
        for (const line of d.lastFailure.stack.split('\n')) {
          lines.push(`      ${line}`);
        }
      }
    }
  }
  lines.push('');
  lines.push('SQLite:');
  lines.push(`- integrity_check: ${report.sqlite.integrityCheck ?? 'n/d'}`);
  lines.push(`- foreign_key_check: ${report.sqlite.foreignKeyCheckCount ?? 'n/d'}`);
  lines.push(`- games: ${report.sqlite.games ?? 'n/d'}`);
  lines.push(`- folders: ${report.sqlite.folders ?? 'n/d'}`);
  lines.push(`- annotations: ${report.sqlite.annotations ?? 'n/d'}`);
  lines.push(`- digest source: ${report.sqlite.digests.source ?? 'n/d'}`);
  lines.push(`- digest target: ${report.sqlite.digests.target ?? 'n/d'}`);
  lines.push('');
  lines.push('Risques:');
  for (const r of report.risks) lines.push(`- ${r}`);
  for (const n of report.metrics.notes) lines.push(`- note: ${n}`);
  return lines.join('\n');
}
