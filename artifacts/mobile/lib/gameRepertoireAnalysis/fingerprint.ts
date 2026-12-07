/**
 * Build a cache fingerprint without constructing the full AlternateMoveIndex.
 * Sensitive to PGN content revision, renames, moves (folderId), folder gates,
 * and per-line activation status (not merely entry counts).
 */
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { repertoireFingerprint } from './reportCache.ts';
import type { ImportedChessGame } from '../gameLibrary/types.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';

function activationStampForFile(
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
  fileId: string,
  pathIds: readonly string[],
): string {
  if (!snap) return '';
  const parts: string[] = [
    `v${snap.version}`,
    snap.migratedAt ?? '',
  ];
  for (const pathId of [...pathIds].sort()) {
    const key = openingStatsLineKey(fileId, pathId);
    const entry = snap.lines[key];
    if (!entry) {
      parts.push(`${key}:missing`);
      continue;
    }
    parts.push(`${key}:${entry.activated ? 1 : 0}:${entry.updatedAt}`);
  }
  return parts.join(';');
}

export function buildGameRepertoireCacheFingerprint(input: {
  game: ImportedChessGame;
  userSide: 'white' | 'black';
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  accountId?: string | null;
  activationSnap?: OpeningReviewLineActivationSnapshot | null;
}): string {
  const foldersById = new Map(input.folders.map((f) => [f.id, f]));
  const fileEntries: {
    fileId: string;
    contentRevision: number;
    activationStamp?: string | number | null;
  }[] = [];

  for (const file of input.files) {
    const folder = foldersById.get(file.folderId);
    if (!folder || folder.side !== input.userSide) continue;
    if (!file.pgnText?.trim()) continue;

    const rev = openingEnrichmentStore.contentRevisionFor(file.id);
    const meta = openingEnrichmentStore.getFileMeta(file.id);
    const contentFp = meta?.contentFingerprint ?? '';
    let pathIds: string[] = [];
    try {
      pathIds = cachedTrainingPathsForPgn(file.pgnText).map((p) => p.id);
    } catch {
      pathIds = [];
    }
    const act = activationStampForFile(input.activationSnap, file.id, pathIds);
    // Encode rename / move / folder gates / PGN identity into the stamp so a
    // constant activation count still invalidates on status or location changes.
    const structural = [
      `folder:${file.folderId}`,
      `enabled:${folder.enabled !== false ? 1 : 0}`,
      `fileEnabled:${file.enabled !== false ? 1 : 0}`,
      `name:${file.displayName ?? ''}`,
      `file:${file.filename}`,
      `pgnLen:${file.pgnText.length}`,
      `cfp:${contentFp}`,
      `act:${act}`,
    ].join('|');

    fileEntries.push({
      fileId: file.id,
      contentRevision: rev,
      activationStamp: structural,
    });
  }

  return repertoireFingerprint({
    accountId: input.accountId,
    gameId: input.game.id,
    gameFingerprint: input.game.fingerprint,
    gameUpdatedAt: input.game.updatedAt ?? input.game.source.importedAt,
    userSide: input.userSide,
    files: fileEntries,
  });
}
