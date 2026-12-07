/**
 * Recursive folder / opening aggregation of pedagogical states (no double-count).
 * A line is a distinct learning unit identified by stable fileId+pathId.
 *
 * Performance: each line walks its ancestor chain once (O(lines × depth)),
 * not O(folders × lines).
 */
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  acquiredPercent,
  countPedagogicalStates,
} from './derivePedagogicalState.ts';
import type { PedagogicalLineState, PedagogicalStateCounts } from './types.ts';

export type FolderPedagogyRow = {
  folderId: string;
  folderName: string;
  parentId: string | null;
  counts: PedagogicalStateCounts;
  acquiredPercent: number | null;
  /** Lines currently due for SRS review (orthogonal). */
  linesDue: number;
  /** Activated for review within this folder family (Lot 06 — distinct from knowledge). */
  activatedLines: number;
  /** Latest session activity touching a line in this folder family (ISO), if known. */
  lastActivityAtIso: string | null;
  /** Child folder ids (direct). */
  childFolderIds: string[];
};

function folderParentId(folder: { parentId?: string | null }): string | null {
  return typeof folder.parentId === 'string' && folder.parentId.length > 0
    ? folder.parentId
    : null;
}

export function aggregateFolderPedagogy(input: {
  folders: readonly RepertoireFolder[];
  /** lineKey → folderId owning the file */
  lineFolderByKey: ReadonlyMap<string, string>;
  states: ReadonlyMap<string, PedagogicalLineState>;
  /** lineKey → due? */
  dueByLineKey?: ReadonlyMap<string, boolean>;
  /** lineKey → activated for review */
  activatedByLineKey?: ReadonlyMap<string, boolean>;
  /** lineKey → last activity ISO */
  lastActivityByLineKey?: ReadonlyMap<string, string>;
}): FolderPedagogyRow[] {
  const byId = new Map(input.folders.map((f) => [f.id, f]));
  const statesByFolder = new Map<string, PedagogicalLineState[]>();
  const dueByFolder = new Map<string, number>();
  const activatedByFolder = new Map<string, number>();
  const activityByFolder = new Map<string, string>();

  const bump = (folderId: string, lineKey: string) => {
    const st = input.states.get(lineKey);
    if (st) {
      const list = statesByFolder.get(folderId) ?? [];
      list.push(st);
      statesByFolder.set(folderId, list);
    }
    if (input.dueByLineKey?.get(lineKey)) {
      dueByFolder.set(folderId, (dueByFolder.get(folderId) ?? 0) + 1);
    }
    if (input.activatedByLineKey?.get(lineKey)) {
      activatedByFolder.set(folderId, (activatedByFolder.get(folderId) ?? 0) + 1);
    }
    const at = input.lastActivityByLineKey?.get(lineKey);
    if (at) {
      const prev = activityByFolder.get(folderId);
      if (!prev || at > prev) activityByFolder.set(folderId, at);
    }
  };

  for (const [lineKey, ownerFolderId] of input.lineFolderByKey) {
    let current: string | null = ownerFolderId;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      bump(current, lineKey);
      const folder = byId.get(current);
      current = folder ? folderParentId(folder) : null;
    }
  }

  const rows: FolderPedagogyRow[] = [];
  for (const folder of input.folders) {
    const states = statesByFolder.get(folder.id) ?? [];
    const counts = countPedagogicalStates(states);
    const childFolderIds = input.folders
      .filter((f) => folderParentId(f) === folder.id)
      .map((f) => f.id);
    rows.push({
      folderId: folder.id,
      folderName: folder.name,
      parentId: folderParentId(folder),
      counts,
      acquiredPercent: acquiredPercent(counts),
      linesDue: dueByFolder.get(folder.id) ?? 0,
      activatedLines: activatedByFolder.get(folder.id) ?? 0,
      lastActivityAtIso: activityByFolder.get(folder.id) ?? null,
      childFolderIds,
    });
  }
  return rows.sort((a, b) => a.folderName.localeCompare(b.folderName));
}

/** Build lineKey → folderId from files. */
export function lineFolderIndex(files: readonly StoredPgnFile[]): Map<string, string> {
  // Callers should pass one entry per training path; this helper only maps file→folder.
  const out = new Map<string, string>();
  for (const f of files) {
    out.set(f.id, f.folderId);
  }
  return out;
}

export function lineKeysForFiles(input: {
  files: readonly StoredPgnFile[];
  pathsByFileId: ReadonlyMap<string, readonly { id: string }[]>;
}): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of input.files) {
    const paths = input.pathsByFileId.get(f.id) ?? [];
    for (const p of paths) {
      out.set(openingStatsLineKey(f.id, p.id), f.folderId);
    }
  }
  return out;
}
