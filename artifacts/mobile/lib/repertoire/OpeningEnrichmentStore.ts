/**
 * Persistence + CRUD for opening favorites and tags (sidecar document).
 */
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import { privateStoreFacade, resolvePrivateStore } from '../sqlitePreview/privateStoreRegistry.ts';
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
  private loadedScope = 0;
  private loadPromise: Promise<OpeningEnrichmentSnapshot> | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  discardCachedSnapshot(): void {
    this.snapshot = null;
    this.loadedScope = -1;
    this.loadPromise = null;
  }

  async ensureLoaded(): Promise<OpeningEnrichmentSnapshot> {
    if (this.snapshot && privateCacheMatches(this.loadedScope)) return this.snapshot;
    this.snapshot = null;
    if (!this.loadPromise || !privateCacheMatches(this.loadedScope)) {
      const scope = privateDataScope();
      this.loadPromise = loadStoredJson(
        this.storage,
        KEY,
        emptyOpeningEnrichment(),
        validateOpeningEnrichment,
      ).then(
        async (loaded) => {
          if (!privateCacheMatches(scope)) {
            this.loadPromise = null;
            return this.ensureLoaded();
          }
          let snap = loaded.value;
          const pruned = pruneEnrichmentTagRefs(snap);
          snap = pruned.snapshot;
          this.snapshot = snap;
          this.loadedScope = scope;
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
    if (!snap || !privateCacheMatches(this.loadedScope)) return;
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

  private patchFile(
    fileId: string,
    patch: Partial<OpeningFileEnrichment>,
  ): OpeningFileEnrichment {
    const prev = this.snapshot!.files[fileId];
    const next: OpeningFileEnrichment = {
      ...prev,
      ...patch,
      updatedAt: nowIso(),
    };
    this.snapshot!.files[fileId] = next;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== fileEnrichmentTombstone(fileId),
    );
    return next;
  }

  async setFavorite(fileId: string, favorite: boolean): Promise<OpeningFileEnrichment> {
    await this.ensureLoaded();
    const next = this.patchFile(fileId, { favorite });
    await this.persist();
    return next;
  }

  async setFileTags(fileId: string, tagIds: readonly string[]): Promise<OpeningFileEnrichment> {
    await this.ensureLoaded();
    const known = new Set(Object.keys(this.snapshot!.tags));
    const unique = [...new Set(tagIds.filter((id) => known.has(id)))];
    const next = this.patchFile(fileId, {
      tagIds: unique.length ? unique : undefined,
    });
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
    this.patchFile(fileId, { contentFingerprint: fingerprint });
    await this.persist();
  }

  /** Bump chess-content revision; returns the new revision number. */
  async bumpContentRevision(
    fileId: string,
    fingerprint?: string,
  ): Promise<number> {
    await this.ensureLoaded();
    const prev = this.snapshot!.files[fileId];
    const nextRev = (prev?.contentRevision ?? 0) + 1;
    this.patchFile(fileId, {
      contentRevision: nextRev,
      ...(fingerprint ? { contentFingerprint: fingerprint } : {}),
    });
    await this.persist();
    return nextRev;
  }

  async setAnnotatedPgnBackup(fileId: string, pgnText: string): Promise<void> {
    await this.ensureLoaded();
    const text = pgnText.trim();
    if (!text) return;
    this.patchFile(fileId, { annotatedPgnBackup: text });
    await this.persist();
  }

  contentRevisionFor(fileId: string): number {
    return this.snapshot?.files[fileId]?.contentRevision ?? 0;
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
   * Seed favorites from legacy `priority` only when the sidecar has no decision yet.
   * Never overwrites an explicit favorite=false (prevents 0.0.7 priority resurrection).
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
      if (meta && meta.favorite !== undefined) continue;
      this.snapshot!.files[file.id] = {
        ...meta,
        favorite: true,
        tagIds: meta?.tagIds,
        contentFingerprint: meta?.contentFingerprint,
        contentRevision: meta?.contentRevision,
        annotatedPgnBackup: meta?.annotatedPgnBackup,
        updatedAt: stamp,
      };
      changed = true;
    }
    if (changed) await this.persist();
  }

  /**
   * Push sidecar favorites onto repertoire `priority` so Apprendre matches Gérer.
   * Sidecar is the 0.0.8 source of truth after the first explicit decision.
   */
  applyFavoritesToPriority(
    files: { id: string; priority?: boolean }[],
  ): { changed: boolean } {
    if (!this.snapshot) return { changed: false };
    let changed = false;
    for (const file of files) {
      const fav = this.snapshot.files[file.id]?.favorite;
      if (fav === undefined) continue;
      const next = fav === true;
      if ((file.priority === true) === next) continue;
      file.priority = next;
      changed = true;
    }
    return { changed };
  }
}

const historicalOpeningEnrichmentStore = new OpeningEnrichmentStore();
export function getOpeningEnrichmentStore(): OpeningEnrichmentStore {
  return resolvePrivateStore(historicalOpeningEnrichmentStore, 'openingEnrichment');
}
export const openingEnrichmentStore: OpeningEnrichmentStore = privateStoreFacade(
  historicalOpeningEnrichmentStore,
  'openingEnrichment',
);
