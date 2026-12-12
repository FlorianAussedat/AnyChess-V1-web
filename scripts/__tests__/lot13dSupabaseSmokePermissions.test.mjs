import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSqlPermissionRefused,
  scoreEventFilterPath,
} from '../lot13d-supabase-smoke-permissions.mjs';

test('scoreEventFilterPath always includes an explicit PostgREST row filter', () => {
  const path = scoreEventFilterPath({
    ownerId: '11111111-1111-1111-1111-111111111111',
    generation: 0,
    position: 7,
  });
  assert.match(path, /^\/rest\/v1\/opening_score_events\?/);
  assert.match(path, /owner_id=eq\.11111111-1111-1111-1111-111111111111/);
  assert.match(path, /generation=eq\.0/);
  assert.match(path, /position=eq\.7/);
  assert.doesNotMatch(path, /\/opening_score_events$/);
});

test('assertSqlPermissionRefused accepts 401/403 with 42501 and rejects pg_safeupdate', () => {
  assert.doesNotThrow(() => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 403, '42501'));
  assert.doesNotThrow(() => assertSqlPermissionRefused('PATCH', '/rest/v1/opening_score_events?x=1', 401, '42501'));
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events', 400, '21000'),
    /pg_safeupdate/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 204, ''),
    /must not mutate/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 400, '22P02'),
    /expected SQL permission refusal/,
  );
});
