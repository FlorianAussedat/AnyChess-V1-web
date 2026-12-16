/**
 * Map personal-backup failures to stable codes for UI diagnostics.
 * Never invent success: unknown messages stay `unknown` with the raw detail.
 * Walk Error.cause so CloudOperationError('local_storage') wrapping
 * consumer_suspended still classifies as admission/consumer_suspended.
 */

export type PersonalBackupFailurePhase =
  | 'admission'
  | 'collect'
  | 'encode'
  | 'write'
  | 'transfer'
  | 'restore_prepare'
  | 'restore_apply'
  | 'unknown';

export type PersonalBackupFailureCode =
  | 'consumer_suspended'
  | 'library_published_no_port'
  | 'library_page_required'
  | 'sqlite_handle_expired'
  | 'synthetic_only'
  | 'score_unavailable'
  | 'score_attachment_too_large'
  | 'export_self_invalid'
  | 'create_artifact_missing'
  | 'create_artifact_integrity'
  | 'concurrent_mutation'
  | 'transfer_failed'
  | 'transfer_unavailable'
  | 'restore_pending'
  | 'storage_busy'
  | 'backup_invalid'
  | 'owner_changed'
  | 'stale_library'
  | 'projection_mismatch'
  | 'count_mismatch'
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
  library_page_required: 'collect',
  sqlite_handle_expired: 'admission',
  synthetic_only: 'admission',
  score_unavailable: 'collect',
  score_attachment_too_large: 'encode',
  export_self_invalid: 'encode',
  create_artifact_missing: 'write',
  create_artifact_integrity: 'write',
  concurrent_mutation: 'collect',
  transfer_failed: 'transfer',
  transfer_unavailable: 'transfer',
  restore_pending: 'restore_prepare',
  storage_busy: 'admission',
  backup_invalid: 'restore_prepare',
  owner_changed: 'restore_prepare',
  stale_library: 'restore_prepare',
  projection_mismatch: 'restore_apply',
  count_mismatch: 'restore_apply',
};

function matchCode(message: string): PersonalBackupFailureCode {
  if (/consumer_suspended/.test(message)) return 'consumer_suspended';
  if (/library_published_backup_requires_workspace_port/.test(message))
    return 'library_published_no_port';
  if (/library_page_required/.test(message)) return 'library_page_required';
  if (/sqlite_handle_expired|NullPointerException.*NativeDatabase/i.test(message))
    return 'sqlite_handle_expired';
  if (/synthetic_only/.test(message)) return 'synthetic_only';
  if (/score_unavailable/.test(message)) return 'score_unavailable';
  if (/score_attachment_too_large/.test(message)) return 'score_attachment_too_large';
  if (/export_self_invalid/.test(message)) return 'export_self_invalid';
  if (/create_artifact_missing/.test(message)) return 'create_artifact_missing';
  if (/create_artifact_integrity/.test(message)) return 'create_artifact_integrity';
  if (/concurrent_mutation|docs_changed_during_collect|account_changed/.test(message))
    return 'concurrent_mutation';
  if (/transfer_unavailable/.test(message)) return 'transfer_unavailable';
  if (/transfer_failed/.test(message)) return 'transfer_failed';
  if (/restore_pending|no_restore_pending/.test(message)) return 'restore_pending';
  if (/storage_busy/.test(message)) return 'storage_busy';
  if (/backup_invalid|backup_library_missing/.test(message)) return 'backup_invalid';
  if (/owner_changed/.test(message)) return 'owner_changed';
  if (/stale_library/.test(message)) return 'stale_library';
  if (/projection_mismatch/.test(message)) return 'projection_mismatch';
  if (/count_mismatch/.test(message)) return 'count_mismatch';
  return 'unknown';
}

/** Flatten message + Error.cause chain (CloudOperationError wrappers included). */
export function collectErrorMessages(error: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current != null && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      if (current.message) out.push(current.message);
      current = 'cause' in current ? current.cause : undefined;
      continue;
    }
    if (typeof current === 'string') {
      out.push(current);
      break;
    }
    out.push(String(current));
    break;
  }
  return out;
}

export function classifyPersonalBackupFailure(
  error: unknown,
  phaseHint?: PersonalBackupFailurePhase,
): PersonalBackupFailure {
  const messages = collectErrorMessages(error);
  const detail = messages.length > 0 ? messages.join(' ← ') : String(error);
  for (const message of messages) {
    const code = matchCode(message);
    if (code !== 'unknown') {
      return {
        code,
        phase: phaseHint ?? CODE_PHASE[code] ?? 'unknown',
        detail,
      };
    }
  }
  return {
    code: 'unknown',
    phase: phaseHint ?? 'unknown',
    detail,
  };
}

/** True when admission suspended the legacy document path (incl. wrapped causes). */
export function isPersonalBackupAdmissionSuspended(error: unknown): boolean {
  return classifyPersonalBackupFailure(error).code === 'consumer_suspended';
}

/** One-line diagnostic for the Sauvegardes error strip (human + machine). */
export function formatPersonalBackupFailure(
  failure: PersonalBackupFailure,
  userMessage: string,
): string {
  return `${userMessage}\n[${failure.phase}/${failure.code}] ${failure.detail}`;
}
