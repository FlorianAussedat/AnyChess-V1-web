/**
 * Persistence + CRUD for opening favorites and tags (sidecar document).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import { tMsg } from '@/lib/i18n';
import {
  emptyOpeningEnrichment,
  fileEnrichmentTombstone,
  normalizeTagName,
  pruneEnrichmentTagRefs,
  validateOpeningEnrichment,
  type OpeningEnrichmentSnapshot,
  type OpeningFileEnrichment,
  type OpeningTag,
  type OpeningTagColor,
} from './openingEnrichment.ts';

const KEY = StorageKeys.openingEnrichments.key;

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export class OpeningEnrichmentStore {
  private snapshot: OpeningEnrichmentSnapshot | null = null;
  private loadPromise: Promise<OpeningEnrichmentSnapshot> | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  discardCachedSnapshot(): void {
    this.snapshot = null;
    this.loadPromise = null;
  }

  async ensureLoaded(): Promise<OpeningEnrichmentSnapshot> {
    if (this.snapshot) return this.snapshot;
    if (!this.loadPromise) {
      this.loadPromise = loadStoredJson(
        this.storage,
        KEY,
        emptyOpeningEnrichment(),
        validateOpeningEnrichment,
      ).then(
        async (loaded) => {
          let snap = loaded.value;
          const pruned = pruneEnrichmentTagRefs(snap);
          snap = pruned.snapshot;
          this.snapshot = snap;
          this.loadPromise = null;
          if (pruned.changed) await this.persist();
          return this.snapshot!;
        },
      );
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    const snap = this.snapshot;
    if (!snap) return;
    const run = async () => {
      await this.storage.setItem(KEY, JSON.stringify(snap));
    };
    const next = this.writeChain.then(run, run);
    this.writeChain = next;
    await next;
  }

  getTags(): OpeningTag[] {
    if (!this.snapshot) return [];
    return Object.values(this.snapshot.tags).sort((a, b) =>
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
    );
  }

  getTag(tagId: string): OpeningTag | null {
    return this.snapshot?.tags[tagId] ?? null;
  }

  getFileMeta(fileId: string): OpeningFileEnrichment | null {
    return this.snapshot?.files[fileId] ?? null;
  }

  isFavorite(fileId: string): boolean {
    return this.snapshot?.files[fileId]?.favorite === true;
  }

  tagIdsForFile(fileId: string): string[] {
    return this.snapshot?.files[fileId]?.tagIds ?? [];
  }

  async createTag(name: string, color?: OpeningTagColor | string): Promise<OpeningTag> {
    await this.ensureLoaded();
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) throw new Error(tMsg('errors.tagEmptyName'));
    const key = normalizeTagName(trimmed);
    const existing = Object.values(this.snapshot!.tags).find(
      (tag) => normalizeTagName(tag.name) === key,
    );
    if (existing) throw new Error(tMsg('errors.tagExists', { name: existing.name }));
    const stamp = nowIso();
    const tag: OpeningTag = {
      id: newId('tag'),
      name: trimmed,
      color,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.snapshot!.tags[tag.id] = tag;
    await this.persist();
    return tag;
  }

  async renameTag(tagId: string, name: string): Promise<OpeningTag> {
    await this.ensureLoaded();
    const tag = this.snapshot!.tags[tagId];
    if (!tag) throw new Error(tMsg('errors.tagNotFound'));
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) throw new Error(tMsg('errors.tagEmptyName'));
    const key = normalizeTagName(trimmed);
    const clash = Object.values(this.snapshot!.tags).find(
      (other) => other.id !== tagId && normalizeTagName(other.name) === key,
    );
    if (clash) throw new Error(tMsg('errors.tagExists', { name: clash.name }));
    tag.name = trimmed;
    tag.updatedAt = nowIso();
    await this.persist();
    return tag;
  }

  async setTagColor(tagId: string, color?: OpeningTagColor | string): Promise<OpeningTag> {
    await this.ensureLoaded();
    const tag = this.snapshot!.tags[tagId];
    if (!tag) throw new Error(tMsg('errors.tagNotFound'));
    tag.color = color;
    tag.updatedAt = nowIso();
    await this.persist();
    return tag;
  }

  /** Delete tag catalog entry; associations are pruned. Openings stay. */
  async deleteTag(tagId: string): Promise<void> {
    await this.ensureLoaded();
    if (!this.snapshot!.tags[tagId]) return;
    delete this.snapshot!.tags[tagId];
    this.snapshot!.syncDeletedIds = [
      ...new Set([...(this.snapshot!.syncDeletedIds ?? []), tagId]),
    ];
    const pruned = pruneEnrichmentTagRefs(this.snapshot!);
    this.snapshot = pruned.snapshot;
    await this.persist();
  }

  async setFavorite(fileId: string, favorite: boolean): Promise<OpeningFileEnrichment> {
    await this.ensureLoaded();
    const stamp = nowIso();
    const prev = this.snapshot!.files[fileId];
    const next: OpeningFileEnrichment = {
      ...prev,
      favorite,
      tagIds: prev?.tagIds,
      contentFingerprint: prev?.contentFingerprint,
      updatedAt: stamp,
    };
    this.snapshot!.files[fileId] = next;
    // Clear tombstone if re-favoriting after delete of file meta
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== fileEnrichmentTombstone(fileId),
    );
    await this.persist();
    return next;
  }

  async setFileTags(fileId: string, tagIds: readonly string[]): Promise<OpeningFileEnrichment> {
    await this.ensureLoaded();
    const known = new Set(Object.keys(this.snapshot!.tags));
    const unique = [...new Set(tagIds.filter((id) => known.has(id)))];
    const stamp = nowIso();
    const prev = this.snapshot!.files[fileId];
    const next: OpeningFileEnrichment = {
      ...prev,
      favorite: prev?.favorite,
      tagIds: unique.length ? unique : undefined,
      contentFingerprint: prev?.contentFingerprint,
      updatedAt: stamp,
    };
    this.snapshot!.files[fileId] = next;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== fileEnrichmentTombstone(fileId),
    );
    await this.persist();
    return next;
  }

  async addTagsToFiles(
    fileIds: readonly string[],
    tagIds: readonly string[],
  ): Promise<void> {
    await this.ensureLoaded();
    for (const fileId of fileIds) {
      const current = this.tagIdsForFile(fileId);
      await this.setFileTags(fileId, [...current, ...tagIds]);
    }
  }

  async removeTagsFromFiles(
    fileIds: readonly string[],
    tagIds: readonly string[],
  ): Promise<void> {
    await this.ensureLoaded();
    const drop = new Set(tagIds);
    for (const fileId of fileIds) {
      const current = this.tagIdsForFile(fileId).filter((id) => !drop.has(id));
      await this.setFileTags(fileId, current);
    }
  }

  async setContentFingerprint(fileId: string, fingerprint: string): Promise<void> {
    await this.ensureLoaded();
    const prev = this.snapshot!.files[fileId];
    this.snapshot!.files[fileId] = {
      ...prev,
      favorite: prev?.favorite,
      tagIds: prev?.tagIds,
      contentFingerprint: fingerprint,
      updatedAt: nowIso(),
    };
    await this.persist();
  }

  /** Drop enrichment when a repertoire file is deleted. */
  async pruneFile(fileId: string): Promise<void> {
    await this.ensureLoaded();
    if (!this.snapshot!.files[fileId]) {
      this.snapshot!.syncDeletedIds = [
        ...new Set([...(this.snapshot!.syncDeletedIds ?? []), fileEnrichmentTombstone(fileId)]),
      ];
      await this.persist();
      return;
    }
    delete this.snapshot!.files[fileId];
    this.snapshot!.syncDeletedIds = [
      ...new Set([...(this.snapshot!.syncDeletedIds ?? []), fileEnrichmentTombstone(fileId)]),
    ];
    await this.persist();
  }

  /**
   * Seed favorites from legacy `priority` flags once.
   * Does not clear priority; mirrors into the sidecar.
   */
  async mirrorPrioritiesFromFiles(
    files: readonly { id: string; priority?: boolean }[],
  ): Promise<void> {
    await this.ensureLoaded();
    let changed = false;
    const stamp = nowIso();
    for (const file of files) {
      if (file.priority !== true) continue;
      const meta = this.snapshot!.files[file.id];
      if (meta?.favorite === true) continue;
      this.snapshot!.files[file.id] = {
        ...meta,
        favorite: true,
        tagIds: meta?.tagIds,
        contentFingerprint: meta?.contentFingerprint,
        updatedAt: stamp,
      };
      changed = true;
    }
    if (changed) await this.persist();
  }
}

export const openingEnrichmentStore = new OpeningEnrichmentStore();
