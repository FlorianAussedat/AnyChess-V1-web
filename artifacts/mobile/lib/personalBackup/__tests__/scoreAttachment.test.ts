import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScoreAttachment, validateScoreAttachment } from '../scoreAttachment.ts';
import type { ScoreEvent } from '../../openingScore/score.ts';

test('score attachment binds the owner, version, and canonical event content', async () => {
  const event: ScoreEvent = { attemptId: 'a', episodeId: 'e', sequence: 0, rulesVersion: 1,
    at: 1000, line: null, mode: 'play', kind: 'wrong' };
  const attachment = await buildScoreAttachment('owner-a', [event]);
  assert.equal(await validateScoreAttachment(attachment, 'owner-a'), true);
  assert.equal(await validateScoreAttachment(attachment, 'owner-b'), false);
  assert.equal(await validateScoreAttachment({ ...attachment, version: 2 }, 'owner-a'), false);
  assert.equal(await validateScoreAttachment({ ...attachment, events: [{ ...event, kind: 'hint' }] }, 'owner-a'), false);
  assert.equal(await validateScoreAttachment(await buildScoreAttachment('owner-a', []), 'owner-a'), true);
});
