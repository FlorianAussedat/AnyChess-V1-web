import { StorageKeys } from '../storage/StorageKeys.ts';
import { coerceRepertoireStore } from '../repertoire/storage/types.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import { validateOpeningFolderSheets } from '../repertoire/openingFolderSheet.ts';
import { validateOpeningReviewLineActivation } from '../repertoire/openingReviewLineActivation.ts';
import {
  isOpeningStatsBatchKey,
  type OpeningStatsBatchDocument,
  type OpeningStatsMetaDocument,
} from '../openingStats/types.ts';
import type { BackupInventory } from './types.ts';

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function countAttemptsFromDocs(docs: Record<string, string | null>): number {
  let total = 0;
  const metaRaw = docs[StorageKeys.openingStatsMeta.key];
  const meta = parseJson(metaRaw) as OpeningStatsMetaDocument | null;
  const months = new Set<string>(meta?.batchMonths ?? []);
  for (const key of Object.keys(docs)) {
    if (!isOpeningStatsBatchKey(key)) continue;
    const batch = parseJson(docs[key]) as OpeningStatsBatchDocument | null;
    if (!batch || !Array.isArray(batch.events)) continue;
    total += batch.events.length;
    if (batch.month) months.add(batch.month);
  }
  return total;
}

/**
 * Derive a human inventory from workspace docs (no second DB).
 * Line count prefers training-path expansion; falls back to activation keys.
 */
export function buildBackupInventory(
  docs: Record<string, string | null>,
): BackupInventory {
  const rep = coerceRepertoireStore(parseJson(docs[StorageKeys.repertoires.key]));
  const folders = rep?.folders?.length ?? 0;
  const files = rep?.files ?? [];
  let lineCount = 0;
  for (const file of files) {
    const bodyKey = `anychess.repertoire.body.${file.id}.v1`;
    const pgn =
      typeof file.pgnText === 'string' && file.pgnText.trim()
        ? file.pgnText
        : typeof docs[bodyKey] === 'string'
          ? (() => {
              const env = parseJson(docs[bodyKey]);
              if (
                env &&
                typeof env === 'object' &&
                typeof (env as { pgnText?: unknown }).pgnText === 'string'
              ) {
                return (env as { pgnText: string }).pgnText;
              }
              return '';
            })()
          : '';
    if (!pgn.trim()) continue;
    try {
      lineCount += cachedTrainingPathsForPgn(pgn).length;
    } catch {
      // ignore unparseable PGN for inventory only
    }
  }
  if (lineCount === 0) {
    const act = validateOpeningReviewLineActivation(
      parseJson(docs[StorageKeys.openingReviewLineActivation.key]),
    );
    lineCount = act ? Object.keys(act.lines).length : 0;
  }

  const sheetsSnap = validateOpeningFolderSheets(
    parseJson(docs[StorageKeys.openingFolderSheets.key]),
  );
  const sheetCount = sheetsSnap ? Object.keys(sheetsSnap.sheets).length : 0;

  const gamesRaw = parseJson(docs[StorageKeys.gameLibrary.key]) as {
    games?: unknown[];
    folders?: unknown[];
  } | null;
  const gameCount = Array.isArray(gamesRaw?.games) ? gamesRaw!.games!.length : 0;
  const libraryFolderCount = Array.isArray(gamesRaw?.folders) ? gamesRaw!.folders!.length : 0;

  return {
    folderCount: folders,
    libraryFolderCount,
    fileCount: files.length,
    lineCount,
    sheetCount,
    attemptCount: countAttemptsFromDocs(docs),
    gameCount,
    preferencesIncluded: docs[StorageKeys.userPreferences.key] != null,
    docKeyCount: Object.keys(docs).length,
  };
}
