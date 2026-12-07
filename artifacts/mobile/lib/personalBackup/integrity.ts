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

function bufferToHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

/** SHA-256 hex of UTF-8 text. Not authentication or encryption. */
export async function sha256Hex(text: string): Promise<string> {
  const data =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(text)
      : Buffer.from(text, 'utf8');
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return bufferToHex(digest);
  }
  try {
    const { createHash } = await import('node:crypto');
    return createHash('sha256').update(text, 'utf8').digest('hex');
  } catch {
    throw new Error('sha256_unavailable');
  }
}

/** Legacy FNV-1a 32-bit (decimal string) — read-only compatibility. */
export function docsIntegrityDigestFnv1a32(
  docs: Record<string, string | null>,
): string {
  return String(snapshotHash(canonicalDocsJson(docs)));
}

/** Preferred integrity digest over canonical docs JSON. */
export async function docsIntegrityDigest(
  docs: Record<string, string | null>,
): Promise<string> {
  return sha256Hex(canonicalDocsJson(docs));
}

export async function verifyDocsIntegrity(
  docs: Record<string, string | null>,
  digest: string,
  algorithm: 'sha256' | 'fnv1a32' = 'sha256',
): Promise<boolean> {
  if (algorithm === 'fnv1a32') {
    return docsIntegrityDigestFnv1a32(docs) === digest;
  }
  return (await docsIntegrityDigest(docs)) === digest;
}

/** Exact UTF-8 byte length (not JS string length). */
export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return Buffer.byteLength(text, 'utf8');
}
