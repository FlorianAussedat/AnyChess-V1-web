import type { PhysicalDiagnosticReport } from './physicalDiagnostic.ts';

const SECRETISH =
  /PRIVATE_|SECRET_|TOKEN_VALUE|Bearer\s+[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]{8,}\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b1\.\s*[a-h][1-8]\b/i;

/** Anonymized export. Facts, hypotheses and confidence stay separate. */
export function physicalDiagnosticText(report: PhysicalDiagnosticReport): string {
  const f = report.facts;
  const lines = [
    `status:${report.status}`,
    `durationMs:${report.durationMs}`,
    'section:facts',
    `physicalValueBytes:${f.physicalValueBytes ?? 'unavailable'}`,
    `logicalDocumentBytes:${f.logicalDocumentBytes ?? 'unavailable'}`,
    `databaseFileBytes:${f.databaseFileBytes ?? 'unavailable'}`,
    `walBytes:${f.walBytes ?? 'unavailable'}`,
    `shmBytes:${f.shmBytes ?? 'unavailable'}`,
    `journalBytes:${f.journalBytes ?? 'unavailable'}`,
    `openingsDatabaseBytes:${f.openingsDatabaseBytes ?? 'unavailable'}`,
    `openingsWalBytes:${f.openingsWalBytes ?? 'unavailable'}`,
    `scoreDatabaseBytes:${f.scoreDatabaseBytes ?? 'unavailable'}`,
    `scoreWalBytes:${f.scoreWalBytes ?? 'unavailable'}`,
    `freeBytes:${f.freeBytes ?? 'unavailable'}`,
    `pageSize:${f.pageSize ?? 'unavailable'}`,
    `pageCount:${f.pageCount ?? 'unavailable'}`,
    `freelistCount:${f.freelistCount ?? 'unavailable'}`,
    `maxPageCount:${f.maxPageCount ?? 'unknown'}`,
    `configuredQuotaBytes:${f.configuredQuotaBytes}`,
    `measuredQuotaBytes:${f.measuredQuotaBytes ?? 'unknown'}`,
    `quotaKind:${f.quotaKind}`,
    `keyCount:${f.keyCount ?? 'unavailable'}`,
    `blockCount:${f.blockCount ?? 'unavailable'}`,
    `referencedBlockCount:${f.referencedBlockCount ?? 'unavailable'}`,
    `protectedBlockCount:${f.protectedBlockCount ?? 'unavailable'}`,
    `unreferencedCandidateCount:${f.unreferencedCandidateCount ?? 'withheld'}`,
    `referencesComplete:${f.referencesComplete}`,
    `inventoryComplete:${f.inventoryComplete}`,
    `concurrentMutation:${f.concurrentMutation}`,
    `cleanupAllowed:${f.cleanupAllowed}`,
    `writes:${f.writes}`,
    `sessionSecretsRead:${f.sessionSecretsRead}`,
    'section:categories',
    ...report.categories.map(
      (row) =>
        `category:${row.category}:${row.unreadable ? 'unreadable' : (row.bytes ?? 'unavailable')}`,
    ),
    'section:errors',
    ...report.errors.map((error) => `error:${error.source}:${error.status}`),
    'section:failure',
    report.lastFailure
      ? `lastFailure:${report.lastFailure.kind}:${report.lastFailure.stage}:${report.lastFailure.nativeCode ?? 'none'}`
      : 'lastFailure:none',
    'section:hypotheses',
    ...report.hypotheses.map(
      (hypothesis) => `hypothesis:${hypothesis.code}:confidence:${hypothesis.confidence}`,
    ),
    'section:steps',
    ...report.steps.map((step) => `step:${step.phase}:${step.status}`),
  ];
  const text = lines.join('\n');
  if (SECRETISH.test(text)) {
    return 'status:partial\nsection:errors\nerror:export:unavailable\n';
  }
  return text;
}

export async function copyDiagnosticReport(
  text: string,
  copy: (value: string) => Promise<boolean>,
): Promise<{ copied: boolean; confirmed: boolean }> {
  const copied = await copy(text);
  return { copied, confirmed: copied };
}
