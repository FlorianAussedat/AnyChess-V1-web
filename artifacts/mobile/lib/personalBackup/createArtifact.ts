/**
 * Persist a validated personal backup create output to app-local storage.
 * This proves the create phase independently of Android SAF / Share transfer.
 * Does not claim a user-visible export succeeded — transfer remains separate.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';
import { utf8ByteLength } from './integrity.ts';
import { decodeAndValidateBackup } from './format.ts';

export const LAST_CREATED_BACKUP_ARTIFACT_NAME = `anychess-last-create${ANYCHESS_BACKUP_EXTENSION}`;

export type PersonalBackupCreateArtifact = {
  filename: string;
  byteSize: number;
  uri: string;
  artifactName: string;
  verified: true;
};

function resolveWritableBase(): {
  base: string;
  writeAsStringAsync: (
    uri: string,
    text: string,
    options: { encoding: string },
  ) => Promise<void>;
  readAsStringAsync: (
    uri: string,
    options: { encoding: string },
  ) => Promise<string>;
} | null {
  const runtime = fileTransferRuntime();
  const nativeFs = runtime.files as
    | (NonNullable<typeof runtime.files> & {
        documentDirectory?: string | null;
        cacheDirectory?: string | null;
      })
    | null;
  let writeAsStringAsync = nativeFs?.writeAsStringAsync;
  let readAsStringAsync = nativeFs?.readAsStringAsync;
  let base =
    nativeFs?.documentDirectory ?? nativeFs?.cacheDirectory ?? null;
  try {
    const expoFs = require('expo-file-system') as {
      cacheDirectory?: string | null;
      documentDirectory?: string | null;
      writeAsStringAsync?: (
        uri: string,
        text: string,
        options: { encoding: string },
      ) => Promise<void>;
      readAsStringAsync?: (
        uri: string,
        options: { encoding: string },
      ) => Promise<string>;
    };
    base = base ?? expoFs.documentDirectory ?? expoFs.cacheDirectory ?? null;
    writeAsStringAsync = writeAsStringAsync ?? expoFs.writeAsStringAsync;
    readAsStringAsync = readAsStringAsync ?? expoFs.readAsStringAsync;
  } catch {
    /* optional native fs */
  }
  if (!base || !writeAsStringAsync || !readAsStringAsync) return null;
  return { base, writeAsStringAsync, readAsStringAsync };
}

/**
 * Write the create-phase `.anychess` bytes to a stable app-local path.
 * Reads the bytes back and re-validates the envelope before returning.
 * Returns null when the runtime has no writable filesystem (web / tests).
 */
export async function writePersonalBackupCreateArtifact(
  filename: string,
  fileText: string,
): Promise<PersonalBackupCreateArtifact | null> {
  if (!fileText.trim()) return null;
  const decoded = await decodeAndValidateBackup(fileText);
  if (!decoded.ok) {
    throw new Error(`create_artifact_integrity:${decoded.issue}`);
  }
  const fs = resolveWritableBase();
  if (!fs) return null;
  const uri = `${fs.base}${LAST_CREATED_BACKUP_ARTIFACT_NAME}`;
  await fs.writeAsStringAsync(uri, fileText, { encoding: 'utf8' });
  const readBack = await fs.readAsStringAsync(uri, { encoding: 'utf8' });
  if (readBack !== fileText) {
    throw new Error('create_artifact_integrity:readback_mismatch');
  }
  const verified = await decodeAndValidateBackup(readBack);
  if (!verified.ok) {
    throw new Error(`create_artifact_integrity:${verified.issue}`);
  }
  return {
    filename,
    byteSize: utf8ByteLength(readBack),
    uri,
    artifactName: LAST_CREATED_BACKUP_ARTIFACT_NAME,
    verified: true,
  };
}
