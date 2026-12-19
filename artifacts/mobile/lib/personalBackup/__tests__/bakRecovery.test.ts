/**
 * BAK-01 … BAK-09 — durable personal backup recovery.
 * Behavioral tests: no source-string assertions.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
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
import { decodeAndValidateBackup } from '../format.ts';
import { restorePersonalBackup } from '../restoreBackup.ts';
import {
  createMemoryBackupFs,
  setBackupArtifactFsForTests,
} from '../artifactFs.ts';
import {
  LAST_CREATED_BACKUP_ARTIFACT_NAME,
  publishPersonalBackupArtifact,
  recoverPersonalBackupArtifact,
} from '../artifactStore.ts';
import {
  createAndPublishPersonalBackup,
  recoverLastValidatedBackup,
  recoverOwnedBackupForTransfer,
  transferRecoveredBackup,
} from '../recoverySession.ts';
import {
  PERSONAL_BACKUP_LAST_EXPORT_KEY,
  readLastPersonalBackupMeta,
  writeLastPersonalBackupMeta,
} from '../lastBackupMeta.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';

function runtime(overrides: Partial<FileTransferRuntime> = {}): FileTransferRuntime {
  return {
    platform: 'android',
    files: null,
    shareText: async () => 'shared',
    copyText: async () => true,
    ...overrides,
  };
}

class QuotaStorage extends MemoryKeyValueStorage {
  failWrites = false;
  failReads = false;
  override async setItem(key: string, value: string): Promise<void> {
    if (this.failWrites) {
      throw new Error('database or disk is full (code 13 SQLITE_FULL)');
    }
    await super.setItem(key, value);
  }
  override async getItem(key: string): Promise<string | null> {
    if (this.failReads) throw new Error('AsyncStorage unavailable');
    return super.getItem(key);
  }
}

function validRepertoire(marker: string) {
  return JSON.stringify({
    version: 2,
    folders: [
      {
        id: 'fold-root',
        name: marker,
        parentId: null,
        side: 'black',
        enabled: true,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
    ],
    files: [
      {
        id: 'file-1',
        folderId: 'fold-root',
        filename: `${marker}.pgn`,
        displayName: marker,
        importedAt: '2024-01-01T00:00:00.000Z',
        pgnText: '[White "W"]\n[Black "B"]\n\n1. e4 c5 *',
        summary: {
          gameCount: 1,
          positionCount: 2,
          branchCount: 1,
          parseSucceeded: true,
          errors: [],
          warnings: [],
        },
        enabled: true,
      },
    ],
  });
}

async function seedGuest(storage: MemoryKeyValueStorage, marker: string) {
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID);
  await storage.setItem(StorageKeys.repertoires.key, validRepertoire(marker));
}

afterEach(() => {
  setBackupArtifactFsForTests(undefined);
  setFileTransferRuntimeForTests(null);
});

describe('BAK recovery guarantees', () => {
  it('legacy metadata remains readable when writes are refused', async () => {
    const storage = new QuotaStorage();
    await seedGuest(storage, 'legacy-meta');
    await storage.setItem(
      PERSONAL_BACKUP_LAST_EXPORT_KEY,
      JSON.stringify({
        version: 1,
        backupId: 'legacy-backup',
        createdAtIso: '2026-01-01T00:00:00.000Z',
        filename: 'AnyChess-2026-01-01.anychess',
        byteSize: 12,
        ownerId: GUEST_OWNER_ID,
        inventory: {
          folderCount: 0,
          fileCount: 0,
          lineCount: 0,
          sheetCount: 0,
          attemptCount: 0,
          gameCount: 0,
          preferencesIncluded: false,
          docKeyCount: 0,
        },
      }),
    );
    const writesBefore = storage.failWrites;
    storage.failWrites = true;
    const meta = await readLastPersonalBackupMeta(storage);
    assert.equal(meta?.backupId, 'legacy-backup');
    storage.failWrites = writesBefore;
  });

  it('BAK-01 metadata SQLITE_FULL still leaves a validated exportable artifact', async () => {
    const storage = new QuotaStorage();
    await seedGuest(storage, 'bak01');
    const fs = createMemoryBackupFs();
    setBackupArtifactFsForTests(fs);
    storage.failWrites = true;
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    // createPersonalBackup only reads; publication must succeed without metadata writes.
    const artifact = await publishPersonalBackupArtifact({
      ownerId: created.meta.ownerId,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    await assert.rejects(() =>
      writeLastPersonalBackupMeta(storage, created.meta),
    );
    const recovered = await recoverLastValidatedBackup({
      storage,
      ownerId: GUEST_OWNER_ID,
      fs,
    });
    assert.ok(recovered);
    assert.equal(recovered.fileText, artifact.fileText);
    let exported = '';
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          requestDirectoryPermissionsAsync: async () => ({
            granted: true,
            directoryUri: 'content://drive/folder',
          }),
          createSAFFileAsync: async (_dir: string, name: string) =>
            `content://drive/folder/${name}`,
          writeAsStringAsync: async (_uri: string, value: string) => {
            exported = value;
          },
          readAsStringAsync: async () => exported,
        } as FileTransferRuntime['files'],
      }),
    );
    const result = await transferRecoveredBackup('file', recovered, GUEST_OWNER_ID);
    assert.equal(result.kind, 'saved');
    assert.equal(exported, artifact.fileText);
  });

  it('BAK-02 existing file remains recoverable when AsyncStorage reads fail', async () => {
    const storage = new QuotaStorage();
    await seedGuest(storage, 'bak02');
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    storage.failReads = true;
    const recovered = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.ok(recovered);
    assert.equal(recovered.verified, true);
    assert.equal(recovered.ownerId, GUEST_OWNER_ID);
  });

  it('BAK-03 share stays independent when SAF is unavailable', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'bak03');
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const artifact = await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    let sharedUri = '';
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          cacheDirectory: 'file:///cache/',
          writeAsStringAsync: async () => {},
          readAsStringAsync: async () => artifact.fileText,
        } as FileTransferRuntime['files'],
        shareFile: async (uri) => {
          sharedUri = uri;
          return 'shared';
        },
      }),
    );
    const saf = await transferRecoveredBackup('file', artifact, GUEST_OWNER_ID);
    assert.equal(saf.kind, 'unavailable');
    const shared = await transferRecoveredBackup('share', artifact, GUEST_OWNER_ID);
    assert.equal(shared.kind, 'sharedFile');
    assert.ok(sharedUri);
    const still = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.equal(still?.fileText, artifact.fileText);
  });

  it('BAK-04 SAF cancel preserves the internal validated file', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'bak04');
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const artifact = await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    setFileTransferRuntimeForTests(
      runtime({
        files: {
          requestDirectoryPermissionsAsync: async () => ({ granted: false }),
          createSAFFileAsync: async () => 'content://drive/folder/cancelled.anychess',
          writeAsStringAsync: async () => {},
        } as FileTransferRuntime['files'],
      }),
    );
    const result = await transferRecoveredBackup('file', artifact, GUEST_OWNER_ID);
    assert.equal(result.kind, 'cancelled');
    const still = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.equal(still?.fileText, artifact.fileText);
  });

  it('BAK-05 interrupted publication keeps the last valid copy', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'bak05-a');
    const fs = createMemoryBackupFs();
    const first = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const published = await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: first.filename,
      fileText: first.fileText,
      fs,
    });
    await seedGuest(storage, 'bak05-b');
    const second = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const originalWrite = fs.write.bind(fs);
    fs.write = async (uri, text) => {
      if (uri.endsWith('manifest.json') && text.includes(second.meta.backupId) === false) {
        // allow first manifest
      }
      if (uri.includes('.staging') && text === second.fileText) {
        await originalWrite(uri, text);
        throw new Error('interrupted');
      }
      await originalWrite(uri, text);
    };
    await assert.rejects(() =>
      publishPersonalBackupArtifact({
        ownerId: GUEST_OWNER_ID,
        filename: second.filename,
        fileText: second.fileText,
        fs,
      }),
    );
    const recovered = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.equal(recovered?.fileText, published.fileText);
  });

  it('BAK-06 corrupted file is refused', async () => {
    const fs = createMemoryBackupFs();
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'bak06');
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const artifact = await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    fs.disk.set(artifact.uri, `${artifact.fileText}corrupt`);
    const recovered = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.equal(recovered, null);
    const decoded = await decodeAndValidateBackup(`${created.fileText}nope`);
    assert.equal(decoded.ok, false);
  });

  it('BAK-07 restart after metadata failure still finds the previous artifact', async () => {
    const storage = new QuotaStorage();
    await seedGuest(storage, 'bak07');
    const fs = createMemoryBackupFs();
    setBackupArtifactFsForTests(fs);
    const first = await createAndPublishPersonalBackup({
      storage,
      fs,
      includeScore: false,
    });
    storage.failWrites = true;
    const second = await createAndPublishPersonalBackup({
      storage,
      fs,
      includeScore: false,
    });
    assert.equal(second.metadata, 'failed');
    // Simulate process restart: recovery uses the file store, not AsyncStorage writes.
    const recovered = await recoverLastValidatedBackup({
      storage,
      ownerId: GUEST_OWNER_ID,
      fs,
    });
    assert.ok(recovered);
    assert.equal(recovered.verified, true);
    assert.ok(
      recovered.backupId === second.artifact.backupId ||
        recovered.backupId === first.artifact.backupId,
    );
  });

  it('legacy last-create file is recovered only for the matching owner', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'legacy-file');
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const fs = createMemoryBackupFs();
    fs.disk.set(
      `${fs.base}${LAST_CREATED_BACKUP_ARTIFACT_NAME}`,
      created.fileText,
    );
    const recovered = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.equal(recovered?.source, 'legacy');
    assert.equal(recovered?.fileText, created.fileText);
    const other = await recoverPersonalBackupArtifact('alice', fs);
    assert.equal(other, null);
  });

  it('BAK-08 account isolation refuses another owner artifact', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'alice');
    await storage.setItem(StorageKeys.repertoires.key, validRepertoire('alice'));
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    await publishPersonalBackupArtifact({
      ownerId: 'alice',
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    const bob = await recoverPersonalBackupArtifact('bob', fs);
    assert.equal(bob, null);
    const alice = await recoverPersonalBackupArtifact('alice', fs);
    assert.ok(alice);
    const leaked = await transferRecoveredBackup('share', alice, 'bob');
    assert.equal(leaked.kind, 'failed');
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'bob');
    const transfer = await recoverOwnedBackupForTransfer({ storage, fs });
    assert.equal(transfer, null);
  });

  it('export refuses recovery when the active owner cannot be read', async () => {
    const storage = new QuotaStorage();
    await seedGuest(storage, 'owner-unreadable');
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    storage.failReads = true;
    const transfer = await recoverOwnedBackupForTransfer({ storage, fs });
    assert.equal(transfer, null);
    const present = await recoverPersonalBackupArtifact(GUEST_OWNER_ID, fs);
    assert.ok(present);
  });

  it('BAK-09 isolated restore keeps inventory and document content', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedGuest(storage, 'bak09-original');
    const fs = createMemoryBackupFs();
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const artifact = await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    const isolated = new MemoryKeyValueStorage();
    await isolated.setItem(CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID);
    let hold = false;
    const report = await restorePersonalBackup({
      storage: isolated,
      raw: artifact.fileText,
      expectedOwnerId: GUEST_OWNER_ID,
      syncControl: {
        beginHold: () => {
          hold = true;
        },
        quiesce: async () => {
          hold = true;
        },
        releaseHold: () => {
          hold = false;
        },
        currentOwnerId: async () => GUEST_OWNER_ID,
        isHeld: () => hold,
      },
    });
    assert.equal(report.ok, true);
    const restored = await isolated.getItem(StorageKeys.repertoires.key);
    assert.equal(restored, await storage.getItem(StorageKeys.repertoires.key));
    const decoded = await decodeAndValidateBackup(artifact.fileText);
    assert.equal(decoded.ok, true);
    if (decoded.ok) {
      assert.equal(decoded.envelope.inventory.docKeyCount, created.meta.inventory.docKeyCount);
    }
  });
});
