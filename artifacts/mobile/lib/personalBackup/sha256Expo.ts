/**
 * Expo Crypto adapter for Hermes / React Native.
 * Kept in a dedicated module so Metro always embeds expo-crypto in lab/product
 * bundles that import sha256Hex, while Node tests can shim this specifier.
 */
import * as Crypto from 'expo-crypto';

export async function digestSha256WithExpoCrypto(text: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
}
