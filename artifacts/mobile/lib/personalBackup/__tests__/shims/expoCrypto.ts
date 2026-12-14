import { createHash } from 'node:crypto';

export const CryptoDigestAlgorithm = {
  SHA256: 'SHA-256',
} as const;

export async function digestStringAsync(
  algorithm: string,
  data: string,
): Promise<string> {
  if (algorithm !== 'SHA-256' && algorithm !== CryptoDigestAlgorithm.SHA256) {
    throw new Error(`unsupported_digest:${algorithm}`);
  }
  return createHash('sha256').update(data, 'utf8').digest('hex');
}
