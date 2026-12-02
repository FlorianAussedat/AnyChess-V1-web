/**
 * Adapt repertoire library + dashboard scope into tree line refs.
 */
import { Chess } from 'chess.js';
import {
  collectDashboardLines,
  type DashboardLineRef,
} from '../openingStatsDashboard/scope.ts';
import type {
  OpeningStatsScopeFilter,
  OpeningStatsSideFilter,
} from '../openingStatsDashboard/filters.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';
import { normalizeStartFen } from './positionIdentity.ts';
import type { OpeningTreeLineRef } from './types.ts';

function startFenFromSans(pathSans: readonly string[]): string {
  // Training paths always start from standard unless embedded in path id.
  // Path ids are `${fen}|${sans}` — recover FEN when present.
  return DEFAULT_FEN;
}

export function startFenFromPathId(pathId: string): string {
  const fenPart = pathId.split('|')[0]?.trim();
  if (!fenPart || !fenPart.includes('/')) return DEFAULT_FEN;
  try {
    // Validate
    new Chess(fenPart.includes(' ') ? fenPart : `${fenPart} w - - 0 1`);
    return normalizeStartFen(fenPart.includes(' ') ? fenPart : `${fenPart} w KQkq - 0 1`);
  } catch {
    try {
      new Chess();
      return DEFAULT_FEN;
    } catch {
      return DEFAULT_FEN;
    }
  }
}

export function dashboardLineToTreeLine(line: DashboardLineRef): OpeningTreeLineRef {
  return {
    fileId: line.fileId,
    pathId: line.pathId,
    folderId: line.folderId,
    displayName: line.displayName,
    folderName: line.folderName,
    side: line.side,
    contentRevision: line.contentRevision,
    pathSans: [...line.pathSans],
    startFen: startFenFromPathId(line.pathId),
    favorite: line.favorite,
    tags: [...line.tags],
  };
}

export function collectOpeningTreeLines(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  scope: OpeningStatsScopeFilter;
  side: OpeningStatsSideFilter;
  tagIds?: readonly string[];
  favoritesOnly?: boolean;
}): OpeningTreeLineRef[] {
  const lines = collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: input.scope,
    side: input.side,
    tagIds: input.tagIds,
    favoritesOnly: input.favoritesOnly,
  });
  return lines.map(dashboardLineToTreeLine);
}

export { startFenFromSans };
