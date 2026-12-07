/**
 * Download a community publication into an independent personal copy.
 * Journaled import: provenance before counter; orphan recovery on interrupt.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService, repertoireService } from '../repertoire/RepertoireService.ts';
import {
  OpeningFolderSheetStore,
  openingFolderSheetStore,
} from '../repertoire/OpeningFolderSheetStore.ts';
import type { FolderSheet } from '../repertoire/openingFolderSheet.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../cloud/syncableKeys.ts';
import { appendDownloadProvenance } from './provenance.ts';
import { enqueuePendingDownloadCount } from './downloadCounterRetry.ts';
import { buildPublicationFingerprints } from './contentDiff.ts';
import { canonicalSha256 } from './canonicalJson.ts';
import { assertValidPublicationContent } from './buildPublishContent.ts';
import {
  abandonDownloadJournal,
  beginDownloadJournal,
  clearDownloadJournal,
  markDownloadJournalPhase,
  readDownloadJournal,
  recordJournalCreatedIds,
} from './downloadJournal.ts';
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
        | 'invalid-content'
        | 'account-changed'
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
  const digest = await canonicalSha256(publication.content);
  return digest === publication.contentSha256;
}

/**
 * Roll back an interrupted import that never reached provenance.
 * Safe across account switches: only deletes when journal user matches active user.
 */
export async function recoverInterruptedCommunityDownload(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<{ recovered: boolean; rolledBackRootId: string | null }> {
  const journal = await readDownloadJournal(storage);
  if (!journal) return { recovered: false, rolledBackRootId: null };
  if (journal.phase === 'done' || journal.phase === 'counting' || journal.phase === 'provenance') {
    // Provenance may already be written — leave tree; clear stale journal.
    await clearDownloadJournal(storage);
    return { recovered: true, rolledBackRootId: null };
  }
  const activeUser = await storage.getItem(CLOUD_ACTIVE_USER_KEY);
  if (activeUser && activeUser !== journal.userId) {
    // Different account: do not delete another user's local tree; drop journal only.
    await clearDownloadJournal(storage);
    return { recovered: true, rolledBackRootId: null };
  }
  const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
  await svc.ensureLoaded();
  let rolledBackRootId: string | null = null;
  if (journal.localRootFolderId) {
    try {
      await svc.deleteFolderSubtree(journal.localRootFolderId);
      rolledBackRootId = journal.localRootFolderId;
    } catch {
      /* best effort */
    }
  }
  await clearDownloadJournal(storage);
  return { recovered: true, rolledBackRootId };
}

function refreshLiveStores(storage: KeyValueStorage): void {
  // Only refresh singletons when writing the default shared storage.
  if (storage !== defaultKeyValueStorage) return;
  try {
    repertoireService.discardCachedSnapshot();
    openingFolderSheetStore.discardCachedSnapshot();
  } catch {
    /* tests / early boot */
  }
}

export async function downloadCommunityRepertoire(input: {
  userId: string | null | undefined;
  publicationId: string;
  remote: CommunityRemote | null | undefined;
  storage?: KeyValueStorage;
  publication?: CommunityPublication | null;
  parentFolderId?: string | null;
  selectedContentIds?: string[] | null;
  skipIntegrityCheck?: boolean;
}): Promise<DownloadCommunityResult> {
  if (!input.userId) return { ok: false, reason: 'not-signed-in' };
  if (!input.remote) return { ok: false, reason: 'remote-unavailable' };
  const storage = input.storage ?? defaultKeyValueStorage;

  const activeUser = await storage.getItem(CLOUD_ACTIVE_USER_KEY);
  if (activeUser && activeUser !== input.userId) {
    return { ok: false, reason: 'account-changed' };
  }

  // Clear any prior interrupted import before starting a new one.
  await recoverInterruptedCommunityDownload(storage);

  const publication =
    input.publication ?? (await input.remote.getPublication(input.publicationId));
  if (!publication || publication.withdrawnAtIso) {
    return { ok: false, reason: 'publication-missing' };
  }

  try {
    assertValidPublicationContent(publication.content);
  } catch (e) {
    return {
      ok: false,
      reason: 'invalid-content',
      detail: e instanceof Error ? e.message : String(e),
    };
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

  const requiredFolders = new Set<string>();
  const content = publication.content;
  const folderById = new Map(content.folders.map((f) => [f.id, f]));
  const publishedFileIds = new Set(content.files.map((f) => f.id));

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
  if (!selected) addAncestors(content.rootFolderId);

  await beginDownloadJournal(
    {
      userId: input.userId,
      publicationId: publication.id,
      publicationVersion: publication.version,
    },
    storage,
  );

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
  const createdFolderIds: string[] = [];
  const importedContentIds: string[] = [];
  const importedFingerprints: Record<string, string> = {};

  const stillSameAccount = async () => {
    const now = await storage.getItem(CLOUD_ACTIVE_USER_KEY);
    return !now || now === input.userId;
  };

  try {
    for (const folder of orderedFolders) {
      if (!(await stillSameAccount())) {
        throw new Error('account-changed');
      }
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
      createdFolderIds.push(created.id);
      if (folder.id === content.rootFolderId) localRootFolderId = created.id;
      const key = contentIdForFolder(folder.id);
      importedContentIds.push(key);
      if (fingerprints[key]) importedFingerprints[key] = fingerprints[key]!;
      await recordJournalCreatedIds(
        {
          localRootFolderId: localRootFolderId || null,
          folderIds: [created.id],
        },
        storage,
      );
    }

    if (!localRootFolderId && folderIdMap.size > 0) {
      localRootFolderId = [...folderIdMap.values()][0]!;
      await recordJournalCreatedIds({ localRootFolderId }, storage);
    }

    for (const file of content.files) {
      if (!wantsFile(file.id)) continue;
      if (!(await stillSameAccount())) throw new Error('account-changed');
      const destFolderId = folderIdMap.get(file.folderId);
      if (!destFolderId) continue;
      const imported = await svc.importPgn(
        destFolderId,
        file.filename,
        file.pgnText,
        file.displayName,
      );
      fileIdMap.set(file.id, imported.id);
      createdFileIds.push(imported.id);
      const key = contentIdForFile(file.id);
      importedContentIds.push(key);
      if (fingerprints[key]) importedFingerprints[key] = fingerprints[key]!;
      await recordJournalCreatedIds({ fileIds: [imported.id] }, storage);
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
        // Never invent private / out-of-scope file ids on partial sheet download.
        if (link?.fileId) {
          if (fileIdMap.has(link.fileId)) {
            nextLink = { ...link, fileId: fileIdMap.get(link.fileId)! };
          } else if (publishedFileIds.has(link.fileId) && !wantsFile(link.fileId)) {
            nextLink = undefined;
          } else {
            nextLink = undefined;
          }
        }
        const reference = block.reference;
        let nextRef = reference;
        if (reference?.kind === 'gameLibrary' || reference?.gameId) {
          nextRef = undefined;
        } else if (reference?.fileId) {
          if (fileIdMap.has(reference.fileId)) {
            nextRef = { ...reference, fileId: fileIdMap.get(reference.fileId)! };
          } else {
            nextRef = undefined;
          }
        }
        remappedBlocks[blockId] = {
          ...block,
          link: nextLink,
          reference: nextRef,
        };
      }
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
        /* keep for inspection */
      }
    }
    await abandonDownloadJournal(storage);
    const detail = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      reason: detail === 'account-changed' ? 'account-changed' : 'import-failed',
      detail,
    };
  }

  if (importedContentIds.length === 0) {
    await abandonDownloadJournal(storage);
    return { ok: false, reason: 'nothing-selected' };
  }

  if (!(await stillSameAccount())) {
    if (localRootFolderId) {
      try {
        await svc.deleteFolderSubtree(localRootFolderId);
      } catch {
        /* ignore */
      }
    }
    await abandonDownloadJournal(storage);
    return { ok: false, reason: 'account-changed' };
  }

  // Persist provenance BEFORE confirming success to the server counter.
  await markDownloadJournalPhase('provenance', storage);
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

  await markDownloadJournalPhase('counting', storage);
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

  await markDownloadJournalPhase('done', storage);
  await clearDownloadJournal(storage);
  refreshLiveStores(storage);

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
