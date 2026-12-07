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
  // Ignore entries whose local root was deleted — they no longer block the banner.
  const live = provenance.entries.filter((e) => !e.localRootDeleted);
  if (live.length === 0) return true;
  const latest = Math.max(...live.map((e) => e.downloadedVersion));
  if (remoteVersion > latest) return true;
  if (!remoteFingerprints) return false;
  const known: Record<string, string> = {};
  for (const entry of live) {
    Object.assign(known, entry.itemFingerprints);
  }
  for (const [id, fp] of Object.entries(remoteFingerprints)) {
    if (known[id] !== fp) return true;
  }
  for (const id of Object.keys(known)) {
    if (!(id in remoteFingerprints)) return true;
  }
  return false;
}

function rebuildKnown(
  entries: CommunityDownloadEntry[],
): Record<string, string> {
  const known: Record<string, string> = {};
  for (const entry of entries) {
    if (entry.localRootDeleted) continue;
    Object.assign(known, entry.itemFingerprints);
  }
  return known;
}

function mergePublicationProvenance(
  a: CommunityDownloadProvenance,
  b: CommunityDownloadProvenance,
): CommunityDownloadProvenance {
  const byId = new Map<string, CommunityDownloadEntry>();
  for (const entry of [...a.entries, ...b.entries]) {
    const prev = byId.get(entry.id);
    if (!prev) {
      byId.set(entry.id, entry);
      continue;
    }
    const score = (e: CommunityDownloadEntry) =>
      (e.localRootDeleted ? 0 : 10) + Object.keys(e.itemFingerprints).length;
    const prefer = score(entry) >= score(prev) ? entry : prev;
    byId.set(entry.id, {
      ...prefer,
      localRootDeleted: Boolean(prev.localRootDeleted && entry.localRootDeleted),
      itemFingerprints: {
        ...prev.itemFingerprints,
        ...entry.itemFingerprints,
      },
      importedContentIds: [
        ...new Set([...prev.importedContentIds, ...entry.importedContentIds]),
      ],
    });
  }
  const entries = [...byId.values()].sort((x, y) =>
    x.downloadedAtIso < y.downloadedAtIso ? -1 : 1,
  );
  return {
    publicationId: a.publicationId || b.publicationId,
    title: a.title || b.title,
    publicAuthorName: a.publicAuthorName || b.publicAuthorName,
    latestDownloadedVersion: Math.max(
      a.latestDownloadedVersion,
      b.latestDownloadedVersion,
      ...entries.map((e) => e.downloadedVersion),
    ),
    knownItemFingerprints: rebuildKnown(entries),
    entries,
  };
}

/** Sync merge: union download entries across devices; never drop history. */
export function mergeCommunityDownloadsPayload(
  localRaw: string | null,
  remoteRaw: string | null,
): string | null {
  if (!localRaw) return remoteRaw;
  if (!remoteRaw) return localRaw;
  let localDoc: ProvenanceDocV2;
  let remoteDoc: ProvenanceDocV2;
  try {
    const l = JSON.parse(localRaw) as ProvenanceDocV1 | ProvenanceDocV2;
    localDoc = l.version === 2 ? (l as ProvenanceDocV2) : migrateV1(l as ProvenanceDocV1);
  } catch {
    return remoteRaw;
  }
  try {
    const r = JSON.parse(remoteRaw) as ProvenanceDocV1 | ProvenanceDocV2;
    remoteDoc =
      r.version === 2 ? (r as ProvenanceDocV2) : migrateV1(r as ProvenanceDocV1);
  } catch {
    return localRaw;
  }
  const ids = new Set([
    ...Object.keys(localDoc.byPublicationId),
    ...Object.keys(remoteDoc.byPublicationId),
  ]);
  const byPublicationId: Record<string, CommunityDownloadProvenance> = {};
  for (const id of ids) {
    const a = localDoc.byPublicationId[id];
    const b = remoteDoc.byPublicationId[id];
    if (a && b) byPublicationId[id] = mergePublicationProvenance(a, b);
    else byPublicationId[id] = (a ?? b)!;
  }
  return JSON.stringify({ version: 2, byPublicationId });
}

/** Mark local roots that no longer exist so banners stay accurate. */
export async function markProvenanceLocalRootDeleted(
  localRootFolderId: string,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const doc = await readDoc(storage);
  let changed = false;
  for (const prov of Object.values(doc.byPublicationId)) {
    for (const entry of prov.entries) {
      if (entry.localRootFolderId === localRootFolderId && !entry.localRootDeleted) {
        entry.localRootDeleted = true;
        changed = true;
      }
    }
    if (changed) {
      prov.knownItemFingerprints = rebuildKnown(prov.entries);
    }
  }
  if (changed) await writeDoc(storage, doc);
}
