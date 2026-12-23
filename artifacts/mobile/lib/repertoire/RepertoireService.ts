/**
 * High-level repertoire management API.
 *
 * Owns folder / PGN-file CRUD, parses on import, caches parse summaries, and
 * can rebuild a merged position-keyed tree for a folder. The UI never talks
 * to AsyncStorage or the PGN parser directly.
 */
import { indexPgnGamesLight, extractPgnSlice } from '../gameLibrary/indexPgnGamesLight';
import { tMsg } from '@/lib/i18n';
import { combineFolderPgnTexts } from './combineFolderPgnTexts';
import { buildRepertoire } from './repertoireTree';
import type { ParsedRepertoire, RepertoireIssue } from './types';
import type { RepertoireStorage } from './storage/RepertoireStorage';
import { defaultRepertoireStorage } from './storage/AsyncStorageRepertoireStorage';
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import type {
  PgnParseSummary,
  RepertoireFolder,
  RepertoireSide,
  RepertoireStoreSnapshot,
  StoredPgnFile,
} from './storage/types';
import { normaliseFilename, uniquePgnFilename } from './pgnFilename';
import {
  getFolderRepertoireCache,
  invalidateFolderRepertoireCache,
  makeFolderRepertoireCacheKey,
  repertoireCacheDevLog,
  setFolderRepertoireCache,
} from './folderRepertoireCache';
import { invalidateTrainingPathsCache } from './trainingPathsCache';
import { hasAssignedRepertoireSide, requireRepertoireSide } from './folderSide';
import {
  canMoveOpeningFolder,
  collectDescendantFolderIds,
  filesInFolderSubtree,
  isUnfiledTreeFolder,
  migrateOpeningHierarchy,
  siblingFolderNameTaken,
  uniqueSiblingFolderName,
} from './folderTree';
import {
  isUnfiledOpeningFolder,
  makeUnfiledOpeningFolder,
} from './unfiledFolder';
import { openingMasteryStore } from './OpeningMasteryStore';
import { openingEnrichmentStore } from './OpeningEnrichmentStore.ts';
import { openingFolderSheetStore } from './OpeningFolderSheetStore.ts';
import { openingReviewLineActivationStore } from './OpeningReviewLineActivationStore.ts';
import { openingChessIdentityFromPgn } from './openingChessIdentity.ts';
import {
  createVariantPgnFromPathSans,
  createVariantPgnFromPly,
} from './openingVariantFromPly.ts';
import { isChessContentChange, reconcileAnnotationsAfterChessEdit } from './openingAnnotationIntegrity.ts';
import {
  pgnHasPersonalAnnotations,
  recoverAnnotationsFromBackup,
} from './openingAnnotationRecovery.ts';
import { prunePgnCommentFile, scheduleImportedPgnComments } from '../pgnComments/schedule.ts';
import { assertPersonalPgnWrite } from './personalPgnAccess';
import {
  moveItemInOrderedList,
  nextSiblingSortIndex,
  reindexSortOrder,
  siblingFoldersAtParent,
  sortFiles,
  sortFolders,
  type OpeningLibrarySortMode,
} from './openingSort';
import {
  planOpeningSelectionMove,
  type OpeningSelectionMoveTarget,
} from './openingBulkMove';

export { normaliseFilename, uniquePgnFilename } from './pgnFilename';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function summariseParse(pgnText: string): PgnParseSummary {
  const parsed = buildRepertoire(pgnText);
  return {
    gameCount: parsed.headers.length,
    positionCount: parsed.positionCount,
    branchCount: parsed.branchCount,
    parseSucceeded: parsed.positionCount > 0,
    errors: parsed.errors,
    warnings: parsed.warnings,
  };
}

export class RepertoireService {
  private snapshot: RepertoireStoreSnapshot | null = null;
  private loadPromise: Promise<RepertoireStoreSnapshot> | null = null;
  private loadEpoch = 0;
  private loadedScope = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private readonly storage: RepertoireStorage;

  constructor(storage: RepertoireStorage = defaultRepertoireStorage) {
    this.storage = storage;
  }

  /** Drop the in-memory library after the signed-in cache is swapped out. */
  discardCachedSnapshot(): void {
    this.loadEpoch += 1;
    this.snapshot = null;
    this.loadedScope = -1;
    this.loadPromise = null;
    // Avoid cross-account fingerprint reuse in the process-local path cache.
    invalidateTrainingPathsCache();
  }

  /** Lot 03: seed legacy review-enabled lines as activated (one-shot). */
  async migrateReviewLineActivation(): Promise<{ migrated: boolean; seeded: number }> {
    await this.ensureLoaded();
    return openingReviewLineActivationStore.migrateLegacyReviewActivation(
      this.snapshot!.folders,
      this.snapshot!.files,
    );
  }

  /**
   * Lift folder/file `enabled` gates for a file without activating sibling lines.
   * Used by individual line activation so `isFileEnabledForReview` passes.
   */
  async ensureReviewGatesForFile(fileId: string): Promise<void> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    let changed = false;
    if (file.enabled === false) {
      file.enabled = true;
      changed = true;
    }
    let folder = this.snapshot!.folders.find((f) => f.id === file.folderId) ?? null;
    const stamp = nowIso();
    while (folder) {
      if (!isUnfiledOpeningFolder(folder) && folder.enabled === false) {
        folder.enabled = true;
        folder.updatedAt = stamp;
        changed = true;
      }
      const parentId = folder.parentId ?? null;
      folder = parentId
        ? this.snapshot!.folders.find((f) => f.id === parentId) ?? null
        : null;
    }
    if (changed) {
      invalidateFolderRepertoireCache(file.folderId);
      await this.persist();
    }
  }

  /**
   * Public individual activation API (same path as end-menu CTA).
   * Migrates first, flips one line, then lifts ancestor gates without
   * activating other variants of the file.
   */
  async setReviewLineActivated(
    fileId: string,
    pathId: string,
    activated: boolean,
  ): Promise<void> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    await this.migrateReviewLineActivation();
    await openingReviewLineActivationStore.setLineActivated(fileId, pathId, activated);
    if (activated) {
      await this.ensureReviewGatesForFile(fileId);
    }
  }

  /** True when a repertoire snapshot is already in memory (warm navigation). */
  hasCachedSnapshot(): boolean {
    return this.snapshot != null && privateCacheMatches(this.loadedScope);
  }

  /** Synchronous peek — null until ensureLoaded has completed at least once. */
  peekSnapshot(): RepertoireStoreSnapshot | null {
    if (!this.snapshot || !privateCacheMatches(this.loadedScope)) return null;
    return this.snapshot;
  }

  // ── Load / save ───────────────────────────────────────────────────────────

  async ensureLoaded(): Promise<RepertoireStoreSnapshot> {
    if (this.snapshot && privateCacheMatches(this.loadedScope)) return this.snapshot;
    this.snapshot = null;
    if (!this.loadPromise || !privateCacheMatches(this.loadedScope)) {
      const epoch = this.loadEpoch;
      const scope = privateDataScope();
      this.loadPromise = this.storage.load().then(async (snap) => {
        if (epoch !== this.loadEpoch || !privateCacheMatches(scope)) {
          this.loadPromise = null;
          return this.ensureLoaded();
        }
        const migrated = migrateOpeningHierarchy(snap);
        this.snapshot = migrated.snapshot;
        this.loadedScope = scope;
        this.loadPromise = null;
        if (epoch !== this.loadEpoch || !privateCacheMatches(scope)) return this.ensureLoaded();
        if (migrated.changed) await this.persist();
        if (epoch !== this.loadEpoch) return this.ensureLoaded();
        await this.ensureUnfiledFolder();
        if (epoch !== this.loadEpoch) return this.ensureLoaded();
        return this.snapshot!;
      });
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    const epoch = this.loadEpoch;
    const run = async () => {
      if (epoch !== this.loadEpoch || !this.snapshot) return;
      await this.storage.save(this.snapshot);
    };
    const next = this.writeChain.then(run, run);
    this.writeChain = next;
    await next;
  }

  /**
   * Persist a fully computed snapshot only after a successful write.
   * On failure the in-memory library stays at `previous` (atomic for the caller).
   */
  private async commitSnapshot(
    next: RepertoireStoreSnapshot,
    previous: RepertoireStoreSnapshot | null = this.snapshot,
  ): Promise<void> {
    const epoch = this.loadEpoch;
    const run = async () => {
      if (epoch !== this.loadEpoch) {
        throw new Error(tMsg('errors.folderNotFound'));
      }
      await this.storage.save(next);
      if (epoch !== this.loadEpoch) return;
      this.snapshot = next;
    };
    const chained = this.writeChain.then(run, run);
    this.writeChain = chained.then(
      () => undefined,
      () => undefined,
    );
    try {
      await chained;
    } catch (err) {
      if (this.snapshot !== previous) this.snapshot = previous;
      throw err;
    }
  }

  getFolders(sortMode: OpeningLibrarySortMode = 'manual'): RepertoireFolder[] {
    if (!this.snapshot) return [];
    return sortFolders(this.snapshot.folders, sortMode);
  }

  getFolder(folderId: string): RepertoireFolder | null {
    return this.snapshot?.folders.find((f) => f.id === folderId) ?? null;
  }

  getFiles(
    folderId: string,
    sortMode: OpeningLibrarySortMode = 'manual',
  ): StoredPgnFile[] {
    if (!this.snapshot) return [];
    return sortFiles(
      this.snapshot.files.filter((f) => f.folderId === folderId),
      sortMode,
    );
  }

  getFile(fileId: string): StoredPgnFile | null {
    return this.snapshot?.files.find((f) => f.id === fileId) ?? null;
  }

  // ── Folders ───────────────────────────────────────────────────────────────

  async ensureUnfiledFolder(): Promise<RepertoireFolder> {
    await this.ensureLoaded();
    const existing = this.snapshot!.folders.find((f) => isUnfiledOpeningFolder(f));
    if (existing) {
      if (existing.systemKey !== 'unfiled' || existing.enabled !== false) {
        existing.systemKey = 'unfiled';
        existing.enabled = false;
        existing.updatedAt = nowIso();
        await this.persist();
      }
      return existing;
    }
    const folder = makeUnfiledOpeningFolder();
    this.snapshot!.folders.unshift(folder);
    await this.persist();
    return folder;
  }

  async getUnfiledFolderId(): Promise<string> {
    const folder = await this.ensureUnfiledFolder();
    return folder.id;
  }

  async createFolder(
    name: string,
    side: RepertoireSide,
    enabled = true,
    parentId?: string | null,
  ): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const trimmed = name.trim();
    if (!trimmed) throw new Error(tMsg('errors.folderEmptyName'));
    const requestedSide = requireRepertoireSide(side);
    const parent = parentId
      ? this.snapshot!.folders.find((f) => f.id === parentId) ?? null
      : null;
    if (parentId && !parent) throw new Error(tMsg('errors.folderParentMissing'));
    if (parent && isUnfiledOpeningFolder(parent)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }

    const assignedSide = parent && hasAssignedRepertoireSide(parent.side)
      ? parent.side
      : requestedSide;
    const nextParentId = parent ? parent.id : null;
    if (
      siblingFolderNameTaken(this.snapshot!.folders, {
        name: trimmed,
        parentId: nextParentId,
        side: assignedSide,
      })
    ) {
      throw new Error(tMsg('errors.folderExists', { name: trimmed }));
    }

    const siblings = siblingFoldersAtParent(
      this.snapshot!.folders,
      nextParentId,
      assignedSide,
    );
    const folder: RepertoireFolder = {
      id: newId('folder'),
      name: trimmed,
      parentId: nextParentId,
      side: assignedSide,
      enabled,
      sortIndex: nextSiblingSortIndex(siblings),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.snapshot!.folders.push(folder);
    try {
      await this.persist();
    } catch (error) {
      // Never leave a ghost folder in memory after a failed write.
      const index = this.snapshot?.folders.indexOf(folder) ?? -1;
      if (index >= 0) this.snapshot!.folders.splice(index, 1);
      throw error;
    }
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    return folder;
  }

  async renameFolder(folderId: string, name: string): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const trimmed = name.trim();
    if (!trimmed) throw new Error(tMsg('errors.folderEmptyName'));

    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(folder)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }

    if (
      siblingFolderNameTaken(this.snapshot!.folders, {
        id: folder.id,
        name: trimmed,
        parentId: folder.parentId ?? null,
        side: folder.side,
        systemKey: folder.systemKey,
      })
    ) {
      throw new Error(tMsg('errors.folderExists', { name: trimmed }));
    }

    folder.name = trimmed;
    // Rename never clears a classified side (legacy unsided folders stay unsided).
    folder.updatedAt = nowIso();
    await this.persist();
    return folder;
  }

  /**
   * Deletes a folder. Studies are never removed.
   * An empty folder is deleted immediately. A folder that still contains
   * subfolders or studies requires `relocateContents`, which moves that
   * content to the parent (or, at the root, studies go to À classer and
   * subfolders become roots).
   */
  async deleteFolder(
    folderId: string,
    options?: { relocateContents?: boolean },
  ): Promise<void> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const target = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!target) return;
    if (isUnfiledOpeningFolder(target)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const children = this.snapshot!.folders.filter((f) => (f.parentId ?? null) === folderId);
    const directFiles = this.snapshot!.files.filter((f) => f.folderId === folderId);
    if ((children.length > 0 || directFiles.length > 0) && !options?.relocateContents) {
      throw new Error(tMsg('errors.folderNotEmpty'));
    }
    if (options?.relocateContents) {
      const parent = target.parentId
        ? this.snapshot!.folders.find((f) => f.id === target.parentId) ?? null
        : null;
      const destParentId = parent?.id ?? null;
      const namePool = this.snapshot!.folders.filter((folder) => folder.id !== folderId);
      for (const child of children) {
        child.parentId = destParentId;
        child.name = uniqueSiblingFolderName(
          namePool,
          {
            id: child.id,
            parentId: destParentId,
            side: parent?.side ?? child.side,
            systemKey: child.systemKey,
          },
          child.name,
        );
        child.updatedAt = nowIso();
        if (parent && hasAssignedRepertoireSide(parent.side)) {
          this.applySideToSubtree(child.id, parent.side);
        }
      }
      const fileDestId = parent?.id ?? (await this.getUnfiledFolderId());
      for (const file of directFiles) {
        this.placeFileInFolder(file, fileDestId);
      }
    }
    this.snapshot!.folders = this.snapshot!.folders.filter((f) => f.id !== folderId);
    this.snapshot!.syncDeletedIds = [
      ...new Set([...(this.snapshot!.syncDeletedIds ?? []), folderId]),
    ];
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();
    try {
      await openingFolderSheetStore.pruneFolder(folderId);
    } catch {
      // Sheet tombstone is best-effort after folder delete.
    }
  }

  /**
   * Recursively delete a folder, all descendant folders, and their PGN files.
   * Prunes every related pedagogical sheet. System unfiled folder is protected.
   */
  async deleteFolderSubtree(folderId: string): Promise<void> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const target = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!target) return;
    if (isUnfiledOpeningFolder(target)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    // Includes the root folder id.
    const folderIds = collectDescendantFolderIds(this.snapshot!.folders, folderId);
    const folderSet = new Set(folderIds);
    const removedFiles = this.snapshot!.files.filter((f) => folderSet.has(f.folderId));
    this.snapshot!.files = this.snapshot!.files.filter((f) => !folderSet.has(f.folderId));
    this.snapshot!.folders = this.snapshot!.folders.filter((f) => !folderSet.has(f.id));
    this.snapshot!.syncDeletedIds = [
      ...new Set([
        ...(this.snapshot!.syncDeletedIds ?? []),
        ...folderIds,
        ...removedFiles.map((f) => f.id),
      ]),
    ];
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();
    try {
      await openingFolderSheetStore.pruneFolders(folderIds);
    } catch {
      // Best-effort sheet cleanup.
    }
    try {
      await openingReviewLineActivationStore.pruneFileIds(removedFiles.map((f) => f.id));
    } catch {
      // Best-effort line-activation cleanup.
    }
    for (const file of removedFiles) {
      try {
        await openingMasteryStore.pruneFile(file.id);
        await openingEnrichmentStore.pruneFile(file.id);
        await openingFolderSheetStore.markMissingFiles([file.id]);
        await prunePgnCommentFile('repertoire', file.id);
      } catch {
        // Best-effort sidecar cleanup.
      }
    }
  }

  /**
   * Duplicate a folder (and optional subtree) with new ids, copy PGNs,
   * clone pedagogical sheets, and remap sheet file links.
   */
  async duplicateFolder(
    folderId: string,
    options?: { includeSubtree?: boolean; nameSuffix?: string },
  ): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const source = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!source) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(source)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const includeSubtree = options?.includeSubtree !== false;
    const suffix = options?.nameSuffix?.trim() || ' (copie)';
    const folderIdMap = new Map<string, string>();
    const fileIdMap = new Map<string, string>();

    const subtreeIds = new Set(
      includeSubtree
        ? collectDescendantFolderIds(this.snapshot!.folders, folderId)
        : [folderId],
    );
    const sources = this.snapshot!.folders.filter((f) => subtreeIds.has(f.id));

    // Parents before children for parentId remapping.
    const ordered = [...sources].sort((a, b) => {
      const depth = (f: RepertoireFolder) => {
        let d = 0;
        let cur: string | null | undefined = f.parentId;
        while (cur) {
          d += 1;
          cur = this.snapshot!.folders.find((x) => x.id === cur)?.parentId ?? null;
        }
        return d;
      };
      return depth(a) - depth(b);
    });

    const stamp = nowIso();
    for (const folder of ordered) {
      const newFolderId = newId('folder');
      folderIdMap.set(folder.id, newFolderId);
      const parentMapped =
        folder.id === source.id
          ? folder.parentId ?? null
          : folder.parentId
            ? folderIdMap.get(folder.parentId) ?? folder.parentId
            : null;
      const baseName =
        folder.id === source.id ? `${folder.name}${suffix}` : folder.name;
      const name = uniqueSiblingFolderName(
        this.snapshot!.folders,
        {
          id: newFolderId,
          parentId: parentMapped,
          side: folder.side,
          systemKey: undefined,
        },
        baseName,
      );
      const siblings = siblingFoldersAtParent(
        this.snapshot!.folders,
        parentMapped,
        folder.side,
      );
      this.snapshot!.folders.push({
        id: newFolderId,
        name,
        parentId: parentMapped,
        side: folder.side,
        enabled: folder.enabled,
        sortIndex: nextSiblingSortIndex(siblings),
        createdAt: stamp,
        updatedAt: stamp,
      });
    }

    const sourceFolderIds = new Set(ordered.map((f) => f.id));
    const filesToCopy = this.snapshot!.files.filter((f) => sourceFolderIds.has(f.folderId));
    for (const file of filesToCopy) {
      const newFileId = newId('pgn');
      fileIdMap.set(file.id, newFileId);
      const destFolderId = folderIdMap.get(file.folderId)!;
      const siblingNames = this.snapshot!.files
        .filter((f) => f.folderId === destFolderId)
        .map((f) => f.filename);
      this.snapshot!.files.push({
        ...file,
        id: newFileId,
        folderId: destFolderId,
        priority: false,
        filename: uniquePgnFilename(file.filename, siblingNames),
        importedAt: stamp,
        updatedAt: stamp,
      });
    }

    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();

    for (const [oldFolderId, newFolderId] of folderIdMap) {
      try {
        await openingFolderSheetStore.cloneSheetToFolder(
          oldFolderId,
          newFolderId,
          fileIdMap,
        );
      } catch {
        // Sheet clone is best-effort per folder.
      }
    }
    try {
      await openingReviewLineActivationStore.remapFileIds(fileIdMap);
    } catch {
      // Activation remap is best-effort on duplicate.
    }

    const created = this.snapshot!.folders.find((f) => f.id === folderIdMap.get(source.id));
    if (!created) throw new Error(tMsg('errors.folderNotFound'));
    return created;
  }

  /** Persist which color the user trains this repertoire as. */
  async setFolderSide(folderId: string, side: RepertoireSide): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(folder)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const assigned = requireRepertoireSide(side);
    const previousSide = folder.side;
    if (folder.parentId) {
      const parent = this.snapshot!.folders.find((f) => f.id === folder.parentId);
      if (parent && hasAssignedRepertoireSide(parent.side) && parent.side !== assigned) {
        folder.parentId = null;
        folder.name = uniqueSiblingFolderName(
          this.snapshot!.folders,
          { id: folder.id, parentId: null, side: assigned, systemKey: folder.systemKey },
          folder.name,
        );
      }
    }
    this.applySideToSubtree(folder.id, assigned);
    await this.persist();
    // Working-color change is a chess-context change → retire mastery for the subtree.
    if (previousSide !== assigned) {
      const files = this.getFilesInSubtree(folderId);
      for (const file of files) {
        try {
          const rev = await openingEnrichmentStore.bumpContentRevision(file.id);
          await openingMasteryStore.retireFileMastery(file.id, { contentRevision: rev });
          const identity = openingChessIdentityFromPgn(file.pgnText, assigned);
          if (identity) {
            await openingEnrichmentStore.setContentFingerprint(file.id, identity.fingerprint);
          }
        } catch {
          // Mastery / enrichment retirement is best-effort after side persist.
        }
      }
    }
    return folder;
  }

  async setFolderEnabled(folderId: string, enabled: boolean): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    await this.migrateReviewLineActivation();
    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(folder)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const stamp = nowIso();
    // Recursive: include previously disabled child folders when enabling.
    const subtreeIds = collectDescendantFolderIds(this.snapshot!.folders, folderId);
    for (const id of subtreeIds) {
      const node = this.snapshot!.folders.find((f) => f.id === id);
      if (!node || isUnfiledOpeningFolder(node)) continue;
      node.enabled = enabled;
      node.updatedAt = stamp;
    }
    const subtreeFiles = this.getFilesInSubtree(folderId);
    if (enabled) {
      for (const file of subtreeFiles) {
        if (file.enabled === false) file.enabled = true;
      }
    }
    await this.persist();
    invalidateFolderRepertoireCache(folderId);
    await openingReviewLineActivationStore.setFilesLinesActivated(subtreeFiles, enabled);
    return folder;
  }

  getAllFiles(): StoredPgnFile[] {
    if (!this.snapshot) return [];
    return [...this.snapshot.files];
  }

  /**
   * Align repertoire `priority` with enrichment favorites (0.0.8 SoT).
   * Call after sync / enrichment load so Apprendre matches Gérer.
   */
  async syncPriorityFromEnrichment(): Promise<void> {
    await this.ensureLoaded();
    try {
      await openingEnrichmentStore.ensureLoaded();
      await openingEnrichmentStore.mirrorPrioritiesFromFiles(this.snapshot!.files);
      const { changed } = openingEnrichmentStore.applyFavoritesToPriority(this.snapshot!.files);
      if (changed) await this.persist();
    } catch {
      // Enrichment optional during early boot.
    }
  }

  /** Studies in this folder and every nested folder. Ids are unchanged. */
  getFilesInSubtree(folderId: string): StoredPgnFile[] {
    if (!this.snapshot) return [];
    return filesInFolderSubtree(this.snapshot.files, this.snapshot.folders, folderId)
      .sort((a, b) => a.filename.localeCompare(b.filename, 'fr', { sensitivity: 'base' }));
  }

  private applySideToSubtree(rootId: string, side: RepertoireSide): void {
    const ids = new Set(collectDescendantFolderIds(this.snapshot!.folders, rootId));
    const now = nowIso();
    for (const folder of this.snapshot!.folders) {
      if (!ids.has(folder.id) || isUnfiledOpeningFolder(folder)) continue;
      folder.side = side;
      folder.updatedAt = now;
    }
  }

  private placeFileInFolder(file: StoredPgnFile, targetFolderId: string): void {
    if (file.folderId === targetFolderId) return;
    const existingNames = this.snapshot!.files
      .filter((f) => f.folderId === targetFolderId && f.id !== file.id)
      .map((f) => f.filename);
    const siblings = this.snapshot!.files.filter(
      (f) => f.folderId === targetFolderId && f.id !== file.id,
    );
    const fromFolderId = file.folderId;
    file.folderId = targetFolderId;
    file.sortIndex = nextSiblingSortIndex(siblings);
    file.updatedAt = nowIso();
    file.filename = uniquePgnFilename(file.filename, existingNames);
    const from = this.snapshot!.folders.find((f) => f.id === fromFolderId);
    if (from) from.updatedAt = nowIso();
    const target = this.snapshot!.folders.find((f) => f.id === targetFolderId);
    if (target) target.updatedAt = nowIso();
  }

  /** Folders that have at least one parseable PGN and a training side set. */
  getTrainableFolders(): RepertoireFolder[] {
    if (!this.snapshot) return [];
    return this.getFolders().filter((folder) => {
      if (folder.enabled === false) return false;
      if (!hasAssignedRepertoireSide(folder.side)) return false;
      return this.getFilesInSubtree(folder.id).some(
        (f) => f.summary.parseSucceeded && f.enabled !== false,
      );
    });
  }

  /** Returns folders missing side among those with playable content. */
  getFoldersMissingSide(): RepertoireFolder[] {
    if (!this.snapshot) return [];
    return this.getFolders().filter((folder) => {
      if (isUnfiledOpeningFolder(folder)) return false;
      if (hasAssignedRepertoireSide(folder.side)) return false;
      return this.getFilesInSubtree(folder.id).some(
        (f) => f.summary.parseSucceeded && f.enabled !== false,
      );
    });
  }

  // ── PGN files ─────────────────────────────────────────────────────────────

  async importPgn(
    folderId: string,
    filename: string,
    pgnText: string,
    displayName?: string,
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));

    const text = pgnText.trim();
    if (!text) throw new Error(tMsg('errors.pgnEmpty'));

    const existingNames = this.snapshot!.files
      .filter((f) => f.folderId === folderId)
      .map((f) => f.filename);

    const siblings = this.snapshot!.files.filter((f) => f.folderId === folderId);
    const file: StoredPgnFile = {
      id: newId('pgn'),
      folderId,
      filename: uniquePgnFilename(filename, existingNames),
      displayName: displayName?.trim() || undefined,
      importedAt: nowIso(),
      sortIndex: nextSiblingSortIndex(siblings),
      pgnText: text,
      summary: summariseParse(text),
      // Lot 03: new PGNs stay out of automatic revision until the user activates lines.
      enabled: false,
    };

    const previousUpdatedAt = folder.updatedAt;
    const mutationAt = nowIso();
    this.snapshot!.files.push(file);
    folder.updatedAt = mutationAt;
    invalidateFolderRepertoireCache(folderId);
    invalidateTrainingPathsCache(text);
    try { await this.persist(); }
    catch (error) {
      // Roll back only this import; never discard a different concurrent file.
      const index = this.snapshot?.files.indexOf(file) ?? -1;
      if (index >= 0) this.snapshot!.files.splice(index, 1);
      if (folder.updatedAt === mutationAt) folder.updatedAt = previousUpdatedAt;
      invalidateFolderRepertoireCache(folderId);
      invalidateTrainingPathsCache(text);
      throw error;
    }
    void scheduleImportedPgnComments(file.pgnText, 'repertoire', file.id);
    if (pgnHasPersonalAnnotations(file.pgnText)) {
      try {
        await openingEnrichmentStore.setAnnotatedPgnBackup(file.id, file.pgnText);
      } catch {
        // optional
      }
    }
    return file;
  }

  /**
   * Persist a prepared openings import batch atomically (single write).
   * Validates every line first; on persist failure rolls the whole batch back.
   * Does not attach mastery / statistics to new lines.
   */
  async importOpeningLinesBatch(
    folderId: string,
    lines: readonly {
      filename: string;
      pgnText: string;
      displayName?: string;
    }[],
  ): Promise<{ imported: StoredPgnFile[]; failed: number }> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (lines.length === 0) return { imported: [], failed: 0 };

    const prepared: StoredPgnFile[] = [];
    const existingNames = this.snapshot!.files
      .filter((f) => f.folderId === folderId)
      .map((f) => f.filename);
    const namePool = [...existingNames];
    let siblings = this.snapshot!.files.filter((f) => f.folderId === folderId);
    const mutationAt = nowIso();
    const previousUpdatedAt = folder.updatedAt;

    for (const line of lines) {
      const text = line.pgnText.trim();
      if (!text) continue;
      const filename = uniquePgnFilename(line.filename, namePool);
      namePool.push(filename);
      const file: StoredPgnFile = {
        id: newId('pgn'),
        folderId,
        filename,
        displayName: line.displayName?.trim() || undefined,
        importedAt: mutationAt,
        sortIndex: nextSiblingSortIndex(siblings),
        pgnText: text,
        summary: summariseParse(text),
        // Lot 03: bulk imports are inactive for revision until explicit activation.
        enabled: false,
      };
      if (!file.summary.parseSucceeded && file.summary.positionCount === 0) {
        continue;
      }
      prepared.push(file);
      siblings = [...siblings, file];
    }

    if (prepared.length === 0) return { imported: [], failed: lines.length };

    this.snapshot!.files.push(...prepared);
    folder.updatedAt = mutationAt;
    invalidateFolderRepertoireCache(folderId);
    invalidateTrainingPathsCache();
    try {
      await this.persist();
    } catch (error) {
      const ids = new Set(prepared.map((f) => f.id));
      this.snapshot!.files = this.snapshot!.files.filter((f) => !ids.has(f.id));
      if (folder.updatedAt === mutationAt) folder.updatedAt = previousUpdatedAt;
      invalidateFolderRepertoireCache(folderId);
      invalidateTrainingPathsCache();
      throw error;
    }

    for (const file of prepared) {
      void scheduleImportedPgnComments(file.pgnText, 'repertoire', file.id);
      if (pgnHasPersonalAnnotations(file.pgnText)) {
        try {
          await openingEnrichmentStore.setAnnotatedPgnBackup(file.id, file.pgnText);
        } catch {
          // optional
        }
      }
    }

    return {
      imported: prepared,
      failed: Math.max(0, lines.length - prepared.length),
    };
  }

  /**
   * Replace an existing file's content (re-parses and updates stats).
   * Chess-content changes retire ALL mastery for the file (history kept under
   * `retired`, not attributed to the new revision). Presentation-only edits
   * (comments / arrows / name) do not reset mastery.
   */
  async replacePgn(fileId: string, pgnText: string, filename?: string): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));

    let text = pgnText.trim();
    if (!text) throw new Error(tMsg('errors.pgnEmpty'));

    // Recover annotations stripped by an older editor when chess content matches.
    try {
      await openingEnrichmentStore.ensureLoaded();
      const backup = openingEnrichmentStore.getFileMeta(fileId)?.annotatedPgnBackup;
      if (backup) {
        const recovered = recoverAnnotationsFromBackup(text, backup);
        if (recovered.recovered) text = recovered.pgnText.trim();
      }
    } catch {
      // Recovery is best-effort.
    }

    const previousPgn = file.pgnText;
    const chessChanged = isChessContentChange(previousPgn, text);
    if (chessChanged) {
      const reconciled = reconcileAnnotationsAfterChessEdit(previousPgn, text);
      text = reconciled.pgnText.trim();
    }

    const previousFile = { ...file };
    const mutationAt = nowIso();
    file.pgnText = text;
    file.importedAt = mutationAt;
    file.updatedAt = mutationAt;
    file.summary = summariseParse(text);
    if (filename) file.filename = normaliseFilename(filename);

    const folder = this.snapshot!.folders.find((f) => f.id === file.folderId);
    const previousUpdatedAt = folder?.updatedAt;
    if (folder) folder.updatedAt = mutationAt;

    invalidateFolderRepertoireCache(file.folderId);
    invalidateTrainingPathsCache(previousPgn);
    invalidateTrainingPathsCache(text);
    try { await this.persist(); }
    catch (error) {
      if (file.pgnText === text && file.importedAt === mutationAt) Object.assign(file, previousFile);
      if (folder && folder.updatedAt === mutationAt && previousUpdatedAt) folder.updatedAt = previousUpdatedAt;
      invalidateFolderRepertoireCache(file.folderId);
      invalidateTrainingPathsCache(previousPgn);
      invalidateTrainingPathsCache(text);
      throw error;
    }
    try {
      if (chessChanged) {
        const identity = openingChessIdentityFromPgn(file.pgnText, folder?.side ?? null);
        const rev = await openingEnrichmentStore.bumpContentRevision(
          file.id,
          identity?.fingerprint,
        );
        await openingMasteryStore.retireFileMastery(file.id, { contentRevision: rev });
      } else if (pgnHasPersonalAnnotations(file.pgnText)) {
        await openingEnrichmentStore.setAnnotatedPgnBackup(file.id, file.pgnText);
      }
    } catch {
      // Enrichment / mastery sidecars are best-effort after repertoire persist.
    }
    void scheduleImportedPgnComments(file.pgnText, 'repertoire', file.id);
    return file;
  }

  /**
   * Enable/disable a PGN for training without deleting it.
   * When `syncLineActivations` (default true for Manage toggles), enabling
   * activates every current path; disabling clears line activations for the
   * file (history/knowledge elsewhere untouched). Pass `syncLineActivations:
   * false` only for gate-only updates (prefer `ensureReviewGatesForFile`).
   */
  async setFileEnabled(
    fileId: string,
    enabled: boolean,
    options?: { syncLineActivations?: boolean },
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    await this.migrateReviewLineActivation();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    file.enabled = enabled;
    const folder = this.snapshot!.folders.find((f) => f.id === file.folderId);
    if (folder) folder.updatedAt = nowIso();
    invalidateFolderRepertoireCache(file.folderId);
    await this.persist();
    const syncLines = options?.syncLineActivations !== false;
    if (syncLines) {
      await openingReviewLineActivationStore.setFilesLinesActivated([file], enabled);
    }
    return file;
  }

  /**
   * Pin / unpin a PGN (Learning favorite).
   * 0.0.8 source of truth: openingEnrichments.favorite; `priority` is the mirror
   * for Learning UI and 0.0.7 visibility. Does not affect Review.
   */
  async setFilePriority(fileId: string, priority: boolean): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    // Write sidecar first so an explicit favorite=false cannot be resurrected
    // by a later priority=true seed from a 0.0.7 client.
    try {
      await openingEnrichmentStore.setFavorite(fileId, priority);
    } catch {
      // continue — still persist repertoire mirror
    }
    file.priority = priority;
    const folder = this.snapshot!.folders.find((f) => f.id === file.folderId);
    if (folder) folder.updatedAt = nowIso();
    await this.persist();
    return file;
  }

  /** Remove one PGN file without deleting its parent folder. */
  async deletePgn(fileId: string): Promise<void> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) return;

    this.snapshot!.files = this.snapshot!.files.filter((f) => f.id !== fileId);
    this.snapshot!.syncDeletedIds = [
      ...new Set([...(this.snapshot!.syncDeletedIds ?? []), fileId]),
    ];
    const folder = this.snapshot!.folders.find((f) => f.id === file.folderId);
    if (folder) folder.updatedAt = nowIso();
    invalidateFolderRepertoireCache(file.folderId);
    invalidateTrainingPathsCache(file.pgnText);
    await this.persist();
    await openingMasteryStore.pruneFile(fileId);
    try {
      await openingEnrichmentStore.pruneFile(fileId);
    } catch {
      // Enrichment tombstone is best-effort.
    }
    try {
      await openingFolderSheetStore.markMissingFiles([fileId]);
    } catch {
      // Sheet link soft-break is best-effort; positions stay.
    }
    try {
      await openingReviewLineActivationStore.pruneFileIds([fileId]);
    } catch {
      // Line-activation prune is best-effort.
    }
    await prunePgnCommentFile('repertoire', fileId);
  }

  /** Rename display name only (AnyChess UI) — does not touch disk filename. */
  async renamePgnDisplayName(fileId: string, displayName: string): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const trimmed = displayName.trim();
    if (!trimmed) throw new Error(tMsg('errors.folderEmptyName'));
    file.displayName = trimmed;
    const folder = this.snapshot!.folders.find((f) => f.id === file.folderId);
    if (folder) folder.updatedAt = nowIso();
    await this.persist();
    return file;
  }

  /** Move a PGN into another openings folder (same content, one folder membership). */
  async movePgn(fileId: string, targetFolderId: string): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const target = this.snapshot!.folders.find((f) => f.id === targetFolderId);
    if (!target) throw new Error(tMsg('errors.folderNotFound'));
    if (file.folderId === targetFolderId) return file;

    this.placeFileInFolder(file, targetFolderId);
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();
    return file;
  }

  /** Move several studies into one folder. Each study keeps its id and PGN. */
  async movePgns(fileIds: readonly string[], targetFolderId: string): Promise<StoredPgnFile[]> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const target = this.snapshot!.folders.find((f) => f.id === targetFolderId);
    if (!target) throw new Error(tMsg('errors.folderNotFound'));
    const moved: StoredPgnFile[] = [];
    for (const fileId of fileIds) {
      const file = this.snapshot!.files.find((f) => f.id === fileId);
      if (!file) throw new Error(tMsg('errors.pgnNotFound'));
      this.placeFileInFolder(file, targetFolderId);
      moved.push(file);
    }
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();
    return moved;
  }

  /**
   * Move a folder under `parentId` (`null` = root of `side`, or of its current side).
   * Descendants keep their relative places and follow the new side.
   */
  async moveFolder(
    folderId: string,
    parentId: string | null,
    side?: RepertoireSide,
  ): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const folder = this.snapshot!.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(folder) || isUnfiledTreeFolder(folder)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const parent = parentId
      ? this.snapshot!.folders.find((f) => f.id === parentId) ?? null
      : null;
    if (parentId && !parent) throw new Error(tMsg('errors.folderParentMissing'));
    if (parent && isUnfiledOpeningFolder(parent)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    if (!canMoveOpeningFolder(this.snapshot!.folders, folderId, parentId)) {
      throw new Error(tMsg('errors.folderCycle'));
    }
    const nextSide = parent && hasAssignedRepertoireSide(parent.side)
      ? parent.side
      : side && hasAssignedRepertoireSide(side)
        ? side
        : folder.side;
    const nextParentId = parent?.id ?? null;
    if ((folder.parentId ?? null) === nextParentId && folder.side === nextSide) {
      return folder;
    }
    if (
      siblingFolderNameTaken(this.snapshot!.folders, {
        id: folder.id,
        name: folder.name,
        parentId: nextParentId,
        side: nextSide,
        systemKey: folder.systemKey,
      })
    ) {
      throw new Error(tMsg('errors.folderExists', { name: folder.name }));
    }
    folder.parentId = nextParentId;
    const siblings = siblingFoldersAtParent(
      this.snapshot!.folders.filter((f) => f.id !== folder.id),
      nextParentId,
      nextSide,
    );
    folder.sortIndex = nextSiblingSortIndex(siblings);
    if (hasAssignedRepertoireSide(nextSide)) this.applySideToSubtree(folder.id, nextSide);
    else folder.updatedAt = nowIso();
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.persist();
    return folder;
  }

  /**
   * Reorder a folder among its siblings. Persists contiguous sortIndex values.
   * Direction is relative to the current manual ordering.
   */
  async reorderFolder(
    folderId: string,
    direction: 'up' | 'down',
  ): Promise<RepertoireFolder> {
    await this.ensureLoaded();
    const folder = this.getFolder(folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    const parentId = folder.parentId ?? null;
    const siblings = sortFolders(
      siblingFoldersAtParent(this.snapshot!.folders, parentId, folder.side),
      'manual',
    );
    const from = siblings.findIndex((f) => f.id === folderId);
    if (from < 0) return folder;
    const to = direction === 'up' ? from - 1 : from + 1;
    return this.reorderFolderToIndex(folderId, to);
  }

  /** Drag-and-drop / absolute reorder among siblings (manual sortIndex). */
  async reorderFolderToIndex(
    folderId: string,
    toIndex: number,
  ): Promise<RepertoireFolder> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const previous = this.snapshot!;
    const next = structuredClone(previous);
    const folder = next.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(tMsg('errors.folderNotFound'));
    if (isUnfiledOpeningFolder(folder)) {
      throw new Error(tMsg('errors.systemFolderProtected'));
    }
    const parentId = folder.parentId ?? null;
    const siblings = sortFolders(
      siblingFoldersAtParent(next.folders, parentId, folder.side),
      'manual',
    );
    const from = siblings.findIndex((f) => f.id === folderId);
    if (from < 0) return this.getFolder(folderId)!;
    const clamped = Math.max(0, Math.min(toIndex, siblings.length - 1));
    if (from === clamped) return this.getFolder(folderId)!;
    const ordered = moveItemInOrderedList(siblings, from, clamped);
    reindexSortOrder(ordered);
    const stamp = nowIso();
    const byId = new Map(next.folders.map((f) => [f.id, f]));
    for (const item of ordered) {
      const live = byId.get(item.id);
      if (live) {
        live.sortIndex = item.sortIndex;
        live.updatedAt = stamp;
      }
    }
    await this.commitSnapshot(next, previous);
    return this.getFolder(folderId)!;
  }

  /** Reorder a study among files in the same folder. */
  async reorderPgn(
    fileId: string,
    direction: 'up' | 'down',
  ): Promise<StoredPgnFile> {
    await this.ensureLoaded();
    const file = this.getFile(fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const siblings = sortFiles(
      this.snapshot!.files.filter((f) => f.folderId === file.folderId),
      'manual',
    );
    const from = siblings.findIndex((f) => f.id === fileId);
    if (from < 0) return file;
    const to = direction === 'up' ? from - 1 : from + 1;
    return this.reorderPgnToIndex(fileId, to);
  }

  async reorderPgnToIndex(fileId: string, toIndex: number): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const previous = this.snapshot!;
    const next = structuredClone(previous);
    const file = next.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const siblings = sortFiles(
      next.files.filter((f) => f.folderId === file.folderId),
      'manual',
    );
    const from = siblings.findIndex((f) => f.id === fileId);
    if (from < 0) return this.getFile(fileId)!;
    const clamped = Math.max(0, Math.min(toIndex, siblings.length - 1));
    if (from === clamped) return this.getFile(fileId)!;
    const ordered = moveItemInOrderedList(siblings, from, clamped);
    reindexSortOrder(ordered);
    const stamp = nowIso();
    const byId = new Map(next.files.map((f) => [f.id, f]));
    for (const item of ordered) {
      const live = byId.get(item.id);
      if (live) {
        live.sortIndex = item.sortIndex;
        live.updatedAt = stamp;
      }
    }
    const folder = next.folders.find((f) => f.id === file.folderId);
    if (folder) folder.updatedAt = stamp;
    await this.commitSnapshot(next, previous);
    return this.getFile(fileId)!;
  }

  /**
   * Move several folders under one parent via the atomic selection planner.
   */
  async moveFolders(
    folderIds: readonly string[],
    parentId: string | null,
    side?: RepertoireSide,
  ): Promise<RepertoireFolder[]> {
    await this.ensureLoaded();
    let target: OpeningSelectionMoveTarget;
    if (parentId == null) {
      const sample = this.snapshot!.folders.find((f) => folderIds.includes(f.id));
      const rootSide =
        side && hasAssignedRepertoireSide(side)
          ? side
          : sample && hasAssignedRepertoireSide(sample.side)
            ? sample.side
            : null;
      if (!rootSide) throw new Error(tMsg('errors.folderNotFound'));
      target = { kind: 'root', side: rootSide };
    } else {
      target = { kind: 'folder', folderId: parentId };
    }
    await this.moveSelection(folderIds, [], target);
    return folderIds
      .map((id) => this.getFolder(id))
      .filter((f): f is RepertoireFolder => f != null);
  }

  /**
   * Atomic multi-select move: validate + compute full next snapshot, then one write.
   * Persistence failure restores the previous in-memory library.
   */
  async moveSelection(
    folderIds: readonly string[],
    fileIds: readonly string[],
    target: OpeningSelectionMoveTarget,
  ): Promise<RepertoireStoreSnapshot> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const previous = structuredClone(this.snapshot!);
    const planned = planOpeningSelectionMove(
      this.snapshot!,
      folderIds,
      fileIds,
      target,
    );
    if (!planned.ok) throw new Error(planned.error);
    invalidateFolderRepertoireCache();
    invalidateTrainingPathsCache();
    await this.commitSnapshot(planned.snapshot, previous);
    return this.snapshot!;
  }

  /**
   * Copy PGN content into another folder (same source may live in several folders).
   * Used by Bibliothèque → Ouvertures and multi-folder presence.
   */
  async copyPgnToFolder(
    fileId: string,
    targetFolderId: string,
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    return this.importPgn(
      targetFolderId,
      file.filename,
      file.pgnText,
      file.displayName,
    );
  }

  /**
   * Duplicate a study as an independent line (new id). Copies PGN + tags;
   * does not copy mastery, priority/favorite, or review history.
   */
  async duplicateOpening(
    fileId: string,
    options?: {
      displayName?: string;
      folderId?: string;
      /** Copy tags from enrichment sidecar (default true). */
      copyTags?: boolean;
    },
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const targetFolderId = options?.folderId ?? file.folderId;
    const name =
      options?.displayName?.trim() ||
      `${file.displayName?.trim() || file.filename.replace(/\.pgn$/i, '')} (copie)`;
    const created = await this.importPgn(
      targetFolderId,
      file.filename,
      file.pgnText,
      name,
    );
    // Never inherit favorite / priority.
    created.priority = false;
    await this.persist();
    if (options?.copyTags !== false) {
      try {
        const tags = openingEnrichmentStore.tagIdsForFile(fileId);
        if (tags.length) await openingEnrichmentStore.setFileTags(created.id, tags);
        await openingEnrichmentStore.setFavorite(created.id, false);
        const folder = this.snapshot!.folders.find((f) => f.id === created.folderId);
        const identity = openingChessIdentityFromPgn(created.pgnText, folder?.side ?? null);
        if (identity) {
          await openingEnrichmentStore.setContentFingerprint(created.id, identity.fingerprint);
        }
      } catch {
        // Enrichment is optional for the duplicate to succeed.
      }
    }
    return created;
  }

  /**
   * Create a new independent line from the first `plyCount` half-moves of a study
   * (0 = start position only). Original file is never modified. No mastery copied.
   */
  async createVariantFromPly(
    fileId: string,
    plyCount: number,
    options?: { displayName?: string; folderId?: string },
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const variant = createVariantPgnFromPly(file.pgnText, plyCount, {
      displayName: options?.displayName,
    });
    return this.persistCreatedVariant(file, variant.pgnText, options);
  }

  /**
   * Create a new independent line from an explicit SAN path (any branch).
   * Preserves prefix annotations when the path can be walked in the source PGN.
   */
  async createVariantFromPathSans(
    fileId: string,
    pathSans: readonly string[],
    options?: { displayName?: string; folderId?: string; plyCount?: number },
  ): Promise<StoredPgnFile> {
    assertPersonalPgnWrite();
    await this.ensureLoaded();
    const file = this.snapshot!.files.find((f) => f.id === fileId);
    if (!file) throw new Error(tMsg('errors.pgnNotFound'));
    const variant = createVariantPgnFromPathSans(file.pgnText, pathSans, {
      displayName: options?.displayName,
      plyCount: options?.plyCount,
    });
    return this.persistCreatedVariant(file, variant.pgnText, options);
  }

  private async persistCreatedVariant(
    file: StoredPgnFile,
    pgnText: string,
    options?: { displayName?: string; folderId?: string },
  ): Promise<StoredPgnFile> {
    const targetFolderId = options?.folderId ?? file.folderId;
    const name =
      options?.displayName?.trim() ||
      `${file.displayName?.trim() || file.filename.replace(/\.pgn$/i, '')} (variante)`;
    const created = await this.importPgn(
      targetFolderId,
      file.filename,
      pgnText,
      name,
    );
    created.priority = false;
    await this.persist();
    try {
      await openingEnrichmentStore.setFavorite(created.id, false);
      const folder = this.snapshot!.folders.find((f) => f.id === created.folderId);
      const identity = openingChessIdentityFromPgn(created.pgnText, folder?.side ?? null);
      if (identity) {
        await openingEnrichmentStore.setContentFingerprint(created.id, identity.fingerprint);
      }
    } catch {
      // optional
    }
    return created;
  }

  /** Folder side map for duplicate detection / filters. */
  folderSideById(): Map<string, RepertoireSide | null> {
    const map = new Map<string, RepertoireSide | null>();
    if (!this.snapshot) return map;
    for (const folder of this.snapshot.folders) {
      map.set(
        folder.id,
        folder.side === 'white' || folder.side === 'black' ? folder.side : null,
      );
    }
    return map;
  }

  // ── Merged repertoire tree ────────────────────────────────────────────────

  private scopedFolderFiles(
    folderId: string,
    fileId?: string,
    gameIndex?: number,
  ): StoredPgnFile[] {
    return this.getFilesInSubtree(folderId)
      .filter((f) => f.enabled !== false && (!fileId || f.id === fileId))
      .map((file) => {
        if (!fileId || gameIndex === undefined) return file;
        const entry = indexPgnGamesLight(file.pgnText).entries.find(
          (e) => e.index === gameIndex,
        );
        return { ...file, pgnText: entry ? extractPgnSlice(file.pgnText, entry) : '' };
      });
  }

  /**
   * Merge every PGN in a folder into one position-keyed repertoire tree.
   * Duplicate moves from the same position are de-duplicated by buildRepertoire;
   * transpositions are matched by position key (not move order).
   */
  async buildFolderRepertoire(folderId: string, fileId?: string, gameIndex?: number): Promise<{
    repertoire: ParsedRepertoire;
    fileCount: number;
    issues: RepertoireIssue[];
  }> {
    await this.ensureLoaded();
    const files = this.scopedFolderFiles(folderId, fileId, gameIndex);
    if (files.length === 0) {
      return {
        repertoire: {
          index: new Map(),
          headers: [],
          errors: [],
          warnings: [],
          branchCount: 0,
          positionCount: 0,
        },
        fileCount: 0,
        issues: [{ message: 'Aucun fichier PGN actif dans ce dossier.' }],
      };
    }

    const fingerprints = files.map(
      (f) => `${f.id}:${f.importedAt}:${f.pgnText.length}:${f.summary.positionCount}`,
    );
    const cacheKey = makeFolderRepertoireCacheKey(folderId, [`scope:${fileId ?? "all"}:${gameIndex ?? "all"}`, ...fingerprints]);
    const cached = getFolderRepertoireCache(cacheKey);
    if (cached) {
      repertoireCacheDevLog('HIT', `${folderId} (${cached.buildMs}ms cached)`);
      return {
        repertoire: cached.repertoire,
        fileCount: cached.fileCount,
        issues: cached.issues,
      };
    }

    const t0 =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const combined = combineFolderPgnTexts(files);
    const repertoire = buildRepertoire(combined);

    const issues: RepertoireIssue[] = [];
    for (const file of files) {
      for (const err of file.summary.errors) {
        issues.push({
          ...err,
          message: `[${file.filename}] ${err.message}`,
        });
      }
    }
    for (const err of repertoire.errors) {
      if (!issues.some((i) => i.message.includes(err.message) && i.context === err.context)) {
        issues.push(err);
      }
    }

    const t1 =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const buildMs = Math.round(t1 - t0);
    repertoireCacheDevLog('MISS', `Build repertoire: ${buildMs} ms`);
    setFolderRepertoireCache({
      key: cacheKey,
      repertoire,
      fileCount: files.length,
      issues,
      builtAt: Date.now(),
      buildMs,
    });

    return { repertoire, fileCount: files.length, issues };
  }

  /**
   * Combined source PGN of enabled files in a folder (same text used to build
   * the repertoire tree). Optional `fileId` / `gameIndex` match the scoped
   * repertoire used during training so analyzer comments stay on that branch.
   */
  getFolderCombinedPgn(folderId: string, fileId?: string, gameIndex?: number): string {
    if (!this.snapshot) return '';
    return combineFolderPgnTexts(this.scopedFolderFiles(folderId, fileId, gameIndex));
  }
}

/** Shared singleton for the app. */
const historicalRepertoireService = new RepertoireService();
export const repertoireService: RepertoireService = privateStoreFacade(
  historicalRepertoireService,
  'repertoire',
);

