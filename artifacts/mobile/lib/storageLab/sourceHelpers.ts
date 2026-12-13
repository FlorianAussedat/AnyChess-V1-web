export { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';

/** Placeholder export kept for documentation symmetry; use fingerprints.sha256Hex. */
export async function sha256HexOfSource(text: string): Promise<string> {
  const { sha256Hex } = await import('../gameLibrary/sqlite/fingerprints.ts');
  return sha256Hex(text);
}
