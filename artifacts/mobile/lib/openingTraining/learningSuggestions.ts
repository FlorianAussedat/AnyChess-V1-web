/**
 * Lot 05 — « Continuer mon apprentissage » suggestions.
 * Never auto-activates; only proposes known/unworked/started lines.
 *
 * Pedagogy input must cover the full repertoire in scope (including
 * deactivated lines) so a known-but-disabled line is never shown as unknown.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTrainingSession } from '../openingStats/types.ts';
import type { PedagogicalLineState } from '../openingPedagogy/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import { isLineActivatedForReview } from '../repertoire/openingReviewLineActivation.ts';
import { isFileEnabledForReview } from '../repertoire/reviewActivation.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import { collectDescendantFolderIds } from '../repertoire/folderTree.ts';
import type { LearningSuggestion } from './types.ts';

function folderInSide(
  folder: RepertoireFolder,
  side: 'white' | 'black' | 'all' | undefined,
): boolean {
  if (!side || side === 'all') return true;
  return folder.side === side;
}

/** Most recent folder touched by a learn session (or any session) in scope. */
export function inferRecentStudiedFolderId(input: {
  sessions: readonly OpeningTrainingSession[];
  files: readonly StoredPgnFile[];
  folders: readonly RepertoireFolder[];
  side?: 'white' | 'black' | 'all';
  preferFolderId?: string | null;
}): string | null {
  if (input.preferFolderId) return input.preferFolderId;
  const fileById = new Map(input.files.map((f) => [f.id, f]));
  const folderById = new Map(input.folders.map((f) => [f.id, f]));

  const ranked = [...input.sessions].sort((a, b) =>
    (b.endedAtIso || b.startedAtIso || '').localeCompare(a.endedAtIso || a.startedAtIso || ''),
  );

  const preferLearn = ranked.filter((s) => s.exerciseMode === 'learn');
  const order = preferLearn.length > 0 ? preferLearn : ranked;

  for (const session of order) {
    for (const fileId of session.fileIds) {
      const file = fileById.get(fileId);
      if (!file) continue;
      const folder = folderById.get(file.folderId);
      if (!folder) continue;
      if (!folderInSide(folder, input.side)) continue;
      return folder.id;
    }
  }
  return null;
}

export function buildLearningSuggestions(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  activation: OpeningReviewLineActivationSnapshot | null | undefined;
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>;
  sessions?: readonly OpeningTrainingSession[];
  /** Prefer suggestions in this folder family when set. */
  preferFolderId?: string | null;
  side?: 'white' | 'black' | 'all';
  /** Restrict to these folder ids (recursive set). */
  folderIdSet?: ReadonlySet<string> | null;
  limit?: number;
}): LearningSuggestion[] {
  const limit = input.limit ?? 6;
  const folderById = new Map(input.folders.map((f) => [f.id, f]));
  const out: LearningSuggestion[] = [];
  const seen = new Set<string>();

  const push = (s: LearningSuggestion) => {
    const k = `${s.kind}:${s.folderId}:${s.fileId}:${s.pathId ?? ''}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };

  const inScopeFolder = (folderId: string) =>
    !input.folderIdSet || input.folderIdSet.size === 0 || input.folderIdSet.has(folderId);

  // 1) Started but not acquired (pedagogy learning) — exact line identity.
  for (const [, st] of input.pedagogicalStates) {
    if (out.length >= limit) break;
    if (st.state !== 'learning') continue;
    const file = input.files.find((f) => f.id === st.fileId);
    if (!file) continue;
    const folder = folderById.get(file.folderId);
    if (!folder || !folderInSide(folder, input.side) || !inScopeFolder(folder.id)) continue;
    push({
      kind: 'started-unacquired',
      fileId: file.id,
      pathId: st.pathId,
      folderId: folder.id,
      displayName: file.displayName?.trim() || file.filename,
      subtitle: folder.name,
    });
  }

  // 2) Recent folder from learning activity (not merely updatedAt).
  const recentId = inferRecentStudiedFolderId({
    sessions: input.sessions ?? [],
    files: input.files,
    folders: input.folders,
    side: input.side,
    preferFolderId: input.preferFolderId,
  });
  const prefer =
    (recentId ? input.folders.find((f) => f.id === recentId) : null) ??
    input.folders
      .filter((f) => folderInSide(f, input.side) && inScopeFolder(f.id))
      .slice()
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0] ??
    null;

  if (prefer && folderInSide(prefer, input.side) && inScopeFolder(prefer.id)) {
    // Open the folder itself — do not invent a first-file navigation target.
    push({
      kind: 'recent-folder',
      fileId: '',
      folderId: prefer.id,
      displayName: prefer.name,
      subtitle: prefer.side === 'black' ? 'black' : 'white',
    });
  }

  const preferFamily = prefer
    ? new Set(collectDescendantFolderIds(input.folders, prefer.id))
    : null;

  // 3) Known but not activated / unworked — scan ALL variants (no slice(0,3)).
  for (const file of input.files) {
    if (out.length >= limit) break;
    const folder = folderById.get(file.folderId);
    if (!folder) continue;
    if (!folderInSide(folder, input.side) || !inScopeFolder(folder.id)) continue;
    if (!file.pgnText?.trim()) continue;
    let paths: { id: string }[] = [];
    try {
      paths = cachedTrainingPathsForPgn(file.pgnText).map((p) => ({ id: p.id }));
    } catch {
      continue;
    }
    for (const path of paths) {
      if (out.length >= limit) break;
      const lineKey = openingStatsLineKey(file.id, path.id);
      const ped = input.pedagogicalStates.get(lineKey);
      const activated =
        !!input.activation?.migratedAt &&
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
        continue;
      }

      if (!ped || ped.state === 'unworked') {
        // Prefer the recently studied family to avoid redundant scatter.
        if (preferFamily && !preferFamily.has(folder.id)) continue;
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

  return out.slice(0, limit);
}
