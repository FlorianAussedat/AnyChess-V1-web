/**
 * Download a community publication into an independent personal copy.
 * New ids, remapped sheets, lines stay inactive (lot 03), never silent overwrite.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../repertoire/RepertoireService.ts';
import { OpeningFolderSheetStore } from '../repertoire/OpeningFolderSheetStore.ts';
import type { FolderSheet } from '../repertoire/openingFolderSheet.ts';
import { upsertDownloadProvenance } from './provenance.ts';
import type { CommunityPublication, CommunityRemote } from './types.ts';

export type DownloadCommunityResult =
  | {
      ok: true;
      localRootFolderId: string;
      fileIds: string[];
      countedDownload: boolean;
      downloadCount: number;
    }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'publication-missing'
        | 'remote-unavailable'
        | 'import-failed'
        | 'error';
      detail?: string;
    };

function newLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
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
}): Promise<DownloadCommunityResult> {
  if (!input.userId) return { ok: false, reason: 'not-signed-in' };
  if (!input.remote) return { ok: false, reason: 'remote-unavailable' };
  const storage = input.storage ?? defaultKeyValueStorage;

  const publication =
    input.publication ?? (await input.remote.getPublication(input.publicationId));
  if (!publication || publication.withdrawnAtIso) {
    return { ok: false, reason: 'publication-missing' };
  }

  const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
  const sheetStore = new OpeningFolderSheetStore(storage);
  await svc.ensureLoaded();

  const folderIdMap = new Map<string, string>();
  const fileIdMap = new Map<string, string>();
  const content = publication.content;
  const orderedFolders = [...content.folders].sort((a, b) => {
    const depth = (id: string, guard = 0): number => {
      if (guard > 64) return 0;
      const node = content.folders.find((f) => f.id === id);
      if (!node?.parentId) return 0;
      return 1 + depth(node.parentId, guard + 1);
    };
    return depth(a.id) - depth(b.id);
  });

  let localRootFolderId = '';
  const createdFileIds: string[] = [];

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
    }

    for (const file of content.files) {
      const destFolderId = folderIdMap.get(file.folderId);
      if (!destFolderId) continue;
      const imported = await svc.importPgn(
        destFolderId,
        file.filename,
        file.pgnText,
        file.displayName,
      );
      // Lot 03: importPgn leaves enabled:false — do not activate.
      fileIdMap.set(file.id, imported.id);
      createdFileIds.push(imported.id);
    }

    await sheetStore.ensureLoaded();
    for (const node of content.sheets) {
      const destFolderId = folderIdMap.get(node.folderId);
      if (!destFolderId) continue;
      const raw = node.sheet as unknown as FolderSheet;
      const remappedBlocks: FolderSheet['blocks'] = {};
      for (const [blockId, block] of Object.entries(raw.blocks ?? {})) {
        const link = block.link;
        let nextLink = link;
        if (link?.fileId && fileIdMap.has(link.fileId)) {
          nextLink = { ...link, fileId: fileIdMap.get(link.fileId)! };
        }
        remappedBlocks[blockId] = {
          ...block,
          link: nextLink,
        };
      }
      await sheetStore.replaceSheet(destFolderId, {
        ...raw,
        folderId: destFolderId,
        blocks: remappedBlocks,
        updatedAt: new Date().toISOString(),
      });
    }
  } catch (e) {
    // Best-effort rollback of created root subtree.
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

  let countedDownload = false;
  let downloadCount = publication.downloadCount;
  try {
    const recorded = await input.remote.recordDownload(
      input.userId,
      publication.id,
      publication.version,
    );
    countedDownload = recorded.counted;
    downloadCount = recorded.downloadCount;
  } catch {
    // Local copy succeeded — counter is best-effort; provenance still recorded.
  }

  await upsertDownloadProvenance(
    {
      publicationId: publication.id,
      downloadedVersion: publication.version,
      downloadedAtIso: new Date().toISOString(),
      localRootFolderId,
      title: publication.title,
      publicAuthorName: publication.publicAuthorName,
    },
    storage,
  );

  return {
    ok: true,
    localRootFolderId,
    fileIds: createdFileIds,
    countedDownload,
    downloadCount,
  };
}
