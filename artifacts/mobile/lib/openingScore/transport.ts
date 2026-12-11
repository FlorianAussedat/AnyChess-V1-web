import {
  acknowledgeScoreUpload,
  flushScore,
  loadScoreCheckpoint,
  mergeScoreEvents,
  readScoreUploadPage,
} from './store';
import type { ScoreEvent } from './score';

export interface ScoreRemote {
  /** Resolves only after the entire page is durably accepted for this generation. */
  push(generation: number, events: readonly ScoreEvent[]): Promise<void>;
  pull(generation: number, after: string): Promise<{
    cursor: string;
    events: readonly ScoreEvent[];
    more: boolean;
  }>;
}

function validCursor(cursor: unknown): cursor is string {
  return typeof cursor === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(cursor);
}

function advances(after: string, cursor: string) {
  return cursor.length > after.length || (cursor.length === after.length && cursor > after);
}

/**
 * One bounded pass to be invoked under the workspace coordinator.
 * The caller owns the authenticated session, Wi-Fi policy, and current generation.
 */
export async function transferScoreJournal(input: {
  owner: string;
  generation: number;
  remote: ScoreRemote;
  assertCurrent: () => void | Promise<void>;
}) {
  const { owner, generation, remote, assertCurrent } = input;
  if (!owner || owner === 'guest' || !Number.isSafeInteger(generation) || generation < 0) {
    throw new Error('invalid_score_scope');
  }
  await assertCurrent();
  await flushScore(owner);
  const checkpoint = await loadScoreCheckpoint(owner, generation);
  const upload = await readScoreUploadPage(owner, checkpoint.uploadedRowid);
  await assertCurrent();
  if (upload.events.length) {
    await remote.push(generation, upload.events);
    await assertCurrent();
    await acknowledgeScoreUpload(owner, generation, upload.through);
  }
  await assertCurrent();
  const page = await remote.pull(generation, checkpoint.receivedCursor);
  await assertCurrent();
  if (!page || !Array.isArray(page.events) || typeof page.more !== 'boolean' || !validCursor(page.cursor) ||
    (page.events.length > 0
      ? !advances(checkpoint.receivedCursor, page.cursor)
      : page.more || page.cursor !== checkpoint.receivedCursor)) {
    throw new Error('invalid_score_cursor');
  }
  const merged = await mergeScoreEvents(owner, page.events, {
    generation,
    cursor: page.cursor,
    expectedCursor: checkpoint.receivedCursor,
  });
  return { ...merged, more: page.more || upload.more };
}
