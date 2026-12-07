/**
 * Recursive folder / opening aggregation of pedagogical states (no double-count).
 * A line is a distinct learning unit identified by stable fileId+pathId.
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

function collectDescendantFolderIds(
  folders: readonly RepertoireFolder[],
  rootId: string,
): Set<string> {
  const byParent = new Map<string | null, string[]>();
  for (const f of folders) {
    const parent = f.parentId ?? null;
    const list = byParent.get(parent) ?? [];
    list.push(f.id);
    byParent.set(parent, list);
  }
  const out = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const child of byParent.get(id) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      stack.push(child);
    }
  }
  return out;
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
  const rows: FolderPedagogyRow[] = [];
  for (const folder of input.folders) {
    const descendants = collectDescendantFolderIds(input.folders, folder.id);
    const states: PedagogicalLineState[] = [];
    let linesDue = 0;
    let activatedLines = 0;
    let lastActivityAtIso: string | null = null;
    const seen = new Set<string>();
    for (const [lineKey, folderId] of input.lineFolderByKey) {
      if (!descendants.has(folderId)) continue;
      if (seen.has(lineKey)) continue;
      seen.add(lineKey);
      const st = input.states.get(lineKey);
      if (st) states.push(st);
      if (input.dueByLineKey?.get(lineKey)) linesDue += 1;
      if (input.activatedByLineKey?.get(lineKey)) activatedLines += 1;
      const at = input.lastActivityByLineKey?.get(lineKey);
      if (at && (!lastActivityAtIso || at > lastActivityAtIso)) lastActivityAtIso = at;
    }
    const counts = countPedagogicalStates(states);
    const childFolderIds = input.folders
      .filter((f) => f.parentId === folder.id)
      .map((f) => f.id);
    rows.push({
      folderId: folder.id,
      folderName: folder.name,
      parentId: folder.parentId ?? null,
      counts,
      acquiredPercent: acquiredPercent(counts),
      linesDue,
      activatedLines,
      lastActivityAtIso,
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
