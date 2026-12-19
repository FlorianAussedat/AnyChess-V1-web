/**
 * Pixel vc9: create can succeed while Android share only sends the filename.
 * These tests separate internal create, SAF export, and binary file share.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../../cloud/syncableKeys.ts';
import {
  setFileTransferRuntimeForTests,
  type FileTransferRuntime,
} from '../../files/chessFileTransfer.ts';
import { createPersonalBackup } from '../createBackup.ts';
import {
  LAST_CREATED_BACKUP_ARTIFACT_NAME,
  writePersonalBackupCreateArtifact,
} from '../createArtifact.ts';
import { transferPersonalBackupFile } from '../fileIo.ts';
import { decodeAndValidateBackup } from '../format.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function runtime(
  overrides: Partial<FileTransferRuntime> = {},
): FileTransferRuntime {
  return {
    platform: 'android',
    files: null,
    shareText: async () => 'shared',
    copyText: async () => true,
    ...overrides,
  };
}

async function validBackupText(): Promise<{ text: string; filename: string }> {
  const storage = new MemoryKeyValueStorage();
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID);
  const created = await createPersonalBackup({
    storage,
    omitProfile: true,
    compression: 'none',
  });
  const decoded = await decodeAndValidateBackup(created.fileText);
  assert.equal(decoded.ok, true);
  return { text: created.fileText, filename: created.filename };
}

afterEach(() => setFileTransferRuntimeForTests(null));

describe('personal backup create / SAF / share', () => {
  it('writes, reads back, and revalidates the internal create artifact', async () => {
    const { text, filename } = await validBackupText();
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          documentDirectory: 'file:///docs/',
          writeAsStringAsync: async (uri, value) => {
            disk.set(uri, value);
          },
          readAsStringAsync: async (uri) => disk.get(uri) ?? '',
        } as FileTransferRuntime['files'],
      }),
    );
    const artifact = await writePersonalBackupCreateArtifact(filename, text);
    assert.ok(artifact);
    assert.equal(artifact.verified, true);
    assert.equal(artifact.artifactName, 'current.anychess');
    assert.equal(disk.get(artifact.uri), text);
    assert.equal(artifact.byteSize, Buffer.byteLength(text, 'utf8'));
    assert.equal([...disk.keys()].some((uri) => uri.endsWith(LAST_CREATED_BACKUP_ARTIFACT_NAME)), false);
  });

  it('rejects an internal artifact whose read-back bytes differ', async () => {
    const { text, filename } = await validBackupText();
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          documentDirectory: 'file:///docs/',
          writeAsStringAsync: async () => {},
          readAsStringAsync: async () => `${text}\ncorrupt`,
        } as FileTransferRuntime['files'],
      }),
    );
    await assert.rejects(
      () => writePersonalBackupCreateArtifact(filename, text),
      /create_artifact_integrity:readback_mismatch/,
    );
  });

  it('marks SAF saved only after reading the written bytes back', async () => {
    const { text, filename } = await validBackupText();
    const disk = new Map<string, string>();
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          requestDirectoryPermissionsAsync: async () => ({
            granted: true,
            directoryUri: 'content://drive/folder',
          }),
          createSAFFileAsync: async (_dir, name) => `content://drive/folder/${name}`,
          writeAsStringAsync: async (uri, value) => {
            disk.set(uri, value);
          },
          readAsStringAsync: async (uri) => disk.get(uri) ?? '',
        },
      }),
    );
    const result = await transferPersonalBackupFile('file', filename, text);
    assert.equal(result.kind, 'saved');
    if (result.kind === 'saved') {
      assert.equal(disk.get(`content://drive/folder/${result.filename}`), text);
    }
  });

  it('does not claim SAF saved when the folder file cannot be read back', async () => {
    const { text, filename } = await validBackupText();
    let deleted = '';
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          requestDirectoryPermissionsAsync: async () => ({
            granted: true,
            directoryUri: 'content://drive/folder',
          }),
          createSAFFileAsync: async () => 'content://drive/folder/new.anychess',
          writeAsStringAsync: async () => {},
          readAsStringAsync: async () => 'not-the-backup',
          deleteAsync: async (uri) => {
            deleted = uri;
          },
        },
      }),
    );
    const result = await transferPersonalBackupFile('file', filename, text);
    assert.equal(result.kind, 'failed');
    assert.equal(deleted, 'content://drive/folder/new.anychess');
  });

  it('shares the binary file URI and never RN Share text of the filename', async () => {
    const { text, filename } = await validBackupText();
    const disk = new Map<string, string>();
    const shared: { uri: string; mimeType: string; dialogTitle: string }[] = [];
    let textShareCalls = 0;
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          cacheDirectory: 'file:///cache/',
          writeAsStringAsync: async (uri, value) => {
            disk.set(uri, value);
          },
          readAsStringAsync: async (uri) => disk.get(uri) ?? '',
        } as FileTransferRuntime['files'],
        shareText: async () => {
          textShareCalls += 1;
          return 'shared';
        },
        shareFile: async (uri, options) => {
          shared.push({ uri, ...options });
          return 'shared';
        },
      }),
    );
    const result = await transferPersonalBackupFile('share', filename, text);
    assert.equal(result.kind, 'sharedFile');
    assert.equal(textShareCalls, 0);
    assert.equal(shared.length, 1);
    assert.match(shared[0]!.uri, /^file:\/\/\/cache\/.*\.anychess$/);
    assert.equal(disk.get(shared[0]!.uri), text);
    assert.equal(shared[0]!.mimeType, 'application/x-anychess-backup');
  });

  it('does not treat a text share fallback as a successful file share', async () => {
    const { text, filename } = await validBackupText();
    let textShareCalls = 0;
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          cacheDirectory: 'file:///cache/',
          writeAsStringAsync: async () => {},
          readAsStringAsync: async () => text,
        } as FileTransferRuntime['files'],
        shareText: async () => {
          textShareCalls += 1;
          return 'shared';
        },
      }),
    );
    const result = await transferPersonalBackupFile('share', filename, text);
    assert.equal(result.kind, 'unavailable');
    assert.equal(textShareCalls, 0);
  });
});

describe('sauvegardes transfer status contract', () => {
  it('separates create, SAF export, and Android share from transfer:ok', () => {
    const src = readFileSync(join(mobileRoot, 'app/sauvegardes.tsx'), 'utf8');
    assert.match(src, /create:\$\{createPhase\}/);
    assert.match(src, /export:\$\{exportPhase\}/);
    assert.match(src, /share:\$\{sharePhase\}/);
    assert.match(src, /transfer:\$\{transferPhase\}/);
    assert.doesNotMatch(src, /transfer:ok/);
    assert.match(src, /sharePhase\('file'\)|setSharePhase\('file'\)/);
    assert.match(src, /setTransferPhase\('saved'\)/);
    assert.match(src, /setTransferPhase\('shared-file'\)/);
    assert.doesNotMatch(
      src,
      /transfer\.kind === 'saved' \|\| transfer\.kind === 'sharedFile'/,
    );
  });

  it('fileIo shares via expo-sharing marker and never Share.share message filename', () => {
    const src = readFileSync(join(mobileRoot, 'lib/personalBackup/fileIo.ts'), 'utf8');
    const transfer = readFileSync(
      join(mobileRoot, 'lib/files/chessFileTransfer.ts'),
      'utf8',
    );
    assert.match(src, /personal-backup-file-share/);
    assert.match(transfer, /expo-sharing/);
    assert.match(transfer, /Sharing\.shareAsync/);
    assert.doesNotMatch(src, /Share\.share/);
    assert.doesNotMatch(src, /message:\s*name/);
    assert.doesNotMatch(src, /runtime\.shareText\(text\)/);
  });
});
