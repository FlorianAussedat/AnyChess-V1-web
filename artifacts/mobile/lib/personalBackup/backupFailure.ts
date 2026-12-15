/**
 * Map personal-backup failures to stable codes for UI diagnostics.
 * Never invent success: unknown messages stay `unknown` with the raw detail.
 */

export type PersonalBackupFailurePhase =
  | 'admission'
  | 'collect'
  | 'encode'
  | 'transfer'
  | 'restore_prepare'
  | 'restore_apply'
  | 'unknown';

export type PersonalBackupFailureCode =
  | 'consumer_suspended'
  | 'library_published_no_port'
  | 'sqlite_handle_expired'
  | 'synthetic_only'
  | 'score_unavailable'
  | 'score_attachment_too_large'
  | 'export_self_invalid'
  | 'concurrent_mutation'
  | 'transfer_failed'
  | 'transfer_unavailable'
  | 'restore_pending'
  | 'storage_busy'
  | 'backup_invalid'
  | 'owner_changed'
  | 'stale_library'
  | 'unknown';

export type PersonalBackupFailure = {
  code: PersonalBackupFailureCode;
  phase: PersonalBackupFailurePhase;
  detail: string;
};

const CODE_PHASE: Partial<
  Record<PersonalBackupFailureCode, PersonalBackupFailurePhase>
> = {
  consumer_suspended: 'admission',
  library_published_no_port: 'admission',
  sqlite_handle_expired: 'admission',
  synthetic_only: 'admission',
  score_unavailable: 'collect',
  score_attachment_too_large: 'encode',
  export_self_invalid: 'encode',
  concurrent_mutation: 'collect',
  transfer_failed: 'transfer',
  transfer_unavailable: 'transfer',
  restore_pending: 'restore_prepare',
  storage_busy: 'admission',
  backup_invalid: 'restore_prepare',
  owner_changed: 'restore_prepare',
  stale_library: 'restore_prepare',
};

function matchCode(message: string): PersonalBackupFailureCode {
  if (/consumer_suspended/.test(message)) return 'consumer_suspended';
  if (/library_published_backup_requires_workspace_port/.test(message))
    return 'library_published_no_port';
  if (/sqlite_handle_expired|NullPointerException.*NativeDatabase/i.test(message))
    return 'sqlite_handle_expired';
  if (/synthetic_only/.test(message)) return 'synthetic_only';
  if (/score_unavailable/.test(message)) return 'score_unavailable';
  if (/score_attachment_too_large/.test(message)) return 'score_attachment_too_large';
  if (/export_self_invalid/.test(message)) return 'export_self_invalid';
  if (/concurrent_mutation|docs_changed_during_collect|account_changed/.test(message))
    return 'concurrent_mutation';
  if (/transfer_unavailable/.test(message)) return 'transfer_unavailable';
  if (/transfer_failed/.test(message)) return 'transfer_failed';
  if (/restore_pending|no_restore_pending/.test(message)) return 'restore_pending';
  if (/storage_busy/.test(message)) return 'storage_busy';
  if (/backup_invalid|backup_library_missing/.test(message)) return 'backup_invalid';
  if (/owner_changed/.test(message)) return 'owner_changed';
  if (/stale_library/.test(message)) return 'stale_library';
  return 'unknown';
}

export function classifyPersonalBackupFailure(
  error: unknown,
  phaseHint?: PersonalBackupFailurePhase,
): PersonalBackupFailure {
  const detail =
    error instanceof Error
      ? error.message || error.name
      : typeof error === 'string'
        ? error
        : String(error);
  const code = matchCode(detail);
  return {
    code,
    phase: phaseHint ?? CODE_PHASE[code] ?? 'unknown',
    detail,
  };
}

/** One-line diagnostic for the Sauvegardes error strip (human + machine). */
export function formatPersonalBackupFailure(
  failure: PersonalBackupFailure,
  userMessage: string,
): string {
  return `${userMessage}\n[${failure.phase}/${failure.code}] ${failure.detail}`;
}
