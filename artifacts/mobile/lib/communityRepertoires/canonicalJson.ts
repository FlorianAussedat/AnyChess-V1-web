/**
 * Deterministic JSON for community content fingerprints.
 * Object keys sorted recursively; array / variant order preserved.
 * Matches cloud `stableJson` so JSONB key reordering does not change digests.
 */
import { stableJson } from '../cloud/documentEquality.ts';
import { sha256Hex, utf8ByteLength } from '../personalBackup/integrity.ts';

/** Canonical JSON text (sorted object keys, arrays intact). */
export function canonicalJson(value: unknown): string {
  return stableJson(value);
}

export async function canonicalSha256(value: unknown): Promise<string> {
  return sha256Hex(canonicalJson(value));
}

export function canonicalUtf8ByteLength(value: unknown): number {
  return utf8ByteLength(canonicalJson(value));
}

/**
 * Simulate a JSONB round-trip: parse → rebuild with shuffled own enumerable
 * key insertion order → canonicalize. Digests must match.
 */
export function jsonbReorderSimulation(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbReorderSimulation);
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => [k, jsonbReorderSimulation(v)] as const,
    );
    // Reverse insertion order (worst case vs alphabetical canonicalize).
    entries.reverse();
    return Object.fromEntries(entries);
  }
  return value;
}
