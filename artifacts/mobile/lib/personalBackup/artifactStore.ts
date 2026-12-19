/**
 * Versioned personal-backup files.
 * A new write never overwrites the last validated copy in place.
 * Recovery reads files only and checks the envelope owner.
 */
import { fileTransferRuntime } from '../files/chessFileTransfer.ts';
import { sha256Hex, utf8ByteLength } from './integrity.ts';
import { decodeAndValidateBackup } from './format.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';

export const LAST_CREATED_BACKUP_ARTIFACT_NAME = `anychess-last-create${ANYCHESS_BACKUP_EXTENSION}`;

export type PersonalBackupCreateArtifact = {
  filename: string;
  byteSize: number;
  uri: string;
  artifactName: string;
  ownerId: string;
  verified: true;
  generation: 'current' | 'previous' | 'legacy';
};

type WritableFs = {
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
};

function resolveWritableBase(): WritableFs | null {
  const runtime = fileTransferRuntime();
  const nativeFs = runtime.files as
    | (NonNullable<typeof runtime.files> & {
        documentDirectory?: string | null;
        cacheDirectory?: string | null;
      })
    | null;
  let writeAsStringAsync = nativeFs?.writeAsStringAsync;
  let readAsStringAsync = nativeFs?.readAsStringAsync;
  let base = nativeFs?.documentDirectory ?? nativeFs?.cacheDirectory ?? null;
  try {
    const expoFs = require('expo-file-system') as {
      cacheDirectory?: string | null;
      documentDirectory?: string | null;
      writeAsStringAsync?: WritableFs['writeAsStringAsync'];
      readAsStringAsync?: WritableFs['readAsStringAsync'];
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

async function ownerFolder(ownerId: string): Promise<string> {
  return `anychess-backups/${(await sha256Hex(ownerId)).slice(0, 16)}/`;
}

async function readText(fs: WritableFs, uri: string): Promise<string | null> {
  try {
    const text = await fs.readAsStringAsync(uri, { encoding: 'utf8' });
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

async function readValidated(
  fs: WritableFs,
  uri: string,
  ownerId: string,
  generation: PersonalBackupCreateArtifact['generation'],
  filename: string,
): Promise<PersonalBackupCreateArtifact | null> {
  const text = await readText(fs, uri);
  if (!text) return null;
  const decoded = await decodeAndValidateBackup(text);
  if (!decoded.ok || decoded.envelope.accountScope.ownerId !== ownerId) return null;
  return {
    filename,
    byteSize: utf8ByteLength(text),
    uri,
    artifactName: uri.slice(uri.lastIndexOf('/') + 1),
    ownerId,
    verified: true,
    generation,
  };
}

export async function writePersonalBackupCreateArtifact(
  filename: string,
  fileText: string,
  ownerId?: string,
): Promise<PersonalBackupCreateArtifact | null> {
  if (!fileText.trim()) return null;
  const decoded = await decodeAndValidateBackup(fileText);
  if (!decoded.ok) {
    throw new Error(`create_artifact_integrity:${decoded.issue}`);
  }
  const owner = ownerId ?? decoded.envelope.accountScope.ownerId;
  if (decoded.envelope.accountScope.ownerId !== owner) {
    throw new Error('create_artifact_owner_mismatch');
  }
  const fs = resolveWritableBase();
  if (!fs) return null;
  const folder = `${fs.base}${await ownerFolder(owner)}`;
  const staging = `${folder}staging${ANYCHESS_BACKUP_EXTENSION}`;
  const current = `${folder}current${ANYCHESS_BACKUP_EXTENSION}`;
  const previous = `${folder}previous${ANYCHESS_BACKUP_EXTENSION}`;

  await fs.writeAsStringAsync(staging, fileText, { encoding: 'utf8' });
  const staged = await fs.readAsStringAsync(staging, { encoding: 'utf8' });
  if (staged !== fileText) {
    throw new Error('create_artifact_integrity:readback_mismatch');
  }
  const stagedCheck = await decodeAndValidateBackup(staged);
  if (!stagedCheck.ok) {
    throw new Error(`create_artifact_integrity:${stagedCheck.issue}`);
  }

  const existing = await readText(fs, current);
  if (existing) {
    const existingCheck = await decodeAndValidateBackup(existing);
    if (existingCheck.ok && existingCheck.envelope.accountScope.ownerId === owner) {
      await fs.writeAsStringAsync(previous, existing, { encoding: 'utf8' });
      const copied = await fs.readAsStringAsync(previous, { encoding: 'utf8' });
      if (copied !== existing) {
        throw new Error('create_artifact_integrity:previous_copy_mismatch');
      }
    }
  }

  await fs.writeAsStringAsync(current, staged, { encoding: 'utf8' });
  const published = await readValidated(fs, current, owner, 'current', filename);
  if (!published || (await readText(fs, current)) !== staged) {
    throw new Error('create_artifact_integrity:publish_mismatch');
  }
  return published;
}

export async function readRecoverablePersonalBackup(
  ownerId: string,
  filename = LAST_CREATED_BACKUP_ARTIFACT_NAME,
): Promise<(PersonalBackupCreateArtifact & { fileText: string }) | null> {
  const fs = resolveWritableBase();
  if (!fs) return null;
  const folder = `${fs.base}${await ownerFolder(ownerId)}`;
  const candidates: Array<{
    uri: string;
    generation: PersonalBackupCreateArtifact['generation'];
  }> = [
    { uri: `${folder}current${ANYCHESS_BACKUP_EXTENSION}`, generation: 'current' },
    { uri: `${folder}previous${ANYCHESS_BACKUP_EXTENSION}`, generation: 'previous' },
    { uri: `${fs.base}${LAST_CREATED_BACKUP_ARTIFACT_NAME}`, generation: 'legacy' },
  ];
  for (const candidate of candidates) {
    const artifact = await readValidated(
      fs,
      candidate.uri,
      ownerId,
      candidate.generation,
      filename,
    );
    if (!artifact) continue;
    const fileText = await readText(fs, candidate.uri);
    if (!fileText) continue;
    return { ...artifact, fileText };
  }
  return null;
}
