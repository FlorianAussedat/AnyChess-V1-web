import type { LabMetrics } from './metrics.ts';
import type { ScenarioResult } from './scenarios.ts';
import { STORAGE_LAB_PACKAGE } from './constants.ts';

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
  risks: string[];
};

export function buildReport(input: {
  scenarios: ScenarioResult[];
  metrics: LabMetrics;
  gitSha?: string | null;
  sqlite?: StorageLabReport['sqlite'];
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
    lines.push(`- [${s.status}] ${s.id}${s.size != null ? ` (n=${s.size})` : ''}`);
    if (s.detail) lines.push(`    ${s.detail}`);
    if (s.error) lines.push(`    erreur: ${s.error}`);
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
