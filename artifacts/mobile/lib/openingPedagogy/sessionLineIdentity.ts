/**
 * Resolve durable line identities from a training session.
 *
 * Dedup key is always `fileId:pathId` (via openingStatsLineKey). Legacy Play
 * rows sometimes stuffed composite keys into `lineIds`; strip only when the
 * prefix matches a known fileId — never collapse two files that share pathId.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTrainingSession } from '../openingStats/types.ts';

export type SessionLineRef = {
  fileId: string;
  pathId: string;
  /** Original index into session.lineIds (best-effort). */
  index: number;
};

/**
 * Parse one lineIds entry against the session's fileIds.
 * Ambiguous composites that do not match a known fileId are left intact as
 * pathId with the paired fileId — callers must not invent attribution.
 */
export function parseSessionLineId(
  lineId: string,
  fileIdHint: string | undefined,
  knownFileIds: readonly string[],
): { fileId: string; pathId: string } | null {
  const raw = lineId.trim();
  if (!raw) return null;

  for (const fileId of knownFileIds) {
    if (!fileId) continue;
    const prefix = `${fileId}:`;
    if (raw.startsWith(prefix) && raw.length > prefix.length) {
      return { fileId, pathId: raw.slice(prefix.length) };
    }
  }

  if (fileIdHint) {
    const prefix = `${fileIdHint}:`;
    if (raw.startsWith(prefix) && raw.length > prefix.length) {
      return { fileId: fileIdHint, pathId: raw.slice(prefix.length) };
    }
    return { fileId: fileIdHint, pathId: raw };
  }

  // No file hint — refuse to invent a fileId.
  return null;
}

/** Distinct lines in session order; deduped by fileId:pathId. */
export function resolveSessionLineRefs(
  session: OpeningTrainingSession,
): SessionLineRef[] {
  const knownFileIds = [...new Set(session.fileIds.filter(Boolean))];
  const out: SessionLineRef[] = [];
  const seen = new Set<string>();
  const n = Math.max(session.lineIds.length, 1);

  for (let i = 0; i < n; i += 1) {
    const raw = session.lineIds[i] ?? session.lineIds[0] ?? '';
    const fileHint = session.fileIds[i] ?? session.fileIds[0];
    const parsed = parseSessionLineId(raw, fileHint, knownFileIds);
    if (!parsed) continue;
    const key = openingStatsLineKey(parsed.fileId, parsed.pathId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ fileId: parsed.fileId, pathId: parsed.pathId, index: i });
  }
  return out;
}

export function sessionIsMultiLine(session: OpeningTrainingSession): boolean {
  return resolveSessionLineRefs(session).length > 1;
}
