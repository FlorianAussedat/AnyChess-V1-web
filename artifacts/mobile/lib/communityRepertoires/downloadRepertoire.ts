/**
 * Download a community publication into an independent personal copy.
 * Supports partial updates: never silently overwrites personal files.
 * New ids, remapped sheets, lines stay inactive (lot 03).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../repertoire/RepertoireService.ts';
import { OpeningFolderSheetStore } from '../repertoire/OpeningFolderSheetStore.ts';
import type { FolderSheet } from '../repertoire/openingFolderSheet.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import { appendDownloadProvenance } from './provenance.ts';
import { enqueuePendingDownloadCount } from './downloadCounterRetry.ts';
import { buildPublicationFingerprints } from './contentDiff.ts';
import type { CommunityPublication, CommunityRemote } from './types.ts';

export type DownloadCommunityResult =
  | {
      ok: true;
      localRootFolderId: string;
      fileIds: string[];
      countedDownload: boolean;
      downloadCount: number;
      importedContentIds: string[];
      pendingCountRetry: boolean;
    }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'publication-missing'
        | 'remote-unavailable'
        | 'import-failed'
        | 'nothing-selected'
        | 'integrity-mismatch'
        | 'error';
      detail?: string;
    };

function contentIdForFile(fileId: string): string {
  return `file:${fileId}`;
}
function contentIdForFolder(folderId: string): string {
  return `folder:${folderId}`;
}
function contentIdForSheet(folderId: string): string {
  return `sheet:${folderId}`;
}

export async function verifyPublicationIntegrity(
  publication: CommunityPublication,
): Promise<boolean> {
  const serialized = JSON.stringify(publication.content);
  const digest = await sha256Hex(serialized);
  return digest === publication.contentSha256;
}

export async function downloadCommunityRepertoire(input: {
  userId: string | null | undefined;
  publicationId: string;
  remote: CommunityRemote | null | undefined;
  storage?: KeyValueStorage;
  /** Optional preloaded publication (preview → download). */
  publication?: CommunityPublication | null;
  /** Import under this parent folder id (optional). */
  parentFolderId?: string | null;
  /**
   * Content ids to import (`file:…`, `folder:…`, `sheet:…`).
   * When omitted, imports the full publication tree (first download).
   * Modified author files always create an additional personal copy.
   */
  selectedContentIds?: string[] | null;
  /** Skip integrity check only in controlled tests. */
  skipIntegrityCheck?: boolean;
}): Promise<DownloadCommunityResult> {
  if (!input.userId) return { ok: false, reason: 'not-signed-in' };
  if (!input.remote) return { ok: false, reason: 'remote-unavailable' };
  const storage = input.storage ?? defaultKeyValueStorage;

  const publication =
    input.publication ?? (await input.remote.getPublication(input.publicationId));
  if (!publication || publication.withdrawnAtIso) {
    return { ok: false, reason: 'publication-missing' };
  }

  if (!input.skipIntegrityCheck) {
    const ok = await verifyPublicationIntegrity(publication);
    if (!ok) return { ok: false, reason: 'integrity-mismatch' };
  }

  const fingerprints = await buildPublicationFingerprints(publication.content);
  const selected = input.selectedContentIds
    ? new Set(input.selectedContentIds)
    : null;

  if (selected && selected.size === 0) {
    return { ok: false, reason: 'nothing-selected' };
  }

  const wantsFolder = (id: string) =>
    !selected || selected.has(contentIdForFolder(id));
  const wantsFile = (id: string) => !selected || selected.has(contentIdForFile(id));
  const wantsSheet = (folderId: string) =>
    !selected || selected.has(contentIdForSheet(folderId));

  // Always include ancestor folders for selected files/sheets.
  const requiredFolders = new Set<string>();
  const content = publication.content;
  const folderById = new Map(content.folders.map((f) => [f.id, f]));

  const addAncestors = (folderId: string) => {
    let cur: string | null | undefined = folderId;
    let guard = 0;
    while (cur && guard++ < 64) {
      requiredFolders.add(cur);
      cur = folderById.get(cur)?.parentId ?? null;
    }
  };

  for (const folder of content.folders) {
    if (wantsFolder(folder.id)) addAncestors(folder.id);
  }
  for (const file of content.files) {
    if (wantsFile(file.id)) addAncestors(file.folderId);
  }
  for (const sheet of content.sheets) {
    if (wantsSheet(sheet.folderId)) addAncestors(sheet.folderId);
  }
  // Full download always needs the root.
  if (!selected) addAncestors(content.rootFolderId);

  const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
  const sheetStore = new OpeningFolderSheetStore(storage);
  await svc.ensureLoaded();

  const folderIdMap = new Map<string, string>();
  const fileIdMap = new Map<string, string>();
  const orderedFolders = [...content.folders]
    .filter((f) => requiredFolders.has(f.id))
    .sort((a, b) => {
      const depth = (id: string, guard = 0): number => {
        if (guard > 64) return 0;
        const node = folderById.get(id);
        if (!node?.parentId) return 0;
        return 1 + depth(node.parentId, guard + 1);
      };
      return depth(a.id) - depth(b.id);
    });

  let localRootFolderId = '';
  const createdFileIds: string[] = [];
  const importedContentIds: string[] = [];
  const importedFingerprints: Record<string, string> = {};

  try {
    for (const folder of orderedFolders) {
      const parentMapped =
        folder.id === content.rootFolderId
          ? input.parentFolderId ?? null
          : folder.parentId
            ? folderIdMap.get(folder.parentId) ?? null
            : null;
      const baseName =
        folder.id === content.rootFolderId
          ? `${folder.name} · ${publication.publicAuthorName}`
          : folder.name;
      // Never overwrite an existing personal folder — pick a free sibling name.
      let name = baseName;
      let suffix = 2;
      while (
        svc
          .getFolders()
          .some(
            (f) =>
              (f.parentId ?? null) === (parentMapped ?? null) &&
              f.name === name &&
              (f.side === 'black' ? 'black' : 'white') === folder.side,
          )
      ) {
        name = `${baseName} (${suffix})`;
        suffix += 1;
        if (suffix > 50) break;
      }
      const created = await svc.createFolder(
        name,
        folder.side,
        true,
        parentMapped,
      );
      folderIdMap.set(folder.id, created.id);
      if (folder.id === content.rootFolderId) localRootFolderId = created.id;
      const key = contentIdForFolder(folder.id);
      importedContentIds.push(key);
      if (fingerprints[key]) importedFingerprints[key] = fingerprints[key]!;
    }

    // If root was not part of selection (partial under existing tree), use first created folder.
    if (!localRootFolderId && folderIdMap.size > 0) {
      localRootFolderId = [...folderIdMap.values()][0]!;
    }

    for (const file of content.files) {
      if (!wantsFile(file.id)) continue;
      const destFolderId = folderIdMap.get(file.folderId);
      if (!destFolderId) continue;
      // Always import as a new personal copy — never replace an existing file.
      const imported = await svc.importPgn(
        destFolderId,
        file.filename,
        file.pgnText,
        file.displayName,
      );
      // Lot 03: importPgn leaves enabled:false — do not activate.
      fileIdMap.set(file.id, imported.id);
      createdFileIds.push(imported.id);
      const key = contentIdForFile(file.id);
      importedContentIds.push(key);
      if (fingerprints[key]) importedFingerprints[key] = fingerprints[key]!;
    }

    await sheetStore.ensureLoaded();
    for (const node of content.sheets) {
      if (!wantsSheet(node.folderId)) continue;
      const destFolderId = folderIdMap.get(node.folderId);
      if (!destFolderId) continue;
      const raw = node.sheet as unknown as FolderSheet;
      const remappedBlocks: FolderSheet['blocks'] = {};
      for (const [blockId, block] of Object.entries(raw.blocks ?? {})) {
        const link = block.link;
        let nextLink = link;
        if (link?.fileId && fileIdMap.has(link.fileId)) {
          nextLink = { ...link, fileId: fileIdMap.get(link.fileId)! };
        } else if (link?.fileId && !fileIdMap.has(link.fileId)) {
          // Out-of-scope link left dangling intentionally rather than pointing at personal files.
          nextLink = undefined;
        }
        const reference = block.reference;
        let nextRef = reference;
        if (reference?.fileId && fileIdMap.has(reference.fileId)) {
          nextRef = { ...reference, fileId: fileIdMap.get(reference.fileId)! };
        } else if (reference?.kind === 'gameLibrary' || reference?.gameId) {
          nextRef = undefined;
        }
        remappedBlocks[blockId] = {
          ...block,
          link: nextLink,
          reference: nextRef,
        };
      }
      // Additional copy: if a sheet already exists, keep personal edits and store under
      // the newly created folder from this download (never overwrite).
      await sheetStore.replaceSheet(destFolderId, {
        ...raw,
        folderId: destFolderId,
        blocks: remappedBlocks,
        updatedAt: new Date().toISOString(),
      });
      const key = contentIdForSheet(node.folderId);
      importedContentIds.push(key);
      if (fingerprints[key]) importedFingerprints[key] = fingerprints[key]!;
    }
  } catch (e) {
    if (localRootFolderId) {
      try {
        await svc.deleteFolderSubtree(localRootFolderId);
      } catch {
        /* keep partial for recovery inspection */
      }
    }
    return {
      ok: false,
      reason: 'import-failed',
      detail: e instanceof Error ? e.message : String(e),
    };
  }

  if (importedContentIds.length === 0) {
    return { ok: false, reason: 'nothing-selected' };
  }

  let countedDownload = false;
  let downloadCount = publication.downloadCount;
  let pendingCountRetry = false;
  try {
    const recorded = await input.remote.recordDownload(
      input.userId,
      publication.id,
      publication.version,
    );
    countedDownload = recorded.counted;
    downloadCount = recorded.downloadCount;
  } catch {
    // Local copy succeeded — enqueue counter retry; do not roll back the import.
    pendingCountRetry = true;
    await enqueuePendingDownloadCount(
      {
        publicationId: publication.id,
        publicationVersion: publication.version,
        userId: input.userId,
      },
      storage,
    );
  }

  await appendDownloadProvenance(
    {
      publicationId: publication.id,
      title: publication.title,
      publicAuthorName: publication.publicAuthorName,
      entry: {
        id: `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        downloadedVersion: publication.version,
        downloadedAtIso: new Date().toISOString(),
        localRootFolderId,
        importedContentIds,
        itemFingerprints: importedFingerprints,
        contentSha256: publication.contentSha256,
      },
    },
    storage,
  );

  return {
    ok: true,
    localRootFolderId,
    fileIds: createdFileIds,
    countedDownload,
    downloadCount,
    importedContentIds,
    pendingCountRetry,
  };
}
