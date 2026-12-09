import { openingMasteryStore } from '../repertoire/OpeningMasteryStore.ts';
import { openingLineKey } from '../repertoire/openingMastery.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';

/** Keep evidence of prior work without inventing a dated presentation or SRS credit. */
export function legacyOpeningHistoryForLines(
  lines: readonly { fileId: string; pathId: string }[],
) {
  const snapshot = openingMasteryStore.getSnapshot();
  const history = new Map<string, readonly unknown[]>();
  for (const { fileId, pathId } of lines) {
    const recent = snapshot.lines[openingLineKey(fileId, pathId)]?.recent;
    if (recent?.length)
      history.set(openingStatsLineKey(fileId, pathId), recent);
  }
  return history;
}
