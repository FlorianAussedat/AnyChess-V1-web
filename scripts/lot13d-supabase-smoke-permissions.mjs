// Shared helpers for hosted/local smoke: filtered mutations under pg_safeupdate.
import assert from 'node:assert/strict';

/** Hosted Supabase enables pg_safeupdate: DELETE/UPDATE without a WHERE clause fail with 400/21000. */
export function scoreEventFilterPath({ ownerId, generation, position }) {
  assert.ok(ownerId && generation != null && position != null, 'score event filter requires owner, generation, position');
  const params = new URLSearchParams({
    owner_id: `eq.${ownerId}`,
    generation: `eq.${generation}`,
    position: `eq.${position}`,
  });
  return `/rest/v1/opening_score_events?${params}`;
}

/**
 * Permission refusal only — never treat pg_safeupdate (21000) or silent 2xx as success.
 * PostgREST may surface insufficient_privilege (42501) as HTTP 401 or 403.
 * SQLSTATE 42501 is mandatory; a bare 401/403 without code is not accepted.
 */
export function assertSqlPermissionRefused(method, path, status, code) {
  const endpoint = path.split('?')[0];
  assert.notEqual(
    code,
    '21000',
    `${method} ${endpoint} hit pg_safeupdate (unfiltered mutation); use an explicit row filter`,
  );
  assert.ok(
    ![200, 201, 204].includes(status),
    `${method} ${endpoint} must not mutate (HTTP ${status})`,
  );
  assert.ok(
    [401, 403].includes(status),
    `${method} ${endpoint} returned ${status} ${code}; expected SQL permission refusal`,
  );
  assert.equal(
    code,
    '42501',
    `${method} ${endpoint} returned code ${code === '' || code == null ? '<empty>' : code}; expected 42501`,
  );
}

/** Full journal payload equality — not just event kinds. */
export function assertScoreJournalUnchanged(actual, expected) {
  assert.ok(actual && expected, 'score journal snapshots required');
  assert.deepEqual(actual.events, expected.events);
  assert.equal(actual.cursor, expected.cursor);
  assert.equal(actual.more, expected.more);
}
