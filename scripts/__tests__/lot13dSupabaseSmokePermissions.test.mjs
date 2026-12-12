import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertScoreJournalUnchanged,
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

test('assertSqlPermissionRefused requires 42501 and rejects bare 401/403', () => {
  assert.doesNotThrow(() => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 403, '42501'));
  assert.doesNotThrow(() => assertSqlPermissionRefused('PATCH', '/rest/v1/opening_score_events?x=1', 401, '42501'));
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 403, ''),
    /expected 42501/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 401, undefined),
    /expected 42501/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events', 400, '21000'),
    /pg_safeupdate/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 204, '42501'),
    /must not mutate/,
  );
  assert.throws(
    () => assertSqlPermissionRefused('DELETE', '/rest/v1/opening_score_events?x=1', 400, '22P02'),
    /expected SQL permission refusal/,
  );
});

test('assertScoreJournalUnchanged compares full events, cursor, and more', () => {
  const baseline = {
    cursor: '2',
    more: false,
    events: [
      { attemptId: 'a1', kind: 'wrong', mode: 'play', at: 1000 },
      { attemptId: 'a2', kind: 'hint', mode: 'recite', at: 1000 },
    ],
  };
  assert.doesNotThrow(() => assertScoreJournalUnchanged(structuredClone(baseline), baseline));
  assert.throws(
    () => assertScoreJournalUnchanged({
      ...baseline,
      events: [
        { attemptId: 'a1', kind: 'wrong', mode: 'play', at: 1000 },
        { attemptId: 'a2', kind: 'hint', mode: 'recite', at: 9999 },
      ],
    }, baseline),
    (error) => error?.code === 'ERR_ASSERTION' && /deep-equal|events/i.test(String(error.message)),
  );
  assert.throws(
    () => assertScoreJournalUnchanged({ ...baseline, cursor: '3' }, baseline),
    (error) => error?.code === 'ERR_ASSERTION' && String(error.message).includes("'3' !== '2'"),
  );
  assert.throws(
    () => assertScoreJournalUnchanged({
      ...baseline,
      events: [{ attemptId: 'a1', kind: 'wrong', mode: 'play', at: 1000 }],
    }, baseline),
    (error) => error?.code === 'ERR_ASSERTION',
  );
  // kinds-only equality is insufficient: same kinds, different payload must fail
  assert.throws(
    () => assertScoreJournalUnchanged({
      ...baseline,
      events: [
        { attemptId: 'a1', kind: 'wrong', mode: 'play', at: 1000 },
        { attemptId: 'a2', kind: 'hint', mode: 'recite', at: 1000, extra: 'tamper' },
      ],
    }, baseline),
    (error) => error?.code === 'ERR_ASSERTION',
  );
});
