/**
 * Read published migration digests / counters / generation from SQLite.
 * Shared by the automated matrix and forced-close integrity reopen.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { Counters } from '../gameLibrary/sqlite/migrationRows.ts';

export type PublishedDigests = {
  source: string | null;
  target: string | null;
  lastBatch: string | null;
  counters: Counters | null;
  generation: number | null;
};

export async function readPublishedDigests(
  db: OpeningsSqlDatabase,
  owner: string,
): Promise<PublishedDigests> {
  const pub = await db.getFirst<{
    digests_json: string;
    counters_json: string;
    target_generation: number;
  }>(
    "SELECT digests_json, counters_json, target_generation FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
    [owner],
  );
  if (!pub?.digests_json) {
    return {
      source: null,
      target: null,
      lastBatch: null,
      counters: null,
      generation: null,
    };
  }
  try {
    const parsed = JSON.parse(pub.digests_json) as {
      sourceDocumentSha256?: string;
      targetGenerationSha256?: string;
      lastBatchSha256?: string;
    };
    let counters: Counters | null = null;
    try {
      counters = JSON.parse(pub.counters_json) as Counters;
    } catch {
      counters = null;
    }
    return {
      source: parsed.sourceDocumentSha256 ?? null,
      target: parsed.targetGenerationSha256 ?? null,
      lastBatch: parsed.lastBatchSha256 ?? null,
      counters,
      generation: pub.target_generation,
    };
  } catch {
    return {
      source: null,
      target: null,
      lastBatch: null,
      counters: null,
      generation: null,
    };
  }
}
