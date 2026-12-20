/**
 * Opening revision mastery for SQLite Essai.
 * Uses the product mastery rules and stores histories in kv_docs.
 */
import type { ContinueLinePath } from '../continueLine/types.ts';
import {
  appendRevisionResult,
  getOpeningPgnMastery,
  isOpeningLineMastered,
  openingLineKey,
  pickUnmasteredLearningPath,
  type OpeningRevisionResult,
} from '../repertoire/openingMastery.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import { readGuestDocument, updateGuestDocument } from './guestAccess.ts';

export const GUEST_MASTERY_KEY = 'sqlitepreview.opening-mastery.v1';

export type GuestMasteryDocument = {
  histories: Record<string, OpeningRevisionResult[]>;
};

export function guestTrainingPaths(pgn: string): ContinueLinePath[] {
  try {
    return cachedTrainingPathsForPgn(pgn);
  } catch {
    return [];
  }
}

function parseMastery(raw: string | null): GuestMasteryDocument {
  if (!raw) return { histories: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<GuestMasteryDocument>;
    const histories: Record<string, OpeningRevisionResult[]> = {};
    for (const [key, value] of Object.entries(parsed.histories ?? {})) {
      if (!Array.isArray(value)) continue;
      histories[key] = value.filter((item) => item === 'success' || item === 'failure');
    }
    return { histories };
  } catch {
    return { histories: {} };
  }
}

export function guestPgnMastery(fileId: string, pgn: string, document: GuestMasteryDocument) {
  const paths = guestTrainingPaths(pgn);
  const mastered = paths.filter((path) =>
    isOpeningLineMastered(document.histories[openingLineKey(fileId, path.id)] ?? []),
  ).length;
  return getOpeningPgnMastery(mastered, paths.length);
}

export function pickGuestTrainingPath(
  fileId: string,
  pgn: string,
  document: GuestMasteryDocument,
): ContinueLinePath | null {
  return pickUnmasteredLearningPath(fileId, guestTrainingPaths(pgn), (key) => document.histories[key] ?? []);
}

export async function readGuestMastery(): Promise<GuestMasteryDocument> {
  return parseMastery(await readGuestDocument(GUEST_MASTERY_KEY));
}

export async function recordGuestOpeningAttempt(
  fileId: string,
  pathId: string,
  result: OpeningRevisionResult,
): Promise<GuestMasteryDocument> {
  const key = openingLineKey(fileId, pathId);
  const raw = await updateGuestDocument(GUEST_MASTERY_KEY, (current) => {
    const parsed = parseMastery(current);
    return JSON.stringify({
      histories: {
        ...parsed.histories,
        [key]: appendRevisionResult(parsed.histories[key] ?? [], result),
      },
    });
  });
  return parseMastery(raw);
}
