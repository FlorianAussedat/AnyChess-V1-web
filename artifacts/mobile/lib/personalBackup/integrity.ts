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

/**
 * Prefer WebCrypto when present (web / some Node builds), then Expo Crypto
 * (Hermes / React Native), then Node `node:crypto`. Never a weaker digest.
 */
async function digestSha256Utf8(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return bufferToHex(digest);
  }

  try {
    const { digestSha256WithExpoCrypto } = await import('./sha256Expo.ts');
    return await digestSha256WithExpoCrypto(text);
  } catch {
    // Expo Crypto unavailable in this runtime — fall through.
  }

  try {
    const { createHash } = await import('node:crypto');
    return createHash('sha256').update(text, 'utf8').digest('hex');
  } catch {
    throw new Error('sha256_unavailable');
  }
}

/** SHA-256 hex of UTF-8 text. Not authentication or encryption. */
export async function sha256Hex(text: string): Promise<string> {
  return digestSha256Utf8(text);
}

/** Which backend `sha256Hex` would prefer in this runtime (best-effort probe). */
export async function probeSha256Backend(): Promise<{
  textEncoder: boolean;
  webCryptoSubtle: boolean;
  expoCrypto: boolean;
  nodeCrypto: boolean;
  backend: 'webcrypto' | 'expo-crypto' | 'node-crypto' | 'unavailable';
}> {
  const textEncoder = typeof TextEncoder !== 'undefined';
  const webCryptoSubtle = Boolean(globalThis.crypto?.subtle);
  let expoCrypto = false;
  try {
    const { digestSha256WithExpoCrypto } = await import('./sha256Expo.ts');
    expoCrypto = typeof digestSha256WithExpoCrypto === 'function';
    if (expoCrypto) {
      // Touch the adapter once so a broken native module is reported.
      await digestSha256WithExpoCrypto('');
    }
  } catch {
    expoCrypto = false;
  }
  let nodeCrypto = false;
  try {
    const { createHash } = await import('node:crypto');
    nodeCrypto = typeof createHash === 'function';
  } catch {
    nodeCrypto = false;
  }
  const backend = webCryptoSubtle
    ? 'webcrypto'
    : expoCrypto
      ? 'expo-crypto'
      : nodeCrypto
        ? 'node-crypto'
        : 'unavailable';
  return { textEncoder, webCryptoSubtle, expoCrypto, nodeCrypto, backend };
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

/** Binds the owner to the document digest. Corruption check, not a signature. */
export async function scopeIntegrityDigest(
  ownerId: string,
  docs: Record<string, string | null>,
): Promise<string> {
  return sha256Hex(`${ownerId}\n${canonicalDocsJson(docs)}`);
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
