/**
 * Recent trained lines for the stats overview — distinct by stable line key,
 * ordered by last activity. Never confuses “recent” with “best mastery”.
 */
import type { OpeningStatsLineRow } from './lines.ts';

export function selectRecentTrainedLines(
  rows: readonly OpeningStatsLineRow[],
  limit = 5,
): OpeningStatsLineRow[] {
  const capped = Math.max(1, Math.min(5, limit));
  const trained = rows.filter(
    (row) => row.lastTrainedAtIso != null && row.completedSessions > 0,
  );
  const seen = new Set<string>();
  const out: OpeningStatsLineRow[] = [];
  const sorted = [...trained].sort((a, b) => {
    const byDate = (b.lastTrainedAtIso ?? '').localeCompare(a.lastTrainedAtIso ?? '');
    if (byDate !== 0) return byDate;
    return a.displayName.localeCompare(b.displayName, 'fr');
  });
  for (const row of sorted) {
    const key = `${row.fileId}:${row.pathId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= capped) break;
  }
  return out;
}
