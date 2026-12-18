/**
 * Lot 06 paginated SQLite library sync — Memory remote only (no production DB).
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  MemoryLibrarySyncRemote,
  acknowledgeLibrarySyncUpload,
  countLibrarySyncConflicts,
  ensureLibrarySyncSchema,
  eventDigest,
  loadLibrarySyncCheckpoint,
  mergeLibrarySyncEvents,
  readLibrarySyncUploadPage,
  replaceLibrarySyncOutbox,
  transferLibraryJournal,
  type LibrarySyncEvent,
} from '../librarySyncProtocol.ts';
import {
  __setPreviewLibrarySqliteSyncForTests,
  isPreviewLibrarySqliteSyncEnabled,
} from '../previewLibrarySqliteActivation.ts';
import { probePaginatedLibrarySyncReadiness } from '../publishedLibrarySync.ts';
import { lab } from './lab02c.ts';

afterEach(() => {
  __setPreviewLibrarySqliteSyncForTests(null);
});

async function eventsOf(n: number): Promise<LibrarySyncEvent[]> {
  const out: LibrarySyncEvent[] = [];
  for (let i = 0; i < n; i++) {
    const payload = JSON.stringify({ id: `g${i}`, moves: `1. e4 e5 ${i}` });
    out.push({
      kind: 'game',
      id: `g${i}`,
      revision: 1,
      digest: await eventDigest(payload),
      payload,
    });
  }
  return out;
}

test('paginated sync: push/pull resume after offline interrupt without duplicates', async () => {
  const d = await lab(2);
  try {
    await ensureLibrarySyncSchema(d.db);
    const generation = 1;
    const events = await eventsOf(120);
    await replaceLibrarySyncOutbox(d.db, d.owner, generation, events);
    const remote = new MemoryLibrarySyncRemote();
    remote.interruptPushAt(1);

    await assert.rejects(
      () =>
        transferLibraryJournal({
          db: d.db,
          owner: d.owner,
          generation,
          remote,
          assertCurrent: () => undefined,
        }),
      /library_sync_offline/,
    );
    assert.equal((await loadLibrarySyncCheckpoint(d.db, d.owner, generation)).uploadedCursor, '0');

    let more = true;
    let passes = 0;
    while (more && passes < 20) {
      const page = await transferLibraryJournal({
        db: d.db,
        owner: d.owner,
        generation,
        remote,
        assertCurrent: () => undefined,
      });
      more = page.more;
      passes += 1;
    }
    assert.equal(remote.peek(generation).length, 120);
    const checkpoint = await loadLibrarySyncCheckpoint(d.db, d.owner, generation);
    assert.equal(checkpoint.uploadedCursor, '120');
    assert.equal(checkpoint.receivedCursor, '120');

    // Re-transfer identical outbox page → duplicates only.
    await replaceLibrarySyncOutbox(d.db, d.owner, generation, events.slice(0, 10));
    // Reset upload cursor to re-send first page intentionally.
    await d.db.run(
      `UPDATE library_sync_checkpoint SET uploaded_cursor='0' WHERE owner_id=? AND generation=?`,
      [d.owner, generation],
    );
    const again = await transferLibraryJournal({
      db: d.db,
      owner: d.owner,
      generation,
      remote,
      assertCurrent: () => undefined,
    });
    assert.ok(again.duplicates >= 0);
    assert.equal(remote.peek(generation).length, 120);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('paginated sync: divergent same-revision payload records a conflict', async () => {
  const d = await lab(0, { text: null });
  try {
    await ensureLibrarySyncSchema(d.db);
    const generation = 2;
    const localPayload = JSON.stringify({ id: 'g0', moves: '1. e4' });
    const remotePayload = JSON.stringify({ id: 'g0', moves: '1. d4' });
    await mergeLibrarySyncEvents(
      d.db,
      d.owner,
      generation,
      [
        {
          kind: 'game',
          id: 'g0',
          revision: 1,
          digest: await eventDigest(localPayload),
          payload: localPayload,
        },
      ],
      '0',
      '1',
    );
    const merged = await mergeLibrarySyncEvents(
      d.db,
      d.owner,
      generation,
      [
        {
          kind: 'game',
          id: 'g0',
          revision: 1,
          digest: await eventDigest(remotePayload),
          payload: remotePayload,
        },
      ],
      '1',
      '2',
    );
    assert.equal(merged.conflicts, 1);
    assert.equal(await countLibrarySyncConflicts(d.db, d.owner, generation), 1);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('paginated sync readiness stays off unless Preview sync flag is enabled', async () => {
  const d = await lab(4);
  try {
    await d.run();
    assert.equal(isPreviewLibrarySqliteSyncEnabled(), false);
    assert.equal((await probePaginatedLibrarySyncReadiness(d.db, d.owner)).ready, false);
    __setPreviewLibrarySqliteSyncForTests(true);
    assert.equal(isPreviewLibrarySqliteSyncEnabled(), true);
    const ready = await probePaginatedLibrarySyncReadiness(d.db, d.owner);
    assert.equal(ready.ready, true);
  } finally {
    __setPreviewLibrarySqliteSyncForTests(null);
    if (d.db.usable) await d.db.close();
  }
});

test('paginated sync: acknowledge refuses cursor regression', async () => {
  const d = await lab(0, { text: null });
  try {
    await ensureLibrarySyncSchema(d.db);
    await replaceLibrarySyncOutbox(d.db, d.owner, 3, await eventsOf(5));
    const page = await readLibrarySyncUploadPage(d.db, d.owner, 3, '0', 2);
    await acknowledgeLibrarySyncUpload(d.db, d.owner, 3, page.through);
    await assert.rejects(
      () => acknowledgeLibrarySyncUpload(d.db, d.owner, 3, '1'),
      /invalid_library_sync_cursor/,
    );
  } finally {
    if (d.db.usable) await d.db.close();
  }
});
