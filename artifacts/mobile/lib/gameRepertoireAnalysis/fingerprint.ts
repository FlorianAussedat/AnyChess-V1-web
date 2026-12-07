/**
 * Build a cache fingerprint without constructing the full AlternateMoveIndex.
 */
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import { repertoireFingerprint, type RepertoireFingerprintInput } from './reportCache.ts';
import type { ImportedChessGame } from '../gameLibrary/types.ts';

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
    const act =
      input.activationSnap != null
        ? `${input.activationSnap.version}:${input.activationSnap.migratedAt ?? ''}:${Object.keys(input.activationSnap.lines ?? {}).length}`
        : '';
    fileEntries.push({
      fileId: file.id,
      contentRevision: rev,
      activationStamp: act,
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
