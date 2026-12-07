import { snapshotHash } from '../storage/snapshotStorage.ts';

/** Stable JSON for integrity: sorted top-level doc keys, null preserved. */
export function canonicalDocsJson(
  docs: Record<string, string | null>,
): string {
  const keys = Object.keys(docs).sort();
  const ordered: Record<string, string | null> = {};
  for (const key of keys) {
    ordered[key] = docs[key] ?? null;
  }
  return JSON.stringify(ordered);
}

export function docsIntegrityDigest(
  docs: Record<string, string | null>,
): string {
  return String(snapshotHash(canonicalDocsJson(docs)));
}

export function verifyDocsIntegrity(
  docs: Record<string, string | null>,
  digest: string,
): boolean {
  return docsIntegrityDigest(docs) === digest;
}
