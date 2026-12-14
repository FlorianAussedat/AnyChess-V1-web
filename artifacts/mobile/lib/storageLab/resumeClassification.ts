/**
 * Strict classification of forced-close resume outcomes.
 * Never treat "games === N" or null pre-interrupt cursor as proof of a
 * non-zero physical resume.
 */
/** Minimal proof shape — avoids circular import with forcedClose.ts */
export type ResumeProofLike = {
  cursor: number;
  postCommitVerified: boolean;
};

export type ResumeKind =
  | 'recovery_blocked_before_first_commit'
  | 'physical_resume_after_validated_batch'
  | 'physical_resume_after_multiple_interrupts'
  | 'published_without_sufficient_physical_proof';

export type ResumeClassification = {
  kind: ResumeKind;
  /**
   * True only when a durable post-commit proof has cursor > 0 and the resume
   * started at/after that cursor (did not restart below the last validated batch).
   */
  resumedNotFromZero: boolean;
  /** Durable interrupt proof + verified resume path — never from games count alone. */
  physicalInterruptValidated: boolean;
  detail: string;
};

function durableProofs(proofs: ResumeProofLike[]): ResumeProofLike[] {
  return proofs.filter((p) => p.postCommitVerified && p.cursor > 0);
}

export function classifyForcedCloseResume(input: {
  resumeStartCursor: number | null;
  preInterruptCursor: number | null;
  interruptCount: number;
  preInterruptProofs: ResumeProofLike[];
  published: boolean;
  games: number | null;
  expectedGames: number;
}): ResumeClassification {
  const proofs = durableProofs(input.preInterruptProofs);
  const last = proofs.length ? proofs[proofs.length - 1]! : null;
  const pre =
    last?.cursor ??
    (input.preInterruptCursor != null && input.preInterruptCursor > 0
      ? input.preInterruptCursor
      : null);

  // Recovery of a vc7/vc8 stuck arm before any validated batch / proof.
  if (
    proofs.length === 0 &&
    (input.preInterruptCursor == null || input.preInterruptCursor === 0) &&
    (input.resumeStartCursor == null || input.resumeStartCursor === 0) &&
    input.interruptCount === 0
  ) {
    return {
      kind: 'recovery_blocked_before_first_commit',
      resumedNotFromZero: false,
      physicalInterruptValidated: false,
      detail:
        'Recovery of an armed operation blocked before the first validated commit — not a physical mid-batch resume proof.',
    };
  }

  if (proofs.length >= 2 && pre != null && input.resumeStartCursor != null) {
    const ok = input.resumeStartCursor >= pre;
    return {
      kind: 'physical_resume_after_multiple_interrupts',
      resumedNotFromZero: ok,
      physicalInterruptValidated: ok && input.published,
      detail: ok
        ? `Multiple durable proofs (${proofs.length}); resumeStartCursor=${input.resumeStartCursor} >= lastProof.cursor=${pre}`
        : `Multiple proofs but resumeStartCursor=${input.resumeStartCursor} < lastProof.cursor=${pre} (restarted below validated batch)`,
    };
  }

  if (proofs.length >= 1 && pre != null) {
    const ok =
      input.resumeStartCursor != null && input.resumeStartCursor >= pre;
    return {
      kind: 'physical_resume_after_validated_batch',
      resumedNotFromZero: ok,
      physicalInterruptValidated: ok && input.published,
      detail: ok
        ? `Durable proof cursor=${pre}; resumeStartCursor=${input.resumeStartCursor}`
        : `Durable proof cursor=${pre} but resumeStartCursor=${input.resumeStartCursor} (missing or below proof)`,
    };
  }

  // Published library without exploitable durable interrupt proof.
  if (input.published && input.games === input.expectedGames) {
    return {
      kind: 'published_without_sufficient_physical_proof',
      resumedNotFromZero: false,
      physicalInterruptValidated: false,
      detail:
        'Migration published, but no durable post-commit interrupt proof — physical interrupt NOT validated.',
    };
  }

  return {
    kind: 'published_without_sufficient_physical_proof',
    resumedNotFromZero: false,
    physicalInterruptValidated: false,
    detail: 'Insufficient durable proof to validate a physical interrupt resume.',
  };
}
