/**
 * Build a sanitized community publication payload from a local repertoire subtree.
 * Excludes mastery, stats, activations, games, prefs, backups, account data.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { collectDescendantFolderIds } from '../repertoire/folderTree.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type { FolderSheet } from '../repertoire/openingFolderSheet.ts';
import { repertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import type {
  CommunityFileNode,
  CommunityFolderNode,
  CommunityPublicationContent,
  CommunitySide,
  CommunitySheetNode,
} from './types.ts';

const FORBIDDEN_CONTENT_KEYS = [
  StorageKeys.openingLineMastery.key,
  StorageKeys.openingReviewLineActivation.key,
  StorageKeys.openingStatsMeta.key,
  StorageKeys.gameLibrary.key,
  StorageKeys.userPreferences.key,
  StorageKeys.userProfile.key,
] as const;

export function assertNoForbiddenPublishKeys(keys: readonly string[]): void {
  for (const key of keys) {
    if ((FORBIDDEN_CONTENT_KEYS as readonly string[]).includes(key)) {
      throw new Error(`forbidden_publish_key:${key}`);
    }
    if (key.includes('openingStats.batch') || key.includes('backup') || key.includes('mastery')) {
      throw new Error(`forbidden_publish_key:${key}`);
    }
  }
}

function pgnHasComments(pgn: string): boolean {
  return /\{[^}]+\}|\[[^\]]+\]/.test(pgn) || pgn.includes(';');
}

function sanitizeSheet(sheet: FolderSheet): Record<string, unknown> {
  const { syncConflict: _drop, ...rest } = sheet;
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
}

export type BuildPublishContentResult = {
  content: CommunityPublicationContent;
  lineCount: number;
  fileCount: number;
  sheetCount: number;
  hasPgnComments: boolean;
  hasFolderSheets: boolean;
  contentSha256: string;
  byteSize: number;
};

export async function buildPublishContent(input: {
  rootFolderId: string;
  folderIds: string[];
  storage?: KeyValueStorage;
  /** Optional preloaded snapshot (tests). */
  folders?: RepertoireFolder[];
  files?: StoredPgnFile[];
  sheets?: Record<string, FolderSheet>;
}): Promise<BuildPublishContentResult> {
  const storage = input.storage ?? defaultKeyValueStorage;
  let folders = input.folders;
  let files = input.files;
  let sheets = input.sheets;

  if (!folders || !files) {
    const raw = await storage.getItem(StorageKeys.repertoires.key);
    if (!raw) throw new Error('repertoire_missing');
    const doc = JSON.parse(raw) as {
      folders?: RepertoireFolder[];
      files?: StoredPgnFile[];
    };
    folders = doc.folders ?? [];
    files = doc.files ?? [];
  }
  if (!sheets) {
    const sheetsRaw = await storage.getItem(StorageKeys.openingFolderSheets.key);
    if (sheetsRaw) {
      const doc = JSON.parse(sheetsRaw) as { sheets?: Record<string, FolderSheet> };
      sheets = doc.sheets ?? {};
    } else {
      sheets = {};
    }
  }

  const selected = new Set(input.folderIds);
  if (!selected.has(input.rootFolderId)) {
    throw new Error('root_not_in_scope');
  }
  const root = folders.find((f) => f.id === input.rootFolderId);
  if (!root) throw new Error('root_folder_missing');

  // Scope must be contiguous under root.
  const descendants = new Set(collectDescendantFolderIds(folders, input.rootFolderId));
  for (const id of selected) {
    if (!descendants.has(id) && id !== input.rootFolderId) {
      throw new Error(`folder_outside_root:${id}`);
    }
  }

  const communityFolders: CommunityFolderNode[] = folders
    .filter((f) => selected.has(f.id))
    .map((f) => ({
      id: f.id,
      name: f.name,
      parentId:
        f.id === input.rootFolderId
          ? null
          : f.parentId && selected.has(f.parentId)
            ? f.parentId
            : null,
      side: (f.side === 'black' ? 'black' : 'white') as CommunitySide,
      sortIndex: f.sortIndex,
    }));

  const communityFiles: CommunityFileNode[] = [];
  let hasPgnComments = false;
  let lineCount = 0;

  for (const file of files) {
    if (!selected.has(file.folderId)) continue;
    let pgnText = file.pgnText ?? '';
    if (!pgnText.trim()) {
      const bodyRaw = await storage.getItem(repertoireBodyKey(file.id));
      if (bodyRaw) {
        try {
          const env = JSON.parse(bodyRaw) as { pgnText?: string };
          pgnText = env.pgnText ?? '';
        } catch {
          pgnText = '';
        }
      }
    }
    if (!pgnText.trim()) continue;
    if (pgnHasComments(pgnText)) hasPgnComments = true;
    // Approximate lines: non-empty games / * terminators.
    const games = pgnText.split(/\n\s*\n/).filter((g) => /\d+\./.test(g));
    lineCount += Math.max(1, games.length);
    communityFiles.push({
      id: file.id,
      folderId: file.folderId,
      filename: file.filename,
      displayName: file.displayName,
      pgnText,
      sortIndex: file.sortIndex,
    });
  }

  const communitySheets: CommunitySheetNode[] = [];
  for (const folderId of selected) {
    const sheet = sheets[folderId];
    if (!sheet) continue;
    const blockCount = Object.keys(sheet.blocks ?? {}).length;
    if (blockCount === 0) continue;
    communitySheets.push({
      folderId,
      sheet: sanitizeSheet(sheet),
    });
  }

  const content: CommunityPublicationContent = {
    version: 1,
    rootFolderId: input.rootFolderId,
    folders: communityFolders,
    files: communityFiles,
    sheets: communitySheets,
  };

  assertNoForbiddenPublishKeys([
    StorageKeys.repertoires.key,
    StorageKeys.openingFolderSheets.key,
  ]);

  const serialized = JSON.stringify(content);
  const contentSha256 = await sha256Hex(serialized);
  return {
    content,
    lineCount,
    fileCount: communityFiles.length,
    sheetCount: communitySheets.length,
    hasPgnComments,
    hasFolderSheets: communitySheets.length > 0,
    contentSha256,
    byteSize: serialized.length,
  };
}
