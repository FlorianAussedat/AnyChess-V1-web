/**
 * Distinguishes a business conflict from temporary sync conditions.
 * Network, quota and missing dependencies are never presented as a final choice.
 */
export type SituationKind =
  | 'business_conflict'
  | 'incomplete_publication'
  | 'missing_dependency'
  | 'network_error'
  | 'permanent_validation'
  | 'quota'
  | 'remote_discontinuity'
  | 'already_acked'
  | 'recovering'
  | 'local_pending';

export type SituationInput = {
  hasOpenConflict: boolean;
  pendingConflict: boolean;
  dependency: boolean;
  lastError?: string | null;
  opStatus?: string | null;
  reconcileMode?: string | null;
};

export function classifySituation(input: SituationInput): SituationKind {
  const error = input.lastError ?? '';
  if (input.dependency) return 'missing_dependency';
  if (error === 'quota_exceeded') return 'quota';
  if (error === 'invalid_payload' || error.startsWith('isolated:')) return 'permanent_validation';
  if (error === 'unavailable' || error === 'timeout' || error === 'network') return 'network_error';
  if (input.reconcileMode === 'discontinuity' || error === 'remote_discontinuity' || error === 'absent_remotely') {
    return input.hasOpenConflict ? 'business_conflict' : 'remote_discontinuity';
  }
  if (input.opStatus === 'acked') return 'already_acked';
  if (input.opStatus === 'in_flight' || input.opStatus === 'retry') return 'recovering';
  if (input.pendingConflict) return 'incomplete_publication';
  if (input.hasOpenConflict) return 'business_conflict';
  if (input.opStatus === 'pending') return 'local_pending';
  return 'local_pending';
}

export function isUserConflict(kind: SituationKind): boolean {
  return kind === 'business_conflict';
}
