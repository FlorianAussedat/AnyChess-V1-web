/**
 * Durable journal for community downloads — recovers from interruption
 * without leaving orphan folder trees or counting incomplete imports.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';

export const COMMUNITY_DOWNLOAD_JOURNAL_KEY =
  'anychess.community.downloadJournal.v1';

export type DownloadJournalPhase =
  | 'importing'
  | 'provenance'
  | 'counting'
  | 'done';

export type CommunityDownloadJournal = {
  version: 1;
  id: string;
  userId: string;
  publicationId: string;
  publicationVersion: number;
  startedAtIso: string;
  phase: DownloadJournalPhase;
  localRootFolderId: string | null;
  createdFolderIds: string[];
  createdFileIds: string[];
};

type Doc = { version: 1; active: CommunityDownloadJournal | null };

async function readDoc(storage: KeyValueStorage): Promise<Doc> {
  const raw = await storage.getItem(COMMUNITY_DOWNLOAD_JOURNAL_KEY);
  if (!raw) return { version: 1, active: null };
  try {
    const parsed = JSON.parse(raw) as Doc;
    if (parsed?.version !== 1) return { version: 1, active: null };
    return { version: 1, active: parsed.active ?? null };
  } catch {
    return { version: 1, active: null };
  }
}

async function writeDoc(storage: KeyValueStorage, doc: Doc): Promise<void> {
  await storage.setItem(COMMUNITY_DOWNLOAD_JOURNAL_KEY, JSON.stringify(doc));
}

export async function readDownloadJournal(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadJournal | null> {
  return (await readDoc(storage)).active;
}

export async function beginDownloadJournal(
  input: {
    userId: string;
    publicationId: string;
    publicationVersion: number;
  },
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadJournal> {
  const entry: CommunityDownloadJournal = {
    version: 1,
    id: `j_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    userId: input.userId,
    publicationId: input.publicationId,
    publicationVersion: input.publicationVersion,
    startedAtIso: new Date().toISOString(),
    phase: 'importing',
    localRootFolderId: null,
    createdFolderIds: [],
    createdFileIds: [],
  };
  await writeDoc(storage, { version: 1, active: entry });
  return entry;
}

export async function recordJournalCreatedIds(
  patch: {
    localRootFolderId?: string | null;
    folderIds?: string[];
    fileIds?: string[];
  },
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const doc = await readDoc(storage);
  if (!doc.active) return;
  if (patch.localRootFolderId !== undefined) {
    doc.active.localRootFolderId = patch.localRootFolderId;
  }
  if (patch.folderIds?.length) {
    doc.active.createdFolderIds = [
      ...new Set([...doc.active.createdFolderIds, ...patch.folderIds]),
    ];
  }
  if (patch.fileIds?.length) {
    doc.active.createdFileIds = [
      ...new Set([...doc.active.createdFileIds, ...patch.fileIds]),
    ];
  }
  await writeDoc(storage, doc);
}

export async function markDownloadJournalPhase(
  phase: DownloadJournalPhase,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const doc = await readDoc(storage);
  if (!doc.active) return;
  doc.active.phase = phase;
  await writeDoc(storage, doc);
}

export async function clearDownloadJournal(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  await writeDoc(storage, { version: 1, active: null });
}

/** Drop journal without deleting folders (caller rolls back orphans). */
export async function abandonDownloadJournal(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadJournal | null> {
  const doc = await readDoc(storage);
  const active = doc.active;
  await writeDoc(storage, { version: 1, active: null });
  return active;
}
