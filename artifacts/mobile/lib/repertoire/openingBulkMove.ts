/**
 * Pure planning for atomic multi-select moves (folders + studies).
 * Mutates only a provided snapshot clone — no I/O.
 */
import { tMsg } from '@/lib/i18n';
import {
  canMoveOpeningFolder,
  collectDescendantFolderIds,
  folderParentId,
  isUnfiledTreeFolder,
} from './folderTree.ts';
import {
  nextSiblingSortIndex,
  siblingFoldersAtParent,
} from './openingSort.ts';
import {
  pruneFileSelectionCoveredByFolders,
  pruneNestedFolderSelection,
} from './openingSelection.ts';
import { uniquePgnFilename } from './pgnFilename.ts';
import { hasAssignedRepertoireSide, requireRepertoireSide } from './folderSide.ts';
import type { RepertoireSide, RepertoireStoreSnapshot } from './storage/types.ts';

export type OpeningSelectionMoveTarget =
  | { kind: 'folder'; folderId: string }
  | { kind: 'root'; side: RepertoireSide };

export type OpeningSelectionMovePlan =
  | { ok: true; snapshot: RepertoireStoreSnapshot }
  | { ok: false; error: string };

function nowIso(): string {
  return new Date().toISOString();
}

function placeFile(
  snapshot: RepertoireStoreSnapshot,
  fileId: string,
  targetFolderId: string,
  stamp: string,
): void {
  const file = snapshot.files.find((f) => f.id === fileId);
  if (!file) throw new Error(tMsg('errors.pgnNotFound'));
  const target = snapshot.folders.find((f) => f.id === targetFolderId);
  if (!target) throw new Error(tMsg('errors.folderNotFound'));
  if (file.folderId === targetFolderId) return;
  const existingNames = snapshot.files
    .filter((f) => f.folderId === targetFolderId && f.id !== file.id)
    .map((f) => f.filename);
  const siblings = snapshot.files.filter(
    (f) => f.folderId === targetFolderId && f.id !== file.id,
  );
  const fromFolderId = file.folderId;
  file.folderId = targetFolderId;
  file.sortIndex = nextSiblingSortIndex(siblings);
  file.updatedAt = stamp;
  file.filename = uniquePgnFilename(file.filename, existingNames);
  const from = snapshot.folders.find((f) => f.id === fromFolderId);
  if (from) from.updatedAt = stamp;
  target.updatedAt = stamp;
}

function applySideToSubtree(
  snapshot: RepertoireStoreSnapshot,
  rootId: string,
  side: RepertoireSide,
  stamp: string,
): void {
  for (const id of collectDescendantFolderIds(snapshot.folders, rootId)) {
    const folder = snapshot.folders.find((f) => f.id === id);
    if (!folder || isUnfiledTreeFolder(folder)) continue;
    folder.side = side;
    folder.updatedAt = stamp;
  }
}

function moveOneFolder(
  snapshot: RepertoireStoreSnapshot,
  folderId: string,
  parentId: string | null,
  side: RepertoireSide | undefined,
  stamp: string,
): void {
  const folder = snapshot.folders.find((f) => f.id === folderId);
  if (!folder) throw new Error(tMsg('errors.folderNotFound'));
  if (isUnfiledTreeFolder(folder)) {
    throw new Error(tMsg('errors.systemFolderProtected'));
  }
  const parent = parentId
    ? snapshot.folders.find((f) => f.id === parentId) ?? null
    : null;
  if (parentId && !parent) throw new Error(tMsg('errors.folderParentMissing'));
  if (parent && isUnfiledTreeFolder(parent)) {
    throw new Error(tMsg('errors.systemFolderProtected'));
  }
  if (!canMoveOpeningFolder(snapshot.folders, folderId, parentId)) {
    throw new Error(tMsg('errors.folderCycle'));
  }
  const nextSide =
    parent && hasAssignedRepertoireSide(parent.side)
      ? parent.side
      : side && hasAssignedRepertoireSide(side)
        ? side
        : folder.side;
  const nextParentId = parent?.id ?? null;
  if ((folder.parentId ?? null) === nextParentId && folder.side === nextSide) {
    return;
  }
  const nameTaken = siblingFoldersAtParent(
    snapshot.folders.filter((f) => f.id !== folder.id),
    nextParentId,
    nextSide,
  ).some(
    (sibling) =>
      sibling.name.trim().toLocaleLowerCase('fr') ===
      folder.name.trim().toLocaleLowerCase('fr'),
  );
  if (nameTaken) {
    throw new Error(tMsg('errors.folderExists', { name: folder.name }));
  }
  folder.parentId = nextParentId;
  const siblings = siblingFoldersAtParent(
    snapshot.folders.filter((f) => f.id !== folder.id),
    nextParentId,
    nextSide,
  );
  folder.sortIndex = nextSiblingSortIndex(siblings);
  if (hasAssignedRepertoireSide(nextSide)) {
    applySideToSubtree(snapshot, folder.id, requireRepertoireSide(nextSide), stamp);
  } else {
    folder.updatedAt = stamp;
  }
}

/**
 * Destinations blocked for a multi-folder move: selected folders, descendants,
 * and (when every moving folder shares a side) the opposite color tree.
 */
export function blockedFolderMoveTargets(
  folders: readonly {
    id: string;
    parentId?: string | null;
    side?: RepertoireSide;
    systemKey?: string;
  }[],
  movingFolderIds: readonly string[],
): {
  blockedIds: Set<string>;
  allowedSide: RepertoireSide | null;
  rootFolderIds: string[];
} {
  const roots = pruneNestedFolderSelection(folders, movingFolderIds);
  const blockedIds = new Set<string>();
  for (const id of roots) {
    for (const desc of collectDescendantFolderIds(folders, id)) blockedIds.add(desc);
  }
  const sides = new Set(
    roots
      .map((id) => folders.find((f) => f.id === id)?.side)
      .filter((side): side is RepertoireSide => side === 'white' || side === 'black'),
  );
  const allowedSide = sides.size === 1 ? [...sides][0]! : null;
  if (allowedSide) {
    for (const folder of folders) {
      if (
        hasAssignedRepertoireSide(folder.side) &&
        folder.side !== allowedSide &&
        !isUnfiledTreeFolder(folder)
      ) {
        blockedIds.add(folder.id);
      }
    }
  }
  return { blockedIds, allowedSide, rootFolderIds: roots };
}

export function isValidFolderMoveDestination(
  folders: readonly {
    id: string;
    parentId?: string | null;
    side?: RepertoireSide;
    systemKey?: string;
  }[],
  movingFolderIds: readonly string[],
  targetParentId: string | null,
): boolean {
  const { blockedIds, rootFolderIds } = blockedFolderMoveTargets(
    folders,
    movingFolderIds,
  );
  if (rootFolderIds.length === 0) return false;
  if (targetParentId != null) {
    if (blockedIds.has(targetParentId)) return false;
    const target = folders.find((f) => f.id === targetParentId);
    if (!target || isUnfiledTreeFolder(target)) return false;
  }
  return rootFolderIds.every((id) =>
    canMoveOpeningFolder(folders, id, targetParentId),
  );
}

/**
 * Validate + compute the next repertoire snapshot for a mixed selection move.
 * Single coherent result; caller persists once.
 */
export function planOpeningSelectionMove(
  snapshot: RepertoireStoreSnapshot,
  folderIds: readonly string[],
  fileIds: readonly string[],
  target: OpeningSelectionMoveTarget,
): OpeningSelectionMovePlan {
  try {
    const next: RepertoireStoreSnapshot = {
      ...snapshot,
      folders: snapshot.folders.map((f) => ({ ...f })),
      files: snapshot.files.map((f) => ({ ...f })),
      syncDeletedIds: [...(snapshot.syncDeletedIds ?? [])],
    };
    const stamp = nowIso();
    const folderRoots = pruneNestedFolderSelection(next.folders, folderIds);
    const remainingFiles = pruneFileSelectionCoveredByFolders(
      next.folders,
      next.files,
      folderRoots,
      fileIds,
    );

    if (folderRoots.length === 0 && remainingFiles.length === 0) {
      return { ok: false, error: tMsg('errors.folderNotFound') };
    }

    let parentId: string | null = null;
    let side: RepertoireSide | undefined;
    let fileTargetId: string;

    if (target.kind === 'folder') {
      const dest = next.folders.find((f) => f.id === target.folderId);
      if (!dest) return { ok: false, error: tMsg('errors.folderNotFound') };
      if (isUnfiledTreeFolder(dest) && folderRoots.length > 0) {
        return { ok: false, error: tMsg('errors.systemFolderProtected') };
      }
      parentId = dest.id;
      fileTargetId = dest.id;
      if (
        !isValidFolderMoveDestination(next.folders, folderRoots, parentId) &&
        folderRoots.length > 0
      ) {
        return { ok: false, error: tMsg('errors.folderCycle') };
      }
    } else {
      side = requireRepertoireSide(target.side);
      parentId = null;
      const unfiled = next.folders.find((f) => isUnfiledTreeFolder(f));
      if (!unfiled) return { ok: false, error: tMsg('errors.folderNotFound') };
      fileTargetId = unfiled.id;
      if (
        folderRoots.length > 0 &&
        !isValidFolderMoveDestination(next.folders, folderRoots, null)
      ) {
        return { ok: false, error: tMsg('errors.folderCycle') };
      }
    }

    for (const id of folderRoots) {
      moveOneFolder(next, id, parentId, side, stamp);
    }
    for (const fileId of remainingFiles) {
      placeFile(next, fileId, fileTargetId, stamp);
    }

    return { ok: true, snapshot: next };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function folderParentKey(folder: {
  parentId?: string | null;
}): string | null {
  return folderParentId(folder);
}
