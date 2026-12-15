/**
 * Persist a validated personal backup create output to app-local storage.
 * This proves the create phase independently of Android SAF / Share transfer.
 * Does not claim a user-visible export succeeded — transfer remains separate.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';
import { utf8ByteLength } from './integrity.ts';

export const LAST_CREATED_BACKUP_ARTIFACT_NAME = `anychess-last-create${ANYCHESS_BACKUP_EXTENSION}`;

export type PersonalBackupCreateArtifact = {
  filename: string;
  byteSize: number;
  uri: string;
  artifactName: string;
};

function resolveWritableBase(): {
  base: string;
  writeAsStringAsync: (
    uri: string,
    text: string,
    options: { encoding: string },
  ) => Promise<void>;
} | null {
  const runtime = fileTransferRuntime();
  const nativeFs = runtime.files;
  let writeAsStringAsync = nativeFs?.writeAsStringAsync;
  let base =
    (nativeFs as { documentDirectory?: string } | null)?.documentDirectory ??
    (nativeFs as { cacheDirectory?: string } | null)?.cacheDirectory ??
    null;
  try {
    const expoFs = require('expo-file-system') as {
      cacheDirectory?: string | null;
      documentDirectory?: string | null;
      writeAsStringAsync?: (
        uri: string,
        text: string,
        options: { encoding: string },
      ) => Promise<void>;
    };
    base = base ?? expoFs.documentDirectory ?? expoFs.cacheDirectory ?? null;
    writeAsStringAsync = writeAsStringAsync ?? expoFs.writeAsStringAsync;
  } catch {
    /* optional native fs */
  }
  if (!base || !writeAsStringAsync) return null;
  return { base, writeAsStringAsync };
}

/**
 * Write the create-phase `.anychess` bytes to a stable app-local path.
 * Returns null when the runtime has no writable filesystem (web / tests).
 */
export async function writePersonalBackupCreateArtifact(
  filename: string,
  fileText: string,
): Promise<PersonalBackupCreateArtifact | null> {
  if (!fileText.trim()) return null;
  const fs = resolveWritableBase();
  if (!fs) return null;
  const uri = `${fs.base}${LAST_CREATED_BACKUP_ARTIFACT_NAME}`;
  await fs.writeAsStringAsync(uri, fileText, { encoding: 'utf8' });
  return {
    filename,
    byteSize: utf8ByteLength(fileText),
    uri,
    artifactName: LAST_CREATED_BACKUP_ARTIFACT_NAME,
  };
}
