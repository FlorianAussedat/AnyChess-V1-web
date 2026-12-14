/**
 * Migration `point` stages vs SQLite handle safety.
 *
 * ExpoOpeningsSqlDatabase serializes outer-handle work on a promise queue.
 * `withTransaction` holds that queue slot for the whole callback. Calling
 * `session.db.getFirst/run/...` from a `point` fired *inside* the transaction
 * schedules behind the open TX → permanent deadlock (Pixel vc7 symptom).
 *
 * After `db.close()` and before reopen, the outer handle is expired —
 * querying it throws `sqlite_handle_expired`.
 */
import type { Point } from '../gameLibrary/sqlite/migrationCoordinator.ts';

export type PointDbAccess = 'safe_outer' | 'forbidden_in_tx' | 'forbidden_closed';

export const POINT_DB_ACCESS: Record<Point, PointDbAccess> = {
  before_prepare: 'safe_outer',
  prepared: 'safe_outer',
  inside_batch: 'forbidden_in_tx',
  before_commit: 'forbidden_in_tx',
  after_commit: 'safe_outer',
  closed: 'forbidden_closed',
  validating: 'safe_outer',
  before_publish: 'forbidden_in_tx',
  publishing: 'forbidden_in_tx',
  published: 'safe_outer',
};

export function pointAllowsOuterDbRead(stage: Point): boolean {
  return POINT_DB_ACCESS[stage] === 'safe_outer';
}

export function pointIsInsideTransaction(stage: Point): boolean {
  return POINT_DB_ACCESS[stage] === 'forbidden_in_tx';
}

export function pointIsPostClose(stage: Point): boolean {
  return POINT_DB_ACCESS[stage] === 'forbidden_closed';
}

/** Stages where a durable pre-interrupt proof may query SQLite (post-commit). */
export function pointAllowsDurableProof(stage: Point): boolean {
  return stage === 'after_commit' || stage === 'published';
}
