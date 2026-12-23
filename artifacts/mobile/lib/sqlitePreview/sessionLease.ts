/**
 * Owner and session epoch captured when a SQLite operation is created.
 * A later owner or epoch cannot execute that operation.
 */
export type SessionLease = {
  owner: string;
  epoch: number;
  spaceId: string | null;
};

let lease: SessionLease = { owner: 'guest', epoch: 0, spaceId: null };

export function captureSessionLease(): SessionLease {
  return { ...lease };
}

export function publishSessionLease(next: SessionLease): void {
  lease = { ...next };
}

export function sessionLeaseMatches(expected: SessionLease): boolean {
  return lease.owner === expected.owner && lease.epoch === expected.epoch;
}

export function assertSessionLease(expected: SessionLease): void {
  if (!sessionLeaseMatches(expected)) throw new Error('sqlitepreview_stale_session');
}

export function resetSessionLeaseForTests(): void {
  lease = { owner: 'guest', epoch: 0, spaceId: null };
}
