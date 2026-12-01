/**
 * Sidecar enrichments for openings (0.0.8 PR03): favorites + custom tags.
 *
 * Kept OUT of `anychess.repertoire.v2` so a Stable 0.0.7 client that rewrites
 * the repertoire JSON without additive fields cannot permanently wipe them.
 * Favorites are mirrored onto `StoredPgnFile.priority` for Learning UI.
 */
export const OPENING_TAG_COLORS = [
  '#2F6FED',
  '#0F8A5F',
  '#C45C26',
  '#8B5CF6',
  '#B45309',
  '#0E7490',
  '#BE185D',
  '#475569',
] as const;

export type OpeningTagColor = (typeof OPENING_TAG_COLORS)[number];

export type OpeningTag = {
  id: string;
  name: string;
  color?: OpeningTagColor | string;
  createdAt: string;
  updatedAt: string;
};

export type OpeningFileEnrichment = {
  /** User favorite — source of truth on 0.0.8 (mirrored onto file.priority). */
  favorite?: boolean;
  tagIds?: string[];
  /** Last known chess-content fingerprint (optional cache). */
  contentFingerprint?: string;
  /**
   * Monotonic chess-content revision. Bumped when moves / start FEN / side change.
   * Mastery of prior revisions is retired and must not auto-reactivate.
   */
  contentRevision?: number;
  /**
   * Last 0.0.8 PGN snapshot that still carried personal comments / %cal / %csl.
   * Used to recover annotations if a 0.0.7 save stripped unrecognized directives
   * while leaving the same chess fingerprint.
   */
  annotatedPgnBackup?: string;
  updatedAt: string;
};

export type OpeningEnrichmentSnapshot = {
  version: 1;
  tags: Record<string, OpeningTag>;
  files: Record<string, OpeningFileEnrichment>;
  /** Tombstones for tag ids and `file:<fileId>` keys. */
  syncDeletedIds?: string[];
};

export function emptyOpeningEnrichment(): OpeningEnrichmentSnapshot {
  return { version: 1, tags: {}, files: {} };
}

export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr');
}

export function isOpeningTagColor(value: unknown): value is OpeningTagColor {
  return typeof value === 'string' && (OPENING_TAG_COLORS as readonly string[]).includes(value);
}

export function fileEnrichmentTombstone(fileId: string): string {
  return `file:${fileId}`;
}

export function validateOpeningEnrichment(raw: unknown): OpeningEnrichmentSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.version !== 1) return null;
  if (!row.tags || typeof row.tags !== 'object' || Array.isArray(row.tags)) return null;
  if (!row.files || typeof row.files !== 'object' || Array.isArray(row.files)) return null;
  const tags: Record<string, OpeningTag> = {};
  for (const [id, value] of Object.entries(row.tags as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const tag = value as Record<string, unknown>;
    if (typeof tag.name !== 'string' || !tag.name.trim()) continue;
    if (typeof tag.createdAt !== 'string' || typeof tag.updatedAt !== 'string') continue;
    tags[id] = {
      id,
      name: tag.name.trim(),
      color: typeof tag.color === 'string' ? tag.color : undefined,
      createdAt: tag.createdAt,
      updatedAt: tag.updatedAt,
    };
  }
  const files: Record<string, OpeningFileEnrichment> = {};
  for (const [id, value] of Object.entries(row.files as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const file = value as Record<string, unknown>;
    if (typeof file.updatedAt !== 'string') continue;
    const tagIds = Array.isArray(file.tagIds)
      ? file.tagIds.filter((t): t is string => typeof t === 'string' && t.length > 0)
      : undefined;
    files[id] = {
      favorite: file.favorite === true ? true : file.favorite === false ? false : undefined,
      tagIds: tagIds?.length ? [...new Set(tagIds)] : undefined,
      contentFingerprint:
        typeof file.contentFingerprint === 'string' ? file.contentFingerprint : undefined,
      contentRevision:
        typeof file.contentRevision === 'number' && Number.isFinite(file.contentRevision)
          ? Math.max(0, Math.floor(file.contentRevision))
          : undefined,
      annotatedPgnBackup:
        typeof file.annotatedPgnBackup === 'string' && file.annotatedPgnBackup.trim()
          ? file.annotatedPgnBackup
          : undefined,
      updatedAt: file.updatedAt,
    };
  }
  const deleted = Array.isArray(row.syncDeletedIds)
    ? row.syncDeletedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : undefined;
  return deleted?.length
    ? { version: 1, tags, files, syncDeletedIds: deleted }
    : { version: 1, tags, files };
}

/** Drop tag ids that no longer exist; idempotent. */
export function pruneEnrichmentTagRefs(
  snapshot: OpeningEnrichmentSnapshot,
): { snapshot: OpeningEnrichmentSnapshot; changed: boolean } {
  const tagIds = new Set(Object.keys(snapshot.tags));
  let changed = false;
  const files: Record<string, OpeningFileEnrichment> = {};
  for (const [fileId, meta] of Object.entries(snapshot.files)) {
    if (!meta.tagIds?.length) {
      files[fileId] = meta;
      continue;
    }
    const next = meta.tagIds.filter((id) => tagIds.has(id));
    if (next.length !== meta.tagIds.length) changed = true;
    files[fileId] = next.length ? { ...meta, tagIds: next } : { ...meta, tagIds: undefined };
  }
  return { snapshot: { ...snapshot, files }, changed };
}
