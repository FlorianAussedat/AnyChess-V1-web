/**
 * Build a sanitized community publication payload from a local repertoire subtree.
 * Strict allowlist for sheets/blocks. Accurate line counts via repertoire parser.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { collectDescendantFolderIds } from '../repertoire/folderTree.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type {
  FolderSheet,
  FolderSheetBlock,
  FolderSheetLink,
  FolderSheetPosition,
  FolderSheetReference,
  FolderSheetSection,
} from '../repertoire/openingFolderSheet.ts';
import { repertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';
import { trainingPathsForPgn } from '../repertoire/openingMasteryViews.ts';
import { parsePgn, type PgnMoveNode } from '../repertoire/pgnParser.ts';
import { sha256Hex, utf8ByteLength } from '../personalBackup/integrity.ts';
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

function treeHasPedagogicalComments(node: PgnMoveNode | null): boolean {
  let cur = node;
  while (cur) {
    if ((cur.commentBefore && cur.commentBefore.trim()) || (cur.comment && cur.comment.trim())) {
      return true;
    }
    for (const variation of cur.variations ?? []) {
      if (treeHasPedagogicalComments(variation)) return true;
    }
    cur = cur.next;
  }
  return false;
}

/** Headers alone must NOT count as comments. */
export function pgnHasPedagogicalComments(pgn: string): boolean {
  try {
    const games = parsePgn(pgn);
    for (const game of games) {
      if (treeHasPedagogicalComments(game.root)) return true;
    }
  } catch {
    // Fall back to brace comments in movetext only (ignore [Header] tags).
    const withoutHeaders = pgn.replace(/\[[^\]]+\]/g, '');
    return /\{[^}]+\}/.test(withoutHeaders);
  }
  return false;
}

export function countPgnTrainingLines(pgn: string): number {
  try {
    const paths = trainingPathsForPgn(pgn);
    return Math.max(0, paths.length);
  } catch {
    return 0;
  }
}

function sanitizeLink(
  link: FolderSheetLink | undefined,
  allowedFileIds: Set<string>,
): FolderSheetLink | undefined {
  if (!link) return undefined;
  const next: FolderSheetLink = {};
  if (link.fileId && allowedFileIds.has(link.fileId)) {
    next.fileId = link.fileId;
    if (link.fileName) next.fileName = link.fileName;
    if (typeof link.gameIndex === 'number') next.gameIndex = link.gameIndex;
    if (link.nodeId) next.nodeId = link.nodeId;
    if (link.slot) next.slot = link.slot;
    if (Array.isArray(link.sanPath)) next.sanPath = [...link.sanPath];
    if (link.variantLabel) next.variantLabel = link.variantLabel;
    if (typeof link.ply === 'number') next.ply = link.ply;
  }
  // Drop links that only pointed at out-of-scope / personal files.
  return Object.keys(next).length > 0 ? next : undefined;
}

function sanitizePosition(position: FolderSheetPosition | undefined): FolderSheetPosition | undefined {
  if (!position || typeof position.fen !== 'string' || !position.fen.trim()) return undefined;
  return {
    fen: position.fen,
    orientation: position.orientation === 'black' ? 'black' : 'white',
    annotationComment: position.annotationComment,
    pgnSnippet: position.pgnSnippet,
    title: position.title,
  };
}

function sanitizeReference(
  reference: FolderSheetReference | undefined,
  allowedFileIds: Set<string>,
): FolderSheetReference | undefined {
  if (!reference) return undefined;
  // Never publish private game-library references.
  if (reference.kind === 'gameLibrary' || reference.gameId) return undefined;
  if (reference.kind === 'repertoirePgn') {
    if (!reference.fileId || !allowedFileIds.has(reference.fileId)) return undefined;
    return {
      kind: 'repertoirePgn',
      fileId: reference.fileId,
      fileName: reference.fileName,
      citation: reference.citation,
    };
  }
  if (reference.kind === 'externalUrl' && reference.url) {
    return { kind: 'externalUrl', url: reference.url, citation: reference.citation };
  }
  if (reference.kind === 'text' && reference.citation) {
    return { kind: 'text', citation: reference.citation };
  }
  return undefined;
}

const ALLOWED_BLOCK_SOURCES = new Set([
  'manual',
  'textImport',
  'fileImport',
  'pgnComment',
]);

function sanitizeBlock(
  block: FolderSheetBlock,
  allowedFileIds: Set<string>,
): Record<string, unknown> | null {
  if (!block?.id || typeof block.text !== 'string') return null;
  const out: Record<string, unknown> = {
    id: block.id,
    text: block.text,
    fingerprint: typeof block.fingerprint === 'string' ? block.fingerprint : '',
    source: ALLOWED_BLOCK_SOURCES.has(block.source) ? block.source : 'manual',
    createdAt: block.createdAt,
    updatedAt: block.updatedAt,
  };
  if (block.sourceLabel) out.sourceLabel = block.sourceLabel;
  const link = sanitizeLink(block.link, allowedFileIds);
  if (link) out.link = link;
  const position = sanitizePosition(block.position);
  if (position) out.position = position;
  const reference = sanitizeReference(block.reference, allowedFileIds);
  if (reference) out.reference = reference;
  return out;
}

function sanitizeSection(section: FolderSheetSection, keptBlockIds: Set<string>): FolderSheetSection | null {
  if (!section?.id || !Array.isArray(section.blockIds)) return null;
  const blockIds = section.blockIds.filter((id) => keptBlockIds.has(id));
  return {
    id: section.id,
    kind: section.kind,
    title: section.title,
    blockIds,
  };
}

/**
 * Strict allowlist sanitize of a folder sheet.
 * Drops syncConflict, private game refs, and out-of-scope file links.
 */
export function sanitizeSheetForPublish(
  sheet: FolderSheet,
  folderId: string,
  allowedFileIds: Set<string>,
): Record<string, unknown> | null {
  const blocks: Record<string, unknown> = {};
  for (const [id, block] of Object.entries(sheet.blocks ?? {})) {
    const cleaned = sanitizeBlock(block, allowedFileIds);
    if (cleaned) blocks[id] = cleaned;
  }
  const keptBlockIds = new Set(Object.keys(blocks));
  if (keptBlockIds.size === 0) return null;
  const sections = (sheet.sections ?? [])
    .map((s) => sanitizeSection(s, keptBlockIds))
    .filter((s): s is FolderSheetSection => Boolean(s));
  return {
    folderId,
    sections,
    blocks,
    createdAt: sheet.createdAt,
    updatedAt: sheet.updatedAt,
  };
}

export function assertValidPublicationContent(content: CommunityPublicationContent): void {
  if (content.version !== 1) throw new Error('invalid_content_version');
  if (!content.rootFolderId) throw new Error('missing_root');
  const folderIds = new Set(content.folders.map((f) => f.id));
  if (!folderIds.has(content.rootFolderId)) throw new Error('root_missing_from_folders');
  const root = content.folders.find((f) => f.id === content.rootFolderId);
  if (!root || root.parentId !== null) throw new Error('invalid_root_parent');
  for (const folder of content.folders) {
    if (folder.id === content.rootFolderId) continue;
    if (!folder.parentId || !folderIds.has(folder.parentId)) {
      throw new Error(`orphan_folder:${folder.id}`);
    }
  }
  const fileIds = new Set<string>();
  for (const file of content.files) {
    if (!folderIds.has(file.folderId)) throw new Error(`orphan_file:${file.id}`);
    if (fileIds.has(file.id)) throw new Error(`duplicate_file:${file.id}`);
    fileIds.add(file.id);
    if (!file.pgnText?.trim()) throw new Error(`empty_pgn:${file.id}`);
  }
  for (const sheet of content.sheets) {
    if (!folderIds.has(sheet.folderId)) throw new Error(`orphan_sheet:${sheet.folderId}`);
  }
}

export type BuildPublishContentResult = {
  content: CommunityPublicationContent;
  lineCount: number;
  fileCount: number;
  sheetCount: number;
  hasPgnComments: boolean;
  hasFolderSheets: boolean;
  commentCoverage: number;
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
  let filesWithComments = 0;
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
    const hasComments = pgnHasPedagogicalComments(pgnText);
    if (hasComments) filesWithComments += 1;
    lineCount += Math.max(1, countPgnTrainingLines(pgnText));
    communityFiles.push({
      id: file.id,
      folderId: file.folderId,
      filename: file.filename,
      displayName: file.displayName,
      pgnText,
      sortIndex: file.sortIndex,
    });
  }

  const allowedFileIds = new Set(communityFiles.map((f) => f.id));
  const communitySheets: CommunitySheetNode[] = [];
  for (const folderId of selected) {
    const sheet = sheets[folderId];
    if (!sheet) continue;
    const sanitized = sanitizeSheetForPublish(sheet, folderId, allowedFileIds);
    if (!sanitized) continue;
    communitySheets.push({ folderId, sheet: sanitized });
  }

  const content: CommunityPublicationContent = {
    version: 1,
    rootFolderId: input.rootFolderId,
    folders: communityFolders,
    files: communityFiles,
    sheets: communitySheets,
  };

  assertValidPublicationContent(content);
  assertNoForbiddenPublishKeys([
    StorageKeys.repertoires.key,
    StorageKeys.openingFolderSheets.key,
  ]);

  const serialized = JSON.stringify(content);
  const contentSha256 = await sha256Hex(serialized);
  const commentCoverage =
    communityFiles.length === 0 ? 0 : filesWithComments / communityFiles.length;
  return {
    content,
    lineCount,
    fileCount: communityFiles.length,
    sheetCount: communitySheets.length,
    hasPgnComments: filesWithComments > 0,
    hasFolderSheets: communitySheets.length > 0,
    commentCoverage,
    contentSha256,
    byteSize: utf8ByteLength(serialized),
  };
}
