import type { LabMetrics } from './metrics.ts';
import type { ScenarioResult } from './scenarios.ts';
import type { LabFailureCapture } from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { STORAGE_LAB_PACKAGE } from './constants.ts';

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
};

export type StorageLabReport = {
  kind: 'anychess.storage_lab.report.v1';
  package: string;
  client: string;
  gitSha: string | null;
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
  risks: string[];
};

export function buildReport(input: {
  scenarios: ScenarioResult[];
  metrics: LabMetrics;
  gitSha?: string | null;
  sqlite?: StorageLabReport['sqlite'];
  diagnostics?: LabDiagnostics;
}): StorageLabReport {
  return {
    kind: 'anychess.storage_lab.report.v1',
    package: STORAGE_LAB_PACKAGE,
    client: 'storagelab',
    gitSha: input.gitSha ?? null,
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
    risks: [
      'Android PSS unavailable — memory recipe NOT validated on device.',
      'Forced process death must be performed manually on device (AsyncStorage KV for resume).',
      'This lab never activates migration in distributed AnyChess builds.',
    ],
  };
}

export function reportToJson(report: StorageLabReport): string {
  return JSON.stringify(report, null, 2);
}

export function reportToText(report: StorageLabReport): string {
  const lines: string[] = [];
  lines.push('AnyChess Storage Lab — rapport');
  lines.push(`package: ${report.package}`);
  lines.push(`généré: ${report.generatedAt}`);
  lines.push(`git: ${report.gitSha ?? 'indisponible'}`);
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
  lines.push(
    `- disque libre: ${report.metrics.availability.freeDiskBytes}${
      report.metrics.freeDiskBytes != null ? ` (${report.metrics.freeDiskBytes} octets)` : ''
    }`,
  );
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
