/**
 * Persistence for per-line review activation (lot 03).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import { openingLineKey } from './openingMastery.ts';
import { cachedTrainingPathsForPgn } from './trainingPathsCache.ts';
import { isFileEnabledForReview } from './reviewActivation.ts';
import type { RepertoireFolder, StoredPgnFile } from './storage/types.ts';
import {
  emptyOpeningReviewLineActivation,
  isLineActivatedForReview,
  isReviewActivationMigrated,
  lineActivationTombstone,
  validateOpeningReviewLineActivation,
  type OpeningReviewLineActivationSnapshot,
} from './openingReviewLineActivation.ts';

const KEY = StorageKeys.openingReviewLineActivation.key;

function nowIso(): string {
  return new Date().toISOString();
}

export class OpeningReviewLineActivationStore {
  private snapshot: OpeningReviewLineActivationSnapshot | null = null;
  private loadPromise: Promise<OpeningReviewLineActivationSnapshot> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  discardCachedSnapshot(): void {
    this.snapshot = null;
    this.loadPromise = null;
  }

  getSnapshot(): OpeningReviewLineActivationSnapshot | null {
    return this.snapshot;
  }

  async ensureLoaded(): Promise<OpeningReviewLineActivationSnapshot> {
    if (this.snapshot) return this.snapshot;
    if (!this.loadPromise) {
      this.loadPromise = loadStoredJson(
        this.storage,
        KEY,
        emptyOpeningReviewLineActivation(),
        validateOpeningReviewLineActivation,
      ).then((loaded) => {
        this.snapshot = loaded.value;
        this.loadPromise = null;
        return this.snapshot!;
      });
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    const snap = this.snapshot;
    if (!snap) return;
    const run = async () => {
      await this.storage.setItem(KEY, JSON.stringify(snap));
    };
    this.writeChain = this.writeChain.then(run, run);
    await this.writeChain;
  }

  isActivated(fileId: string, pathId: string): boolean {
    return isLineActivatedForReview(this.snapshot, fileId, pathId);
  }

  /**
   * One-shot migration: every path currently in the review-enabled pool becomes
   * explicitly activated. After this, new paths default to inactive.
   */
  async migrateLegacyReviewActivation(
    folders: readonly RepertoireFolder[],
    files: readonly StoredPgnFile[],
  ): Promise<{ migrated: boolean; seeded: number }> {
    await this.ensureLoaded();
    if (isReviewActivationMigrated(this.snapshot)) {
      return { migrated: false, seeded: 0 };
    }
    const stamp = nowIso();
    const byFolder = new Map(folders.map((f) => [f.id, f]));
    let seeded = 0;
    for (const file of files) {
      const folder = byFolder.get(file.folderId);
      if (!folder || !isFileEnabledForReview(folder, file)) continue;
      const paths = cachedTrainingPathsForPgn(file.pgnText);
      for (const path of paths) {
        const key = openingLineKey(file.id, path.id);
        if (this.snapshot!.lines[key]?.activated === true) continue;
        this.snapshot!.lines[key] = { activated: true, updatedAt: stamp };
        seeded += 1;
      }
    }
    this.snapshot!.migratedAt = stamp;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => !id.startsWith('line:'),
    );
    await this.persist();
    return { migrated: true, seeded };
  }

  async setLineActivated(
    fileId: string,
    pathId: string,
    activated: boolean,
  ): Promise<void> {
    await this.ensureLoaded();
    const key = openingLineKey(fileId, pathId);
    const stamp = nowIso();
    this.snapshot!.lines[key] = { activated, updatedAt: stamp };
    const tomb = lineActivationTombstone(fileId, pathId);
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== tomb,
    );
    if (!this.snapshot!.migratedAt) this.snapshot!.migratedAt = stamp;
    await this.persist();
  }

  async setLinesActivated(
    entries: readonly { fileId: string; pathId: string }[],
    activated: boolean,
  ): Promise<number> {
    await this.ensureLoaded();
    if (!entries.length) return 0;
    const stamp = nowIso();
    let changed = 0;
    const deleted = new Set(this.snapshot!.syncDeletedIds ?? []);
    for (const { fileId, pathId } of entries) {
      const key = openingLineKey(fileId, pathId);
      const prev = this.snapshot!.lines[key]?.activated === true;
      if (prev === activated) continue;
      this.snapshot!.lines[key] = { activated, updatedAt: stamp };
      deleted.delete(lineActivationTombstone(fileId, pathId));
      changed += 1;
    }
    this.snapshot!.syncDeletedIds = [...deleted];
    if (!this.snapshot!.migratedAt) this.snapshot!.migratedAt = stamp;
    if (changed > 0) await this.persist();
    return changed;
  }

  /**
   * Activate/deactivate every training path currently present in the given files.
   * Returns how many lines newly match the target state (for UI confirmations).
   */
  async setFilesLinesActivated(
    files: readonly StoredPgnFile[],
    activated: boolean,
  ): Promise<{ touched: number; newlyActivated: number }> {
    const entries: { fileId: string; pathId: string }[] = [];
    let newlyActivated = 0;
    for (const file of files) {
      for (const path of cachedTrainingPathsForPgn(file.pgnText)) {
        entries.push({ fileId: file.id, pathId: path.id });
        if (activated && !this.isActivated(file.id, path.id)) newlyActivated += 1;
      }
    }
    const touched = await this.setLinesActivated(entries, activated);
    return { touched, newlyActivated: activated ? newlyActivated : 0 };
  }

  /** Drop activations for deleted PGN files (history/knowledge untouched elsewhere). */
  async pruneFileIds(fileIds: readonly string[]): Promise<void> {
    if (!fileIds.length) return;
    await this.ensureLoaded();
    const drop = new Set(fileIds);
    let changed = false;
    const next: OpeningReviewLineActivationSnapshot['lines'] = {};
    const deleted = new Set(this.snapshot!.syncDeletedIds ?? []);
    for (const [key, entry] of Object.entries(this.snapshot!.lines)) {
      const fileId = key.split(':')[0] ?? '';
      if (drop.has(fileId)) {
        deleted.add(`line:${key}`);
        changed = true;
        continue;
      }
      next[key] = entry;
    }
    if (!changed) return;
    this.snapshot!.lines = next;
    this.snapshot!.syncDeletedIds = [...deleted];
    await this.persist();
  }

  /**
   * Remap activations when duplicating PGN files (folder duplicate).
   * Copies activation flags onto new file ids; does not clear source.
   */
  async remapFileIds(fileIdMap: ReadonlyMap<string, string>): Promise<number> {
    if (!fileIdMap.size) return 0;
    await this.ensureLoaded();
    const stamp = nowIso();
    let copied = 0;
    for (const [oldId, newId] of fileIdMap) {
      const prefix = `${oldId}:`;
      for (const [key, entry] of Object.entries(this.snapshot!.lines)) {
        if (!key.startsWith(prefix)) continue;
        const pathId = key.slice(prefix.length);
        const dest = openingLineKey(newId, pathId);
        this.snapshot!.lines[dest] = { activated: entry.activated, updatedAt: stamp };
        copied += 1;
      }
    }
    if (copied > 0) await this.persist();
    return copied;
  }
}

export const openingReviewLineActivationStore = new OpeningReviewLineActivationStore();
