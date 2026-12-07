import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type {
  CommunityDownloadEntry,
  CommunityDownloadProvenance,
} from './types.ts';

export const COMMUNITY_DOWNLOADS_KEY = 'anychess.community.downloads.v1';

type ProvenanceDocV2 = {
  version: 2;
  byPublicationId: Record<string, CommunityDownloadProvenance>;
};

/** Legacy v1 shape (single entry per publicationId). */
type ProvenanceDocV1 = {
  version: 1;
  byPublicationId: Record<
    string,
    {
      publicationId: string;
      downloadedVersion: number;
      downloadedAtIso: string;
      localRootFolderId: string;
      title: string;
      publicAuthorName: string;
    }
  >;
};

function migrateV1(
  legacy: ProvenanceDocV1,
): ProvenanceDocV2 {
  const byPublicationId: Record<string, CommunityDownloadProvenance> = {};
  for (const [id, row] of Object.entries(legacy.byPublicationId ?? {})) {
    const entry: CommunityDownloadEntry = {
      id: `legacy_${id}`,
      downloadedVersion: row.downloadedVersion,
      downloadedAtIso: row.downloadedAtIso,
      localRootFolderId: row.localRootFolderId,
      importedContentIds: [],
      itemFingerprints: {},
      contentSha256: '',
    };
    byPublicationId[id] = {
      publicationId: row.publicationId,
      title: row.title,
      publicAuthorName: row.publicAuthorName,
      latestDownloadedVersion: row.downloadedVersion,
      knownItemFingerprints: {},
      entries: [entry],
    };
  }
  return { version: 2, byPublicationId };
}

async function readDoc(storage: KeyValueStorage): Promise<ProvenanceDocV2> {
  const raw = await storage.getItem(COMMUNITY_DOWNLOADS_KEY);
  if (!raw) return { version: 2, byPublicationId: {} };
  try {
    const parsed = JSON.parse(raw) as ProvenanceDocV1 | ProvenanceDocV2;
    if (parsed?.version === 2 && typeof parsed.byPublicationId === 'object') {
      return parsed as ProvenanceDocV2;
    }
    if (parsed?.version === 1) return migrateV1(parsed as ProvenanceDocV1);
    return { version: 2, byPublicationId: {} };
  } catch {
    return { version: 2, byPublicationId: {} };
  }
}

async function writeDoc(
  storage: KeyValueStorage,
  doc: ProvenanceDocV2,
): Promise<void> {
  await storage.setItem(COMMUNITY_DOWNLOADS_KEY, JSON.stringify(doc));
}

export async function listDownloadProvenance(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadProvenance[]> {
  const doc = await readDoc(storage);
  return Object.values(doc.byPublicationId).sort((a, b) => {
    const aAt = a.entries[a.entries.length - 1]?.downloadedAtIso ?? '';
    const bAt = b.entries[b.entries.length - 1]?.downloadedAtIso ?? '';
    return aAt < bAt ? 1 : -1;
  });
}

export async function getDownloadProvenance(
  publicationId: string,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadProvenance | null> {
  const doc = await readDoc(storage);
  return doc.byPublicationId[publicationId] ?? null;
}

/**
 * Append a download entry. Never replaces prior entries for the same publication —
 * personal copies and their provenance history stay intact.
 */
export async function appendDownloadProvenance(
  input: {
    publicationId: string;
    title: string;
    publicAuthorName: string;
    entry: CommunityDownloadEntry;
  },
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<CommunityDownloadProvenance> {
  const doc = await readDoc(storage);
  const existing = doc.byPublicationId[input.publicationId];
  const known = { ...(existing?.knownItemFingerprints ?? {}) };
  for (const [id, fp] of Object.entries(input.entry.itemFingerprints)) {
    known[id] = fp;
  }
  const next: CommunityDownloadProvenance = {
    publicationId: input.publicationId,
    title: input.title,
    publicAuthorName: input.publicAuthorName,
    latestDownloadedVersion: Math.max(
      existing?.latestDownloadedVersion ?? 0,
      input.entry.downloadedVersion,
    ),
    knownItemFingerprints: known,
    entries: [...(existing?.entries ?? []), input.entry],
  };
  doc.byPublicationId[input.publicationId] = next;
  await writeDoc(storage, doc);
  return next;
}

/** @deprecated Prefer appendDownloadProvenance — kept for call-site migration. */
export async function upsertDownloadProvenance(
  entry: {
    publicationId: string;
    downloadedVersion: number;
    downloadedAtIso: string;
    localRootFolderId: string;
    title: string;
    publicAuthorName: string;
    importedContentIds?: string[];
    itemFingerprints?: Record<string, string>;
    contentSha256?: string;
  },
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  await appendDownloadProvenance(
    {
      publicationId: entry.publicationId,
      title: entry.title,
      publicAuthorName: entry.publicAuthorName,
      entry: {
        id: `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        downloadedVersion: entry.downloadedVersion,
        downloadedAtIso: entry.downloadedAtIso,
        localRootFolderId: entry.localRootFolderId,
        importedContentIds: entry.importedContentIds ?? [],
        itemFingerprints: entry.itemFingerprints ?? {},
        contentSha256: entry.contentSha256 ?? '',
      },
    },
    storage,
  );
}

/**
 * Banner stays relevant after a partial download: true when the remote version
 * is newer than the latest downloaded version, OR when fingerprints still
 * differ for items present on the remote (caller can pass remoteFingerprints).
 */
export function hasUpdateAvailable(
  provenance: CommunityDownloadProvenance | null,
  remoteVersion: number | null | undefined,
  remoteFingerprints?: Record<string, string> | null,
): boolean {
  if (!provenance || remoteVersion == null) return false;
  if (remoteVersion > provenance.latestDownloadedVersion) return true;
  if (!remoteFingerprints) return false;
  for (const [id, fp] of Object.entries(remoteFingerprints)) {
    if (provenance.knownItemFingerprints[id] !== fp) return true;
  }
  for (const id of Object.keys(provenance.knownItemFingerprints)) {
    if (!(id in remoteFingerprints)) return true;
  }
  return false;
}
