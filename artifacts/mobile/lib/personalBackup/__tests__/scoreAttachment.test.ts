import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScoreAttachment, validateScoreAttachment } from '../scoreAttachment.ts';
import type { ScoreEvent } from '../../openingScore/score.ts';

test('score attachment binds the owner, version, and canonical event content', async () => {
  const event: ScoreEvent = { attemptId: 'a', episodeId: 'e', sequence: 0, rulesVersion: 1,
    at: 1000, line: null, mode: 'play', kind: 'wrong' };
  const attachment = await buildScoreAttachment('owner-a', [event]);
  assert.equal(await validateScoreAttachment(attachment, 'owner-a'), true);
  await assert.rejects(buildScoreAttachment('owner-a', [{ ...event, token: 'fixture' } as ScoreEvent]), /invalid_score_attachment/);
  assert.equal(await validateScoreAttachment(attachment, 'owner-b'), false);
  assert.equal(await validateScoreAttachment({ ...attachment, version: 2 }, 'owner-a'), false);
  assert.equal(await validateScoreAttachment({ ...attachment, events: [{ ...event, kind: 'hint' }] }, 'owner-a'), false);
  assert.equal(await validateScoreAttachment(await buildScoreAttachment('owner-a', []), 'owner-a'), true);
});

test('legacy envelope omits score and v2 carries a distinct verified empty journal', async () => {
  const { buildEnvelope, validateBackupEnvelope } = await import('../format.ts');
  const { StorageKeys } = await import('../../storage/StorageKeys.ts');
  const input = {
    docs: { [StorageKeys.repertoires.key]: null },
    inventory: {
      folderCount: 0, fileCount: 0, lineCount: 0, sheetCount: 0, attemptCount: 0,
      gameCount: 0, preferencesIncluded: false, docKeyCount: 1,
    },
    accountScope: { ownerId: 'owner-a' },
  };
  const legacy = await buildEnvelope(input);
  assert.equal(legacy.formatVersion, 1);
  assert.equal(legacy.scoreJournal, undefined);
  assert.equal((await validateBackupEnvelope(legacy)).ok, true);
  const scoreJournal = await buildScoreAttachment('owner-a', []);
  const next = await buildEnvelope({ ...input, scoreJournal });
  assert.equal(next.formatVersion, 2);
  assert.deepEqual(next.scoreJournal?.events, []);
  assert.equal((await validateBackupEnvelope(next)).ok, true);
  assert.equal((await validateBackupEnvelope({ ...next, scoreJournal: undefined })).ok, false);
  assert.equal((await validateBackupEnvelope({ ...legacy, scoreJournal })).ok, false);
});
