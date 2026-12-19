/**
 * DIA-01 … DIA-10 — autonomous read-only diagnostic.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { inspectStorage } from '../storageDiagnostics.ts';
import {
  autonomousDiagnosticText,
  runAutonomousStorageDiagnostic,
} from '../autonomousDiagnostic.ts';
import { storageReportText } from '../storageReportText.ts';
import { translate } from '../../i18n/messages.ts';
import { StorageKeys } from '../StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../../cloud/syncableKeys.ts';
import { STORAGE_CATEGORY_BY_KEY } from '../storageCategories.ts';
import { createMemoryBackupFs } from '../../personalBackup/artifactFs.ts';
import { publishPersonalBackupArtifact } from '../../personalBackup/artifactStore.ts';
import { createPersonalBackup } from '../../personalBackup/createBackup.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../../cloud/syncableKeys.ts';

class CountingStorage extends MemoryKeyValueStorage {
  writes = 0;
  failEnumerate = false;
  failKey: string | null = null;
  hangMs = 0;
  override async setItem(key: string, value: string) {
    this.writes += 1;
    await super.setItem(key, value);
  }
  override async getAllKeys() {
    if (this.failEnumerate) throw new Error('getAllKeys failed');
    if (this.hangMs) await new Promise((resolve) => setTimeout(resolve, this.hangMs));
    return super.getAllKeys();
  }
  override async getItem(key: string) {
    if (this.failKey && key === this.failKey) throw new Error('unreadable');
    return super.getItem(key);
  }
}

describe('DIA autonomous diagnostic', () => {
  it('DIA-01 report remains available when every write is forbidden', async () => {
    const raw = new CountingStorage();
    await raw.setItem(StorageKeys.repertoires.key, 'doc');
    const writes = raw.writes;
    raw.setItem = async () => {
      throw new Error('writes forbidden');
    };
    const report = await runAutonomousStorageDiagnostic({ storage: raw });
    assert.ok(report.storage);
    assert.equal(report.writes, 0);
    assert.equal(raw.writes, writes);
    assert.notEqual(report.status, 'unavailable');
  });

  it('DIA-02 getAllKeys rejection still yields a partial report', async () => {
    const raw = new CountingStorage();
    raw.failEnumerate = true;
    const report = await inspectStorage(raw);
    assert.equal(report.keyEnumerationAvailable, false);
    assert.equal(report.partial, true);
    assert.equal(report.cleanupAllowed, false);
    const autonomous = await runAutonomousStorageDiagnostic({ storage: raw });
    assert.equal(autonomous.status, 'partial');
  });

  it('DIA-03 one unreadable key does not hide the other categories', async () => {
    const raw = new CountingStorage();
    await raw.setItem(StorageKeys.repertoires.key, 'openings-doc');
    await raw.setItem(StorageKeys.userPreferences.key, 'prefs-doc');
    raw.failKey = StorageKeys.repertoires.key;
    const report = await inspectStorage(raw);
    assert.equal(report.unreadableRows, 1);
    const prefs = report.categories.find((row) => row.category === 'storage.preferences');
    assert.ok(prefs);
    assert.equal(prefs.unreadable, false);
    assert.ok(prefs.bytes > 0);
  });

  it('DIA-04 a blocked native read ends within the timeout', async () => {
    const raw = new CountingStorage();
    raw.hangMs = 250;
    const started = Date.now();
    const report = await runAutonomousStorageDiagnostic({
      storage: raw,
      timeoutMs: 40,
    });
    assert.ok(Date.now() - started < 1000);
    assert.equal(report.storage?.timedOut, true);
    assert.equal(report.status === 'partial' || report.status === 'unavailable', true);
  });

  it('DIA-05 thousands of blocks report observable progress', async () => {
    const raw = new MemoryKeyValueStorage();
    for (let i = 0; i < 1200; i++) {
      await raw.setItem(`anychess.storage.pool.v1.chunks.block${i}.0`, 'x');
    }
    const seen: number[] = [];
    await inspectStorage(raw, () => true, {
      onProgress: (progress) => seen.push(progress.done),
    });
    assert.ok(seen.length > 10);
    assert.equal(seen[0], 0);
    assert.ok(seen[seen.length - 1]! >= 1000);
  });

  it('DIA-06 openings SQLite unavailable still returns the AsyncStorage report', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem(StorageKeys.userPreferences.key, 'prefs');
    const report = await runAutonomousStorageDiagnostic({
      storage: raw,
      probe: {
        openingsDb: async () => {
          throw new Error('sqlite unavailable');
        },
      },
    });
    assert.ok(report.storage);
    assert.equal(report.physical.openingsDb.status, 'unavailable');
    assert.notEqual(report.status, 'unavailable');
  });

  it('DIA-07 AsyncStorage unavailable still reports backup files', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID);
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );
    const created = await createPersonalBackup({
      storage,
      omitProfile: true,
      compression: 'none',
    });
    const fs = createMemoryBackupFs();
    await publishPersonalBackupArtifact({
      ownerId: GUEST_OWNER_ID,
      filename: created.filename,
      fileText: created.fileText,
      fs,
    });
    const broken = new CountingStorage();
    broken.failEnumerate = true;
    broken.getItem = async () => {
      throw new Error('AsyncStorage unavailable');
    };
    const report = await runAutonomousStorageDiagnostic({
      storage: broken,
      fs,
    });
    // Owner cannot be read, so export stays isolated. The file probe still
    // reports presence without revealing owner ids.
    assert.equal(report.physical.asyncStorage.status, 'unavailable');
    assert.ok(report.steps.some((step) => step.phase === 'backupArtifact'));
    assert.equal(report.backupArtifact.present, true);
    assert.equal(report.backupArtifact.verified, true);
    assert.doesNotMatch(JSON.stringify(report.backupArtifact), /guest|owner/i);
    const owned = await runAutonomousStorageDiagnostic({
      storage,
      fs,
    });
    assert.equal(owned.backupArtifact.present, true);
    assert.equal(owned.backupArtifact.verified, true);
  });

  it('DIA-08 French and English category names follow the key map', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem(StorageKeys.openingEnrichments.key, 'e');
    await raw.setItem(StorageKeys.userPreferences.key, 'p');
    const report = await inspectStorage(raw);
    assert.equal(report.categories.length, SYNCABLE_STORAGE_KEYS.length);
    for (const key of SYNCABLE_STORAGE_KEYS) {
      assert.ok(STORAGE_CATEGORY_BY_KEY[key], key);
    }
    const fr = storageReportText(report, (key, vars) => translate('fr', key, vars));
    const en = storageReportText(report, (key, vars) => translate('en', key, vars));
    assert.match(fr, /Enrichissements d’ouverture/);
    assert.match(fr, /Préférences/);
    assert.match(en, /Opening enrichments/);
    assert.match(en, /Preferences/);
    assert.doesNotMatch(fr, /storage\.enrichments/);
  });

  it('DIA-09 synthetic personal content never appears in the report', async () => {
    const raw = new AsyncKeyValueStorage(new MemoryKeyValueStorage());
    await raw.setItem(StorageKeys.repertoires.key, 'PRIVATE_PGN_CONTENT');
    await raw.setItem(CLOUD_ACTIVE_USER_KEY, 'PRIVATE_OWNER');
    const report = await runAutonomousStorageDiagnostic({ storage: raw });
    const text = autonomousDiagnosticText(
      report,
      report.storage
        ? storageReportText(report.storage, (key, vars) => translate('fr', key, vars))
        : '',
    );
    assert.doesNotMatch(text, /PRIVATE_PGN_CONTENT|PRIVATE_OWNER|anychess\.repertoire/);
  });

  it('DIA-10 diagnostic performs zero storage writes', async () => {
    const raw = new CountingStorage();
    await raw.setItem(StorageKeys.gameLibrary.key, 'games');
    const writes = raw.writes;
    const keys = await raw.getAllKeys();
    await runAutonomousStorageDiagnostic({ storage: raw });
    assert.equal(raw.writes, writes);
    assert.deepEqual(await raw.getAllKeys(), keys);
  });
});
