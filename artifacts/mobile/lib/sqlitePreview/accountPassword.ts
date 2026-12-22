import { randomBackupHex, sha256Bytes } from './backupDigest.ts';

export async function hashAccountPassword(password: string, salt: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(`${salt}:${password}`));
}

export async function newAccountSalt(): Promise<string> {
  return randomBackupHex(16);
}
