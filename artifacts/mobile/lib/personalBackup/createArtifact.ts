/**
 * Persist a validated personal backup create output to app-local storage.
 * This proves the create phase independently of Android SAF / Share transfer.
 * Does not claim a user-visible export succeeded — transfer remains separate.
 *
 * Publication writes a new generation and keeps the previous validated file.
 */
import { decodeAndValidateBackup } from './format.ts';
import {
  LAST_CREATED_BACKUP_ARTIFACT_NAME,
  publishPersonalBackupArtifact,
} from './artifactStore.ts';
import { resolveBackupArtifactFs } from './artifactFs.ts';

export { LAST_CREATED_BACKUP_ARTIFACT_NAME };

export type PersonalBackupCreateArtifact = {
  filename: string;
  byteSize: number;
  uri: string;
  artifactName: string;
  verified: true;
};

/**
 * Write the create-phase `.anychess` bytes to an owner-scoped generation.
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
  const fs = resolveBackupArtifactFs();
  if (!fs) return null;
  const published = await publishPersonalBackupArtifact({
    ownerId: decoded.envelope.accountScope.ownerId,
    filename,
    fileText,
    fs,
  });
  return {
    filename: published.filename,
    byteSize: published.byteSize,
    uri: published.uri,
    artifactName: published.artifactName,
    verified: true,
  };
}
