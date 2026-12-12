import { cloudStep } from '../cloud/diagnostics.ts';
import { MAX_SCORE_ATTACHMENT_BYTES, MAX_SCORE_ATTACHMENT_EVENTS } from '../personalBackup/scoreAttachment.ts';
import { utf8ByteLength } from '../personalBackup/integrity.ts';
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
  const { checkpoint, upload } = await cloudStep('score.prepare_transfer', 'local', async () => {
    await flushScore(owner);
    const checkpoint = await loadScoreCheckpoint(owner, generation);
    const upload = await readScoreUploadPage(owner, checkpoint.uploadedRowid, generation);
    return { checkpoint, upload };
  });
  await assertCurrent();
  if (upload.events.length) {
    await remote.push(generation, upload.events);
    await assertCurrent();
    await cloudStep('score.acknowledge_upload', 'local', () =>
      acknowledgeScoreUpload(owner, generation, upload.through));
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
  const merged = await cloudStep('score.persist_download', 'local', () => mergeScoreEvents(owner, page.events, {
    generation,
    cursor: page.cursor,
    expectedCursor: checkpoint.receivedCursor,
  }));
  return { ...merged, more: page.more || upload.more };
}


export function* scoreTransferPages(events: readonly ScoreEvent[]) {
  let page: ScoreEvent[] = [];
  let bytes = 2;
  for (const event of events) {
    const size = utf8ByteLength(JSON.stringify(event)) + 1;
    if (size + 2 > 1024 * 1024) throw new Error('score_event_too_large');
    if (page.length === 250 || bytes + size > 1024 * 1024) {
      yield page;
      page = [];
      bytes = 2;
    }
    page.push(event);
    bytes += size;
  }
  if (page.length) yield page;
}

/** Collect a replacement image without changing live SQLite state. */
export async function downloadScoreSnapshot(remote: ScoreRemote, generation: number, assertCurrent: () => void | Promise<void>) {
  const events: ScoreEvent[] = [];
  let cursor = '0';
  let bytes = 0;
  for (let pass = 0; pass < 10_000; pass++) {
    await assertCurrent();
    const page = await remote.pull(generation, cursor);
    await assertCurrent();
    if (!page || !Array.isArray(page.events) || page.events.length > 250 || !validCursor(page.cursor) ||
      (page.events.length ? !advances(cursor, page.cursor) : page.more || page.cursor !== cursor)) {
      throw new Error('invalid_score_cursor');
    }
    bytes += utf8ByteLength(JSON.stringify(page.events));
    if (events.length + page.events.length > MAX_SCORE_ATTACHMENT_EVENTS || bytes > MAX_SCORE_ATTACHMENT_BYTES) {
      throw new Error('score_attachment_too_large');
    }
    events.push(...page.events);
    cursor = page.cursor;
    if (!page.more) return events;
  }
  throw new Error('score_snapshot_page_limit');
}
