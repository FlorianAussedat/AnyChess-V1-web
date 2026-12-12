/**
 * A verified guest workspace can own local studies.
 * The guard is installed by the app shell. Unit tests that build a
 * RepertoireService directly do not install it.
 */
export class PersonalPgnAccessError extends Error {
  readonly code = 'auth_required' as const;

  constructor(message: string) {
    super(message);
    this.name = 'PersonalPgnAccessError';
  }
}

/**
 * Signed out alone is not proof of guest ownership.
 */
export function personalPgnWritesBlocked(state: {
  verifiedGuest?: boolean;
  switchingWorkspace?: boolean;
  sessionReady: boolean;
  user: { id: string } | null;
  status: string;
}): boolean {
  return (
    !!state.switchingWorkspace ||
    !state.sessionReady ||
    (!state.user && !state.verifiedGuest && state.status !== 'unconfigured')
  );
}

let guard: (() => void) | null = null;

export function installPersonalPgnGuard(next: (() => void) | null): void {
  guard = next;
}

export function assertPersonalPgnWrite(): void {
  guard?.();
}
