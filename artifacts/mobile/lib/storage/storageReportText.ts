import type { SyncAudit } from '../cloud/CloudSyncEngine.ts';
import type { StorageReport } from './storageDiagnostics.ts';
import type { MessageKey } from '../i18n/messages.ts';
const categories: MessageKey[] = [
  'storage.openings',
  'storage.games',
  'storage.translations',
  'storage.queue',
  'storage.mastery',
  'storage.enrichments',
  'storage.folderSheets',
  'storage.reviewActivation',
  'storage.statsMeta',
  'storage.preferences',
  'storage.profile',
  'storage.openingQuiz',
  'storage.moveNaming',
  'storage.playMove',
  'storage.blind',
  'storage.puzzleHistory',
  'storage.puzzleStreaks',
  'storage.cultureHistory',
  'storage.cultureFeedback',
  'storage.endgames',
  'storage.theoretical',
  'storage.continueLine',
  'storage.communityDownloads',
  'storage.communityPending',
];

function categoryLabel(
  category: string | undefined,
  index: number,
  t: Translate,
): string {
  if (category && category.startsWith('storage.')) {
    return t(category as MessageKey);
  }
  return t(categories[index] ?? 'storage.recovery');
}
type Translate = (
  key: MessageKey,
  vars?: Record<string, string | number>,
) => string;
/** Fixed labels/numeric aggregates only. Never format raw root keys or contents. */
export function storageReportText(report: StorageReport, t: Translate): string {
  const size = (bytes: number) =>
    t('storage.size', { value: Math.ceil(bytes / 1024) });
  const lines = [
    t('storage.total', { size: size(report.measuredPhysicalValueBytes) }),
    t('storage.shared', { size: size(report.blocks.sharedPoolBytes ?? 0) }),
    t('storage.backups', {
      count: report.snapshots.backups,
      size: size(report.snapshots.backupPhysicalBytes),
    }),
    t('storage.workspaces', {
      count: report.snapshots.workspaces,
      size: size(report.snapshots.workspacePhysicalBytes),
    }),
    t('storage.blocks', {
      count: report.blocks.count,
      referenced: report.blocks.referencedCount,
      candidates: report.blocks.unreferencedCandidateCount,
    }),
    t('storage.integrity', {
      unreadable: report.unreadableRows,
      invalid: report.snapshots.invalidOrUnreadableRoots,
    }),
    '',
    t('storage.categories'),
    ...report.categories.map(
      (row, i) =>
        `${categoryLabel(row.category, i, t)} : ${size(row.bytes)}${row.unreadable ? ' — ' + t('storage.unreadable') : ''}`,
    ),
    '',
    t('storage.avatars', { size: size(report.otherCopies.avatarBytes) }),
    t('storage.guest', { size: size(report.otherCopies.guestVaultBytes) }),
  ];
  if(!report.blocks.referencesComplete)lines.push('',t('storage.incomplete'));
  const failure = report.lastFailure;
  lines.push(
    '',
    failure
      ? t('storage.failure', {
          stage: failure.stage,
          kind: failure.kind,
          category:
            failure.category === null
              ? t('storage.recovery')
              : t(categories[failure.category] ?? 'storage.recovery'),
          size: size(failure.requestedBytes),
        }) +
        (failure.operation || failure.nativeCode
          ? ` [${[failure.operation, failure.nativeCode].filter(Boolean).join(' / ')}]`
          : '')
      : t('storage.noFailure'),
  );
  const cause = report.cause;
  if (cause) {
    const pct =
      cause.fillRatioApprox == null
        ? '—'
        : `${Math.min(999, Math.round(cause.fillRatioApprox * 100))}%`;
    lines.push(
      '',
      t('storage.causeHypothesis', {
        code: cause.hypothesisCode,
        fill: pct,
      }),
      t('storage.causeBodies', {
        count: cause.repertoireBodyShards.count,
        size: size(cause.repertoireBodyShards.bytes),
      }),
      t('storage.causeStatsBatches', {
        count: cause.statsBatchShards.count,
        size: size(cause.statsBatchShards.bytes),
      }),
      t('storage.causeCandidates', {
        size: size(cause.unreferencedCandidateBytes),
      }),
    );
  }
  lines.push('', t('storage.limits'));
  return lines.join('\n');
}

/** Session-only operation counts and allowlisted category/reason labels. */
export function syncReportText(audit: SyncAudit | undefined, t: Translate): string {
  if (!audit) return '';
  return [t('sync.audit', { passes: audit.passes, reads: audit.reads, pushes: audit.pushes, applies: audit.applies }),
    ...audit.pending.map(row => t('sync.auditReason', {
      category: row.category !== null && categories[row.category] ? t(categories[row.category]) : t('sync.allCategories'),
      reason: t(`sync.reason.${row.reason}` as MessageKey),
    }))].join('\n');
}
