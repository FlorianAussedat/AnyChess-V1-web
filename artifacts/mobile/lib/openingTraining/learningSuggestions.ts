/**
 * Lot 05 — « Continuer mon apprentissage » suggestions.
 * Never auto-activates; only proposes known/unworked/started lines.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { PedagogicalLineState } from '../openingPedagogy/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import { isLineActivatedForReview } from '../repertoire/openingReviewLineActivation.ts';
import { isFileEnabledForReview } from '../repertoire/reviewActivation.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import type { LearningSuggestion } from './types.ts';

export function buildLearningSuggestions(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  activation: OpeningReviewLineActivationSnapshot | null | undefined;
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>;
  /** Prefer suggestions in this folder when set. */
  preferFolderId?: string | null;
  side?: 'white' | 'black' | 'all';
  limit?: number;
}): LearningSuggestion[] {
  const limit = input.limit ?? 6;
  const folderById = new Map(input.folders.map((f) => [f.id, f]));
  const out: LearningSuggestion[] = [];
  const seen = new Set<string>();

  const push = (s: LearningSuggestion) => {
    const k = `${s.kind}:${s.fileId}:${s.pathId ?? ''}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };

  // 1) Started but not acquired (pedagogy learning).
  for (const [key, st] of input.pedagogicalStates) {
    if (out.length >= limit) break;
    if (st.state !== 'learning') continue;
    const file = input.files.find((f) => f.id === st.fileId);
    if (!file) continue;
    const folder = folderById.get(file.folderId);
    if (!folder) continue;
    if (input.side && input.side !== 'all' && folder.side !== input.side) continue;
    push({
      kind: 'started-unacquired',
      fileId: file.id,
      pathId: st.pathId,
      folderId: folder.id,
      displayName: file.displayName?.trim() || file.filename,
      subtitle: folder.name,
    });
    void key;
  }

  // 2) Recent folder (prefer) — unworked line in that folder.
  const prefer = input.preferFolderId
    ? input.folders.find((f) => f.id === input.preferFolderId)
    : input.folders
        .slice()
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
  if (prefer && (!input.side || input.side === 'all' || prefer.side === input.side)) {
    push({
      kind: 'recent-folder',
      fileId: input.files.find((f) => f.folderId === prefer.id)?.id ?? '',
      folderId: prefer.id,
      displayName: prefer.name,
      subtitle: prefer.side === 'black' ? 'black' : 'white',
    });
  }

  // 3) Known but not activated / unworked in current folder.
  for (const file of input.files) {
    if (out.length >= limit) break;
    const folder = folderById.get(file.folderId);
    if (!folder) continue;
    if (input.side && input.side !== 'all' && folder.side !== input.side) continue;
    if (!file.pgnText?.trim()) continue;
    let paths: { id: string }[] = [];
    try {
      paths = cachedTrainingPathsForPgn(file.pgnText).map((p) => ({ id: p.id }));
    } catch {
      continue;
    }
    for (const path of paths.slice(0, 3)) {
      if (out.length >= limit) break;
      const lineKey = openingStatsLineKey(file.id, path.id);
      const ped = input.pedagogicalStates.get(lineKey);
      const activated =
        input.activation?.migratedAt &&
        isFileEnabledForReview(folder, file) &&
        isLineActivatedForReview(input.activation, file.id, path.id);
      if (!activated && ped?.state === 'acquired') {
        push({
          kind: 'known-not-activated',
          fileId: file.id,
          pathId: path.id,
          folderId: folder.id,
          displayName: file.displayName?.trim() || file.filename,
          subtitle: folder.name,
        });
      } else if (!ped || ped.state === 'unworked') {
        if (input.preferFolderId && folder.id !== input.preferFolderId) continue;
        push({
          kind: 'unworked-in-folder',
          fileId: file.id,
          pathId: path.id,
          folderId: folder.id,
          displayName: file.displayName?.trim() || file.filename,
          subtitle: folder.name,
        });
      }
    }
  }

  return out.filter((s) => s.fileId).slice(0, limit);
}
