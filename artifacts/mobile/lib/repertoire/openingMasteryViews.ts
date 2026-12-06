/**
 * Opening PGN mastery views — trainingPaths from buildRepertoire as source of truth.
 */
import type { ContinueLinePath } from '../continueLine/types.ts';
import {
  getOpeningPgnMastery,
  isOpeningLineMastered,
  isPgnPriority,
  lastFiveRevisionResults,
  openingLineKey,
  type OpeningLearningCategory,
  type OpeningPgnMastery,
  type OpeningRevisionResult,
} from './openingMastery.ts';
import type { OpeningMasteryStore } from './OpeningMasteryStore.ts';
import { isGenericReviewLineName } from './reviewLineName.ts';
import { pgnFileDisplayName, type StoredPgnFile } from './storage/types.ts';
import { cachedTrainingPathsForPgn } from './trainingPathsCache.ts';

export type OpeningLineMasteryView = {
  path: ContinueLinePath;
  key: string;
  label: string;
  mastered: boolean;
  recent: OpeningRevisionResult[];
};

export type OpeningPgnMasteryView = OpeningPgnMastery & {
  fileId: string;
  displayName: string;
  priority: boolean;
  category: OpeningLearningCategory;
  paths: ContinueLinePath[];
  lines: OpeningLineMasteryView[];
};

function lineLabel(path: ContinueLinePath): string {
  const stored = path.sourceLabel?.trim();
  if (stored && !isGenericReviewLineName(stored)) return stored;
  return path.sans.join(' ');
}

export function trainingPathsForPgn(pgnText: string): ContinueLinePath[] {
  return cachedTrainingPathsForPgn(pgnText);
}

export function describeOpeningPgnMastery(
  file: StoredPgnFile,
  store: OpeningMasteryStore,
): OpeningPgnMasteryView {
  const paths = trainingPathsForPgn(file.pgnText);
  const lines: OpeningLineMasteryView[] = paths.map((path) => {
    const recent = store.historyFor(file.id, path.id);
    return {
      path,
      key: openingLineKey(file.id, path.id),
      label: lineLabel(path),
      mastered: isOpeningLineMastered(recent),
      recent: lastFiveRevisionResults(recent),
    };
  });
  const masteredLines = lines.filter((line) => line.mastered).length;
  const mastery = getOpeningPgnMastery(masteredLines, lines.length);
  return {
    ...mastery,
    fileId: file.id,
    displayName: pgnFileDisplayName(file),
    priority: isPgnPriority(file),
    paths,
    lines,
  };
}
