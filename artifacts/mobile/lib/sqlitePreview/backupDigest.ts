/**
 * SHA-256 of snapshot bytes. WebCrypto first, then Expo Crypto.
 * Hermes may lack WebCrypto. The Android bundle uses Expo Crypto.
 */
function hexOf(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', copy);
    return hexOf(digest);
  }
  const Crypto = await import('expo-crypto');
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, copy);
  return hexOf(digest);
}

export async function randomBackupHex(bytes: number): Promise<string> {
  const buffer = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buffer);
  } else {
    const Crypto = await import('expo-crypto');
    buffer.set(Crypto.getRandomBytes(bytes));
  }
  return hexOf(buffer);
}
