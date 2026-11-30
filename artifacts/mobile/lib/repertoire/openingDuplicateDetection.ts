/**
 * Chess-content duplicate detection for opening studies.
 * Compares normalized start FEN + repertoire side + English main-line SANs.
 * Does NOT treat common prefixes, longer continuations, or transpositions as duplicates.
 */
import {
  openingChessIdentityFromPgn,
  sameOpeningChessContent,
  type OpeningChessIdentity,
} from './openingChessIdentity.ts';
import type { RepertoireSide, StoredPgnFile } from './storage/types.ts';
import { pgnFileDisplayName } from './storage/types.ts';

export type OpeningDuplicateMatch = {
  file: StoredPgnFile;
  identity: OpeningChessIdentity;
  folderId: string;
  displayName: string;
};

export type OpeningDuplicateScanInput = {
  pgnText: string;
  side: RepertoireSide | null;
  /** Exclude this file id (when editing / intentional duplicate of self). */
  excludeFileId?: string | null;
  files: readonly StoredPgnFile[];
  /** Optional folder → side lookup when files do not carry side. */
  folderSideById?: ReadonlyMap<string, RepertoireSide | null>;
};

export function findOpeningDuplicates(
  input: OpeningDuplicateScanInput,
): OpeningDuplicateMatch[] {
  const candidate = openingChessIdentityFromPgn(input.pgnText, input.side);
  if (!candidate || candidate.mainlineSans.length === 0) return [];
  const matches: OpeningDuplicateMatch[] = [];
  for (const file of input.files) {
    if (input.excludeFileId && file.id === input.excludeFileId) continue;
    const side =
      input.folderSideById?.get(file.folderId) ??
      input.side ??
      null;
    const identity = openingChessIdentityFromPgn(file.pgnText, side);
    if (!identity) continue;
    if (!sameOpeningChessContent(candidate, identity)) continue;
    matches.push({
      file,
      identity,
      folderId: file.folderId,
      displayName: pgnFileDisplayName(file),
    });
  }
  return matches;
}

/**
 * Intentional duplication already expresses user intent — skip the confirm dialog.
 */
export function shouldPromptForDuplicates(context: {
  intentionalDuplicate?: boolean;
}): boolean {
  return context.intentionalDuplicate !== true;
}
