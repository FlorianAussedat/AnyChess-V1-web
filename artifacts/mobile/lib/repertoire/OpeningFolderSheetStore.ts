/**
 * Persistence + CRUD for pedagogical folder sheets (sidecar document).
 */
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import { tMsg } from '@/lib/i18n';
import {
  blockIdentityFingerprint,
  deepCloneFolderSheet,
  emptyFolderSheet,
  emptyOpeningFolderSheets,
  folderSheetTombstone,
  markBrokenFileLinks,
  moveItem,
  pruneFolderSheet,
  remapFolderSheetFileIds,
  validateOpeningFolderSheets,
  type FolderSheet,
  type FolderSheetBlock,
  type FolderSheetLink,
  type FolderSheetPosition,
  type FolderSheetReference,
  type FolderSheetSection,
  type FolderSheetSectionKind,
  type FolderSheetSourceKind,
  type OpeningFolderSheetsSnapshot,
} from './openingFolderSheet.ts';

const KEY = StorageKeys.openingFolderSheets.key;

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export type AddFolderSheetBlockInput = {
  text: string;
  source?: FolderSheetSourceKind;
  sourceLabel?: string;
  link?: FolderSheetLink;
  position?: FolderSheetPosition;
  reference?: FolderSheetReference;
  /** Skip when fingerprint already present on the sheet (default true). */
  dedupe?: boolean;
};

export class OpeningFolderSheetStore {
  private snapshot: OpeningFolderSheetsSnapshot | null = null;
  private loadedScope = 0;
  private loadPromise: Promise<OpeningFolderSheetsSnapshot> | null = null;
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

  async ensureLoaded(): Promise<OpeningFolderSheetsSnapshot> {
    if (this.snapshot && privateCacheMatches(this.loadedScope)) return this.snapshot;
    this.snapshot = null;
    if (!this.loadPromise || !privateCacheMatches(this.loadedScope)) {
      const scope = privateDataScope();
      this.loadPromise = loadStoredJson(
        this.storage,
        KEY,
        emptyOpeningFolderSheets(),
        validateOpeningFolderSheets,
      ).then(async (loaded) => {
        if (!privateCacheMatches(scope)) {
          this.loadPromise = null;
          return this.ensureLoaded();
        }
        let snap = loaded.value;
        let changed = false;
        const sheets: Record<string, FolderSheet> = {};
        for (const [id, sheet] of Object.entries(snap.sheets)) {
          const pruned = pruneFolderSheet(sheet);
          sheets[id] = pruned.sheet;
          if (pruned.changed) changed = true;
        }
        snap = { ...snap, sheets };
        this.snapshot = snap;
        this.loadedScope = scope;
        this.loadPromise = null;
        if (changed) await this.persist();
        return this.snapshot!;
      });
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

  getSheet(folderId: string): FolderSheet | null {
    return this.snapshot?.sheets[folderId] ?? null;
  }

  hasSheet(folderId: string): boolean {
    return Boolean(this.snapshot?.sheets[folderId]);
  }

  private touchSheet(folderId: string): FolderSheet {
    const stamp = nowIso();
    let sheet = this.snapshot!.sheets[folderId];
    if (!sheet) {
      sheet = emptyFolderSheet(folderId, stamp);
      this.snapshot!.sheets[folderId] = sheet;
    }
    sheet.updatedAt = stamp;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== folderSheetTombstone(folderId),
    );
    return sheet;
  }

  async ensureSheet(folderId: string): Promise<FolderSheet> {
    await this.ensureLoaded();
    if (!folderId) throw new Error(tMsg('openings.folderIdMissing'));
    if (this.snapshot!.sheets[folderId]) return this.snapshot!.sheets[folderId]!;
    const sheet = this.touchSheet(folderId);
    await this.persist();
    return sheet;
  }

  async deleteSheet(folderId: string): Promise<void> {
    await this.pruneFolder(folderId);
  }

  async addSection(
    folderId: string,
    kind: FolderSheetSectionKind = 'custom',
    title?: string,
  ): Promise<FolderSheetSection> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const section: FolderSheetSection = {
      id: newId('sec'),
      kind,
      blockIds: [],
      ...(kind === 'custom' ? { title: (title ?? '').trim() } : title ? { title: title.trim() } : {}),
    };
    sheet.sections = [...sheet.sections, section];
    await this.persist();
    return section;
  }

  async renameSection(
    folderId: string,
    sectionId: string,
    title: string,
  ): Promise<FolderSheetSection> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const section = sheet.sections.find((s) => s.id === sectionId);
    if (!section) throw new Error(tMsg('openings.folderSheetSectionMissing'));
    section.title = title.trim();
    await this.persist();
    return section;
  }

  async removeSection(folderId: string, sectionId: string): Promise<void> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const section = sheet.sections.find((s) => s.id === sectionId);
    if (!section) return;
    for (const blockId of section.blockIds) {
      delete sheet.blocks[blockId];
    }
    sheet.sections = sheet.sections.filter((s) => s.id !== sectionId);
    await this.persist();
  }

  async reorderSections(folderId: string, from: number, to: number): Promise<void> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    sheet.sections = moveItem(sheet.sections, from, to);
    await this.persist();
  }

  private insertBlock(
    sheet: FolderSheet,
    sectionId: string,
    input: AddFolderSheetBlockInput,
  ): FolderSheetBlock | null {
    const section = sheet.sections.find((s) => s.id === sectionId);
    if (!section) throw new Error(tMsg('openings.folderSheetSectionMissing'));
    const fingerprint = blockIdentityFingerprint({
      text: input.text,
      positionFen: input.position?.fen,
      link: input.link,
      reference: input.reference,
    });
    if (input.dedupe !== false) {
      const exists = Object.values(sheet.blocks).some(
        (b) =>
          b.fingerprint === fingerprint ||
          blockIdentityFingerprint({
            text: b.text,
            positionFen: b.position?.fen,
            link: b.link,
            reference: b.reference,
          }) === fingerprint,
      );
      if (exists) return null;
    }
    const stamp = nowIso();
    const block: FolderSheetBlock = {
      id: newId('blk'),
      text: input.text,
      fingerprint,
      source: input.source ?? 'manual',
      sourceLabel: input.sourceLabel,
      link: input.link,
      position: input.position,
      reference: input.reference,
      createdAt: stamp,
      updatedAt: stamp,
    };
    sheet.blocks[block.id] = block;
    section.blockIds = [...section.blockIds, block.id];
    sheet.updatedAt = stamp;
    return block;
  }

  async addBlock(
    folderId: string,
    sectionId: string,
    input: AddFolderSheetBlockInput,
  ): Promise<FolderSheetBlock | null> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const block = this.insertBlock(sheet, sectionId, input);
    if (block) await this.persist();
    return block;
  }

  /** Single persist for bulk import (avoids N sidecar rewrites). */
  async addBlocks(
    folderId: string,
    sectionId: string,
    inputs: readonly AddFolderSheetBlockInput[],
  ): Promise<{ added: number; skipped: number }> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    let added = 0;
    let skipped = 0;
    for (const input of inputs) {
      const block = this.insertBlock(sheet, sectionId, input);
      if (block) added += 1;
      else skipped += 1;
    }
    if (added > 0) await this.persist();
    return { added, skipped };
  }

  async updateBlock(
    folderId: string,
    blockId: string,
    patch: {
      text?: string;
      link?: FolderSheetLink | null;
      position?: FolderSheetPosition | null;
      reference?: FolderSheetReference | null;
      sourceLabel?: string | null;
    },
  ): Promise<FolderSheetBlock> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const block = sheet.blocks[blockId];
    if (!block) throw new Error(tMsg('openings.folderSheetBlockMissing'));
    if (typeof patch.text === 'string') {
      block.text = patch.text;
    }
    if (patch.link === null) block.link = undefined;
    else if (patch.link) block.link = patch.link;
    if (patch.position === null) block.position = undefined;
    else if (patch.position) block.position = patch.position;
    if (patch.reference === null) block.reference = undefined;
    else if (patch.reference) block.reference = patch.reference;
    if (patch.sourceLabel === null) block.sourceLabel = undefined;
    else if (typeof patch.sourceLabel === 'string') block.sourceLabel = patch.sourceLabel;
    block.fingerprint = blockIdentityFingerprint({
      text: block.text,
      positionFen: block.position?.fen,
      link: block.link,
      reference: block.reference,
    });
    block.updatedAt = nowIso();
    sheet.updatedAt = block.updatedAt;
    await this.persist();
    return block;
  }

  async removeBlock(folderId: string, blockId: string): Promise<void> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    if (!sheet.blocks[blockId]) return;
    delete sheet.blocks[blockId];
    sheet.sections = sheet.sections.map((sec) => ({
      ...sec,
      blockIds: sec.blockIds.filter((id) => id !== blockId),
    }));
    sheet.updatedAt = nowIso();
    await this.persist();
  }

  async reorderBlocks(
    folderId: string,
    sectionId: string,
    from: number,
    to: number,
  ): Promise<void> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const section = sheet.sections.find((s) => s.id === sectionId);
    if (!section) throw new Error(tMsg('openings.folderSheetSectionMissing'));
    section.blockIds = moveItem(section.blockIds, from, to);
    sheet.updatedAt = nowIso();
    await this.persist();
  }

  async moveBlockToSection(
    folderId: string,
    blockId: string,
    toSectionId: string,
    toIndex?: number,
  ): Promise<void> {
    await this.ensureLoaded();
    const sheet = this.touchSheet(folderId);
    const target = sheet.sections.find((s) => s.id === toSectionId);
    if (!target) throw new Error(tMsg('openings.folderSheetSectionMissing'));
    if (!sheet.blocks[blockId]) throw new Error(tMsg('openings.folderSheetBlockMissing'));
    sheet.sections = sheet.sections.map((sec) => ({
      ...sec,
      blockIds: sec.blockIds.filter((id) => id !== blockId),
    }));
    const dest = sheet.sections.find((s) => s.id === toSectionId)!;
    const idx =
      toIndex == null ? dest.blockIds.length : Math.max(0, Math.min(toIndex, dest.blockIds.length));
    dest.blockIds = [...dest.blockIds.slice(0, idx), blockId, ...dest.blockIds.slice(idx)];
    sheet.updatedAt = nowIso();
    await this.persist();
  }

  /**
   * Copy sheet content onto another folder id (folder duplication).
   * Optional fileIdMap remaps repertoire PGN links to duplicated files.
   */
  async cloneSheetToFolder(
    sourceFolderId: string,
    targetFolderId: string,
    fileIdMap?: ReadonlyMap<string, string>,
  ): Promise<FolderSheet | null> {
    await this.ensureLoaded();
    const source = this.snapshot!.sheets[sourceFolderId];
    if (!source) return null;
    let cloned = deepCloneFolderSheet(source, targetFolderId);
    if (fileIdMap?.size) cloned = remapFolderSheetFileIds(cloned, fileIdMap);
    this.snapshot!.sheets[targetFolderId] = cloned;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== folderSheetTombstone(targetFolderId),
    );
    await this.persist();
    return cloned;
  }

  /** Tombstone several folder sheets in one persist (recursive delete). */
  async pruneFolders(folderIds: readonly string[]): Promise<void> {
    if (!folderIds.length) return;
    await this.ensureLoaded();
    const deleted = new Set(this.snapshot!.syncDeletedIds ?? []);
    for (const folderId of folderIds) {
      if (this.snapshot!.sheets[folderId]) delete this.snapshot!.sheets[folderId];
      deleted.add(folderSheetTombstone(folderId));
    }
    this.snapshot!.syncDeletedIds = [...deleted];
    await this.persist();
  }

  /** After PGN file deletions, mark broken source links without dropping positions. */
  async markMissingFiles(missingFileIds: readonly string[]): Promise<void> {
    if (!missingFileIds.length) return;
    await this.ensureLoaded();
    const missing = new Set(missingFileIds);
    let changed = false;
    for (const [folderId, sheet] of Object.entries(this.snapshot!.sheets)) {
      const next = markBrokenFileLinks(sheet, missing);
      if (next !== sheet) {
        this.snapshot!.sheets[folderId] = next;
        changed = true;
      }
    }
    if (changed) await this.persist();
  }

  async replaceSheet(folderId: string, next: FolderSheet): Promise<FolderSheet> {
    await this.ensureLoaded();
    if (next.folderId !== folderId) {
      throw new Error(tMsg('openings.folderSheetFolderMismatch'));
    }
    const pruned = pruneFolderSheet({ ...next, updatedAt: nowIso() });
    this.snapshot!.sheets[folderId] = pruned.sheet;
    this.snapshot!.syncDeletedIds = (this.snapshot!.syncDeletedIds ?? []).filter(
      (id) => id !== folderSheetTombstone(folderId),
    );
    await this.persist();
    return pruned.sheet;
  }

  async pruneFolder(folderId: string): Promise<void> {
    await this.ensureLoaded();
    if (this.snapshot!.sheets[folderId]) {
      delete this.snapshot!.sheets[folderId];
    }
    this.snapshot!.syncDeletedIds = [
      ...new Set([...(this.snapshot!.syncDeletedIds ?? []), folderSheetTombstone(folderId)]),
    ];
    await this.persist();
  }
}

const historicalOpeningFolderSheetStore = new OpeningFolderSheetStore();
export const openingFolderSheetStore: OpeningFolderSheetStore = privateStoreFacade(
  historicalOpeningFolderSheetStore,
  'openingFolderSheet',
);
