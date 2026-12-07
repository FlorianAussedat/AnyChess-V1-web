import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { CommunityDownloadProvenance } from './types.ts';

export const COMMUNITY_DOWNLOADS_KEY = 'anychess.community.downloads.v1';

type ProvenanceDoc = {
  version: 1;
  byPublicationId: Record<string, CommunityDownloadProvenance>;
};

async function readDoc(
  storage: KeyValueStorage,
): Promise<ProvenanceDoc> {
  const raw = await storage.getItem(COMMUNITY_DOWNLOADS_KEY);
  if (!raw) return { version: 1, byPublicationId: {} };
  try {
    const parsed = JSON.parse(raw) as ProvenanceDoc;
    if (parsed?.version !== 1 || typeof parsed.byPublicationId !== 'object') {
      return { version: 1, byPublicationId: {} };
    }
    return parsed;
  } catch {
    return { version: 1, byPublicationId: {} };
  }
}

export async function listDownloadProvenance(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadProvenance[]> {
  const doc = await readDoc(storage);
  return Object.values(doc.byPublicationId).sort((a, b) =>
    a.downloadedAtIso < b.downloadedAtIso ? 1 : -1,
  );
}

export async function getDownloadProvenance(
  publicationId: string,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadProvenance | null> {
  const doc = await readDoc(storage);
  return doc.byPublicationId[publicationId] ?? null;
}

export async function upsertDownloadProvenance(
  entry: CommunityDownloadProvenance,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const doc = await readDoc(storage);
  doc.byPublicationId[entry.publicationId] = entry;
  await storage.setItem(COMMUNITY_DOWNLOADS_KEY, JSON.stringify(doc));
}

export function hasUpdateAvailable(
  provenance: CommunityDownloadProvenance | null,
  remoteVersion: number | null | undefined,
): boolean {
  if (!provenance || remoteVersion == null) return false;
  return remoteVersion > provenance.downloadedVersion;
}
