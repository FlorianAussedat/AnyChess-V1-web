/**
 * Persist pending download-count confirmations so a network drop after a
 * successful local import can be retried later (idempotent RPC).
 *
 * Inherent client-confirmation limit: the server trusts that the client
 * imported successfully when it calls record_community_download. Consultations
 * and failed imports must never enqueue a pending count.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { CommunityRemote } from './types.ts';

export const COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY =
  'anychess.community.pendingDownloadCounts.v1';

export type PendingDownloadCount = {
  publicationId: string;
  publicationVersion: number;
  userId: string;
  enqueuedAtIso: string;
  attempts: number;
};

type Doc = { version: 1; pending: PendingDownloadCount[] };

async function readDoc(storage: KeyValueStorage): Promise<Doc> {
  const raw = await storage.getItem(COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY);
  if (!raw) return { version: 1, pending: [] };
  try {
    const parsed = JSON.parse(raw) as Doc;
    if (parsed?.version !== 1 || !Array.isArray(parsed.pending)) {
      return { version: 1, pending: [] };
    }
    return parsed;
  } catch {
    return { version: 1, pending: [] };
  }
}

async function writeDoc(storage: KeyValueStorage, doc: Doc): Promise<void> {
  await storage.setItem(COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY, JSON.stringify(doc));
}

export async function enqueuePendingDownloadCount(
  entry: Omit<PendingDownloadCount, 'enqueuedAtIso' | 'attempts'>,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const doc = await readDoc(storage);
  const exists = doc.pending.some(
    (p) =>
      p.publicationId === entry.publicationId &&
      p.publicationVersion === entry.publicationVersion &&
      p.userId === entry.userId,
  );
  if (exists) return;
  doc.pending.push({
    ...entry,
    enqueuedAtIso: new Date().toISOString(),
    attempts: 0,
  });
  await writeDoc(storage, doc);
}

export async function flushPendingDownloadCounts(input: {
  remote: CommunityRemote;
  userId: string;
  storage?: KeyValueStorage;
}): Promise<{ flushed: number; remaining: number }> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const doc = await readDoc(storage);
  const remaining: PendingDownloadCount[] = [];
  let flushed = 0;
  for (const pending of doc.pending) {
    if (pending.userId !== input.userId) {
      remaining.push(pending);
      continue;
    }
    try {
      await input.remote.recordDownload(
        pending.userId,
        pending.publicationId,
        pending.publicationVersion,
      );
      flushed += 1;
    } catch {
      remaining.push({ ...pending, attempts: pending.attempts + 1 });
    }
  }
  await writeDoc(storage, { version: 1, pending: remaining });
  return { flushed, remaining: remaining.length };
}
