/**
 * Durable personal-backup artifacts.
 *
 * Publication never overwrites the last validated file. A new generation is
 * written, read back and validated first; only then is the manifest switched.
 * Previous validated generations stay on disk. No automatic purge.
 */
import { sha256Hex, utf8ByteLength } from './integrity.ts';
import { decodeAndValidateBackup } from './format.ts';
import { ANYCHESS_BACKUP_EXTENSION } from './types.ts';
import {
  resolveBackupArtifactFs,
  type BackupArtifactFs,
} from './artifactFs.ts';

/** Previous single-file product path. Read only when the envelope owner matches. */
export const LAST_CREATED_BACKUP_ARTIFACT_NAME = `anychess-last-create${ANYCHESS_BACKUP_EXTENSION}`;

export const PERSONAL_BACKUP_STORE_DIR = 'anychess-personal-backup';

export type BackupManifest = {
  version: 1;
  ownerHash: string;
  current: string;
  previous: string | null;
};

export type RecoveredBackupArtifact = {
  filename: string;
  byteSize: number;
  uri: string;
  artifactName: string;
  ownerId: string;
  backupId: string;
  createdAtIso: string;
  fileText: string;
  verified: true;
  source: 'current' | 'previous' | 'legacy';
};

function joinUri(base: string, ...parts: string[]): string {
  const root = base.endsWith('/') ? base : `${base}/`;
  return root + parts.map((part) => part.replace(/^\/+|\/+$/g, '')).join('/');
}

export async function ownerStoreHash(ownerId: string): Promise<string> {
  return (await sha256Hex(`anychess.personalBackup.owner.${ownerId}`)).slice(0, 16);
}

function safeBackupId(backupId: string): string {
  const cleaned = backupId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return cleaned || 'backup';
}

async function readIfPresent(
  fs: BackupArtifactFs,
  uri: string,
): Promise<string | null> {
  try {
    if (fs.info) {
      const info = await fs.info(uri);
      if (!info.exists) return null;
    }
    return await fs.read(uri);
  } catch {
    return null;
  }
}

async function validateOwnedBackup(
  text: string,
  ownerId: string,
): Promise<RecoveredBackupArtifact | null> {
  const decoded = await decodeAndValidateBackup(text);
  if (!decoded.ok) return null;
  if (decoded.envelope.accountScope.ownerId !== ownerId) return null;
  return {
    filename: `AnyChess-${decoded.envelope.createdAtIso.slice(0, 10)}.anychess`,
    byteSize: utf8ByteLength(text),
    uri: '',
    artifactName: '',
    ownerId,
    backupId: decoded.envelope.backupId,
    createdAtIso: decoded.envelope.createdAtIso,
    fileText: text,
    verified: true,
    source: 'current',
  };
}

function parseManifest(raw: string | null, ownerHash: string): BackupManifest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as BackupManifest;
    if (
      parsed?.version !== 1 ||
      parsed.ownerHash !== ownerHash ||
      typeof parsed.current !== 'string' ||
      !parsed.current
    ) {
      return null;
    }
    return {
      version: 1,
      ownerHash,
      current: parsed.current,
      previous: typeof parsed.previous === 'string' ? parsed.previous : null,
    };
  } catch {
    return null;
  }
}

async function readGeneration(
  fs: BackupArtifactFs,
  dir: string,
  name: string,
  ownerId: string,
  source: RecoveredBackupArtifact['source'],
): Promise<RecoveredBackupArtifact | null> {
  const uri = joinUri(dir, name);
  const text = await readIfPresent(fs, uri);
  if (text == null) return null;
  const validated = await validateOwnedBackup(text, ownerId);
  if (!validated) return null;
  return { ...validated, uri, artifactName: name, source };
}

export async function recoverPersonalBackupArtifact(
  ownerId: string,
  fs: BackupArtifactFs | null = resolveBackupArtifactFs(),
): Promise<RecoveredBackupArtifact | null> {
  if (!fs || !ownerId) return null;
  const ownerHash = await ownerStoreHash(ownerId);
  const dir = joinUri(fs.base, PERSONAL_BACKUP_STORE_DIR, ownerHash);
  const manifest = parseManifest(
    await readIfPresent(fs, joinUri(dir, 'manifest.json')),
    ownerHash,
  );
  if (manifest) {
    const current = await readGeneration(
      fs,
      dir,
      manifest.current,
      ownerId,
      'current',
    );
    if (current) return current;
    if (manifest.previous) {
      const previous = await readGeneration(
        fs,
        dir,
        manifest.previous,
        ownerId,
        'previous',
      );
      if (previous) return previous;
    }
  }
  if (fs.list) {
    try {
      const names = await fs.list(dir);
      const generations = names
        .filter((name) => name.endsWith('.anychess'))
        .sort()
        .reverse();
      for (const name of generations) {
        const found = await readGeneration(fs, dir, name, ownerId, 'previous');
        if (found) return found;
      }
    } catch {
      /* listing unavailable: continue with the legacy product file */
    }
  }
  const legacyUri = joinUri(fs.base, LAST_CREATED_BACKUP_ARTIFACT_NAME);
  const legacyText = await readIfPresent(fs, legacyUri);
  if (legacyText == null) return null;
  const legacy = await validateOwnedBackup(legacyText, ownerId);
  if (!legacy) return null;
  return {
    ...legacy,
    uri: legacyUri,
    artifactName: LAST_CREATED_BACKUP_ARTIFACT_NAME,
    source: 'legacy',
  };
}

export async function publishPersonalBackupArtifact(input: {
  ownerId: string;
  filename: string;
  fileText: string;
  fs?: BackupArtifactFs | null;
}): Promise<RecoveredBackupArtifact> {
  const fs = input.fs === undefined ? resolveBackupArtifactFs() : input.fs;
  if (!fs) {
    throw new Error('create_artifact_missing');
  }
  const validated = await validateOwnedBackup(input.fileText, input.ownerId);
  if (!validated) {
    throw new Error('create_artifact_integrity:owner_or_envelope');
  }
  const ownerHash = await ownerStoreHash(input.ownerId);
  const storeRoot = joinUri(fs.base, PERSONAL_BACKUP_STORE_DIR);
  const dir = joinUri(storeRoot, ownerHash);
  if (fs.mkdir) {
    await fs.mkdir(storeRoot);
    await fs.mkdir(dir);
  }
  const generation = `g-${safeBackupId(validated.backupId)}.anychess`;
  const staging = `${generation}.staging`;
  const stagingUri = joinUri(dir, staging);
  const publishedUri = joinUri(dir, generation);
  await fs.write(stagingUri, input.fileText);
  const readBack = await fs.read(stagingUri);
  if (readBack !== input.fileText) {
    throw new Error('create_artifact_integrity:readback_mismatch');
  }
  const again = await validateOwnedBackup(readBack, input.ownerId);
  if (!again) {
    throw new Error('create_artifact_integrity:owner_or_envelope');
  }
  // Publish the validated staging file. Prefer rename when the backend allows
  // it so a crash cannot leave a half-written published generation.
  if (fs.move) {
    await fs.move(stagingUri, publishedUri);
  } else {
    await fs.write(publishedUri, readBack);
  }
  const publishedRead = await fs.read(publishedUri);
  if (publishedRead !== input.fileText) {
    throw new Error('create_artifact_integrity:readback_mismatch');
  }
  const manifestUri = joinUri(dir, 'manifest.json');
  const previousManifest = parseManifest(
    await readIfPresent(fs, manifestUri),
    ownerHash,
  );
  const nextManifest: BackupManifest = {
    version: 1,
    ownerHash,
    current: generation,
    previous:
      previousManifest?.current && previousManifest.current !== generation
        ? previousManifest.current
        : previousManifest?.previous ?? null,
  };
  // Switch the pointer only after the new generation is durable and valid.
  // The previous generation file is left untouched.
  await fs.write(manifestUri, JSON.stringify(nextManifest));
  return {
    ...again,
    filename: input.filename,
    uri: publishedUri,
    artifactName: generation,
    source: 'current',
  };
}

export async function inspectPersonalBackupArtifacts(
  ownerId: string | null,
  fs: BackupArtifactFs | null = resolveBackupArtifactFs(),
): Promise<{
  present: boolean;
  verified: boolean;
  byteSize: number | null;
  source: RecoveredBackupArtifact['source'] | null;
  fileCount: number;
  verifiedFileCount: number;
}> {
  const files = await inspectInternalBackupFiles(fs);
  if (!ownerId) {
    return {
      present: files.verifiedFileCount > 0,
      verified: files.verifiedFileCount > 0,
      byteSize: files.largestVerifiedBytes,
      source: files.verifiedFileCount > 0 ? 'previous' : null,
      fileCount: files.fileCount,
      verifiedFileCount: files.verifiedFileCount,
    };
  }
  const recovered = await recoverPersonalBackupArtifact(ownerId, fs);
  if (!recovered) {
    return {
      present: false,
      verified: false,
      byteSize: null,
      source: null,
      fileCount: files.fileCount,
      verifiedFileCount: files.verifiedFileCount,
    };
  }
  return {
    present: true,
    verified: true,
    byteSize: recovered.byteSize,
    source: recovered.source,
    fileCount: files.fileCount,
    verifiedFileCount: files.verifiedFileCount,
  };
}

/** Count internal backup files without returning owner ids or document bytes. */
export async function inspectInternalBackupFiles(
  fs: BackupArtifactFs | null = resolveBackupArtifactFs(),
): Promise<{
  fileCount: number;
  verifiedFileCount: number;
  largestVerifiedBytes: number | null;
}> {
  if (!fs) {
    return { fileCount: 0, verifiedFileCount: 0, largestVerifiedBytes: null };
  }
  let fileCount = 0;
  let verifiedFileCount = 0;
  let largestVerifiedBytes: number | null = null;
  const consider = async (uri: string) => {
    const text = await readIfPresent(fs, uri);
    if (text == null) return;
    fileCount += 1;
    const decoded = await decodeAndValidateBackup(text);
    if (!decoded.ok) return;
    verifiedFileCount += 1;
    const size = utf8ByteLength(text);
    largestVerifiedBytes =
      largestVerifiedBytes == null ? size : Math.max(largestVerifiedBytes, size);
  };
  await consider(joinUri(fs.base, LAST_CREATED_BACKUP_ARTIFACT_NAME));
  if (!fs.list) {
    return { fileCount, verifiedFileCount, largestVerifiedBytes };
  }
  try {
    const store = joinUri(fs.base, PERSONAL_BACKUP_STORE_DIR);
    const owners = await fs.list(store);
    for (const owner of owners) {
      const dir = joinUri(store, owner);
      let names: string[] = [];
      try {
        names = await fs.list(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (name.endsWith('.anychess')) await consider(joinUri(dir, name));
      }
    }
  } catch {
    /* store listing unavailable */
  }
  return { fileCount, verifiedFileCount, largestVerifiedBytes };
}
