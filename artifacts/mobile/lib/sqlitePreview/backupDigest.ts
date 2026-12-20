/** SHA-256 of snapshot bytes. WebCrypto first, then Node. Never a weaker digest. */
export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await subtle.digest('SHA-256', copy);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}

export async function randomBackupHex(bytes: number): Promise<string> {
  const buffer = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buffer);
  } else {
    const { randomBytes } = await import('node:crypto');
    buffer.set(randomBytes(bytes));
  }
  return [...buffer].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
