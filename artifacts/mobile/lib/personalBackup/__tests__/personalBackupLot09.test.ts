/**
 * Lot 09 — personal .anychess backup / restore behavioural tests.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../../cloud/syncableKeys.ts';
import {
  buildEnvelope,
  encodeBackupFile,
  decodeAndValidateBackup,
} from '../format.ts';
import { docsIntegrityDigest } from '../integrity.ts';
import { createPersonalBackup } from '../createBackup.ts';
import {
  previewPersonalBackup,
  restorePersonalBackup,
} from '../restoreBackup.ts';
import {
  ANYCHESS_BACKUP_FORMAT_VERSION,
  ANYCHESS_BACKUP_MAGIC,
} from '../types.ts';

function syncControl(storage: MemoryKeyValueStorage) {
  let hold = false;
  return {
    beginHold: () => {
      hold = true;
    },
    releaseHold: () => {
      hold = false;
    },
    currentOwnerId: async () =>
      (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID,
    isHeld: () => hold,
  };
}

async function seedWorkspace(
  storage: MemoryKeyValueStorage,
  opts?: { ownerId?: string; withGames?: boolean },
) {
  const owner = opts?.ownerId ?? GUEST_OWNER_ID;
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  const repertoire = {
    version: 2,
    folders: [
      {
        id: 'fold-root',
        name: 'Sicilienne',
        parentId: null,
        side: 'black',
        enabled: true,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
      {
        id: 'fold-child',
        name: 'Najdorf',
        parentId: 'fold-root',
        side: 'black',
        enabled: true,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
    ],
    files: [
      {
        id: 'file-1',
        folderId: 'fold-child',
        filename: 'najdorf.pgn',
        displayName: 'Najdorf main',
        importedAt: '2024-01-01T00:00:00.000Z',
        pgnText:
          '[White "W"]\n[Black "B"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *',
        summary: {
          gameCount: 1,
          positionCount: 10,
          branchCount: 1,
          parseSucceeded: true,
          errors: [],
          warnings: [],
        },
        enabled: true,
      },
    ],
  };
  await storage.setItem(StorageKeys.repertoires.key, JSON.stringify(repertoire));
  await storage.setItem(
    StorageKeys.openingFolderSheets.key,
    JSON.stringify({
      version: 1,
      sheets: {
        'fold-child': {
          folderId: 'fold-child',
          updatedAt: '2024-01-01T00:00:00.000Z',
          sections: [{ id: 's1', title: 'Ideas', body: 'Break with e5' }],
        },
      },
    }),
  );
  const pathId =
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1|e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6';
  await storage.setItem(
    StorageKeys.openingReviewLineActivation.key,
    JSON.stringify({
      version: 1,
      migratedAt: '2024-01-01T00:00:00.000Z',
      lines: {
        [`file-1:${pathId}`]: {
          activated: false,
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
      },
    }),
  );
  await storage.setItem(
    StorageKeys.openingLineMastery.key,
    JSON.stringify({
      version: 1,
      lines: {
        [`file-1:${pathId}`]: {
          recent: [],
          totalAttempts: 3,
          totalSuccesses: 2,
          lastRevisionAt: '2024-02-01T00:00:00.000Z',
        },
      },
    }),
  );
  await storage.setItem(
    StorageKeys.openingStatsMeta.key,
    JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-02'],
      tombstones: [],
      updatedAt: '2024-02-01T00:00:00.000Z',
    }),
  );
  await storage.setItem(
    'anychess.openingStats.batch.2024-02.v1',
    JSON.stringify({
      schemaVersion: 1,
      month: '2024-02',
      events: [
        { id: 'ev1', type: 'attempt', at: '2024-02-01T00:00:00.000Z' },
        { id: 'ev2', type: 'attempt', at: '2024-02-02T00:00:00.000Z' },
      ],
      sessions: [{ id: 'sess1' }],
    }),
  );
  await storage.setItem(
    StorageKeys.userPreferences.key,
    JSON.stringify({
      version: 1,
      language: 'fr',
      chessNotation: 'fr',
      voiceEnabled: true,
      coordinatesEnabled: true,
      voiceSpeed: 5,
      updatedAt: '2024-01-01T00:00:00.000Z',
    }),
  );
  if (opts?.withGames !== false) {
    await storage.setItem(
      StorageKeys.gameLibrary.key,
      JSON.stringify({
        version: 2,
        folders: [],
        games: [
          {
            id: 'game-1',
            fingerprint: 'fp-game-1',
            headers: { white: 'A', black: 'B' },
            initialFen:
              'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
            moves: [{ ply: 1, san: 'e4', fenAfter: 'x' }],
            hasVariations: false,
            source: { importedAt: 1, rawPgn: '1. e4 *' },
          },
        ],
      }),
    );
  }
}

describe('Lot 09 format encode/decode', () => {
  it('round-trips gzip wire format with integrity', () => {
    const docs = {
      [StorageKeys.userPreferences.key]: '{"version":1}',
      [StorageKeys.repertoires.key]: JSON.stringify({
        version: 2,
        folders: [],
        files: [],
      }),
    };
    const envelope = buildEnvelope({
      docs,
      inventory: {
        folderCount: 0,
        fileCount: 0,
        lineCount: 0,
        sheetCount: 0,
        attemptCount: 0,
        gameCount: 0,
        preferencesIncluded: true,
        docKeyCount: 2,
      },
      accountScope: { ownerId: 'guest' },
      compression: 'gzip',
    });
    const file = encodeBackupFile(envelope);
    assert.match(file, /^ANYCHESS1\ngzip:/);
    const decoded = decodeAndValidateBackup(file);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    assert.equal(decoded.envelope.magic, ANYCHESS_BACKUP_MAGIC);
    assert.equal(decoded.envelope.formatVersion, ANYCHESS_BACKUP_FORMAT_VERSION);
    assert.equal(decoded.envelope.encrypted, false);
    assert.equal(
      decoded.envelope.integrity.digest,
      docsIntegrityDigest(decoded.envelope.docs),
    );
  });

  it('rejects corrupt, incompatible and tampered payloads', () => {
    assert.equal(decodeAndValidateBackup('not-a-backup').ok, false);
    const docs = {
      [StorageKeys.repertoires.key]: '{"version":2,"folders":[],"files":[]}',
    };
    const env = buildEnvelope({
      docs,
      inventory: {
        folderCount: 0,
        fileCount: 0,
        lineCount: 0,
        sheetCount: 0,
        attemptCount: 0,
        gameCount: 0,
        preferencesIncluded: false,
        docKeyCount: 1,
      },
      accountScope: { ownerId: 'guest' },
      compression: 'none',
    });
    const badVersion = {
      ...env,
      formatVersion: 99 as never,
    };
    assert.equal(
      decodeAndValidateBackup(encodeBackupFile(badVersion as never)).ok,
      false,
    );
    const tampered = {
      ...env,
      docs: {
        ...env.docs,
        [StorageKeys.repertoires.key]: '{"version":2,"folders":[{"id":"x"}],"files":[]}',
      },
    };
    const wire = encodeBackupFile(tampered);
    const decoded = decodeAndValidateBackup(wire);
    assert.equal(decoded.ok, false);
  });
});

describe('Lot 09 create → restore semantic equality', () => {
  it('exports and restores repertoire, sheets, activation, stats, games, prefs', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'user-a' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    assert.ok(created.byteSize > 0);
    assert.ok(created.meta.inventory.folderCount >= 2);
    assert.ok(created.meta.inventory.fileCount >= 1);
    assert.ok(created.meta.inventory.gameCount >= 1);
    assert.equal(created.meta.inventory.preferencesIncluded, true);

    // Wipe live data then restore.
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );
    await storage.removeItem(StorageKeys.gameLibrary.key);
    await storage.removeItem(StorageKeys.openingFolderSheets.key);

    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      acceptAccountMismatch: false,
      expectedOwnerId: 'user-a',
      syncControl: ctrl,
    });
    assert.equal(report.ok, true);
    if (!report.ok) return;
    assert.equal(ctrl.isHeld(), true);

    const rep = JSON.parse(
      (await storage.getItem(StorageKeys.repertoires.key))!,
    );
    assert.equal(rep.folders.length, 2);
    assert.equal(rep.files.length, 1);
    assert.equal(rep.folders[1].parentId, 'fold-root');
    const sheets = JSON.parse(
      (await storage.getItem(StorageKeys.openingFolderSheets.key))!,
    );
    assert.ok(sheets.sheets['fold-child']);
    const act = JSON.parse(
      (await storage.getItem(StorageKeys.openingReviewLineActivation.key))!,
    );
    const actEntry = Object.values(act.lines)[0] as { activated: boolean };
    assert.equal(actEntry.activated, false);
    const games = JSON.parse(
      (await storage.getItem(StorageKeys.gameLibrary.key))!,
    );
    assert.equal(games.games.length, 1);
    assert.equal(games.games[0].id, 'game-1');
  });

  it('repeated restore does not duplicate games or attempts', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const ctrl = syncControl(storage);
    const r1 = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(r1.ok, true);
    ctrl.releaseHold();
    const r2 = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(r2.ok, true);
    const games = JSON.parse(
      (await storage.getItem(StorageKeys.gameLibrary.key))!,
    );
    assert.equal(games.games.length, 1);
    const batch = JSON.parse(
      (await storage.getItem('anychess.openingStats.batch.2024-02.v1'))!,
    );
    assert.equal(batch.events.length, 2);
  });
});

describe('Lot 09 restore safety', () => {
  it('rolls back on simulated apply failure', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    // Change live data so restore would overwrite — rollback must restore THIS.
    const liveBeforeApply = JSON.stringify({
      version: 2,
      folders: [{ id: 'other' }],
      files: [],
    });
    await storage.setItem(StorageKeys.repertoires.key, liveBeforeApply);
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
      failAfterSafety: true,
    });
    assert.equal(report.ok, false);
    if (report.ok) return;
    assert.equal(report.reason, 'apply-failed');
    assert.equal(report.rolledBack, true);
    assert.equal(ctrl.isHeld(), false);
    assert.equal(await storage.getItem(StorageKeys.repertoires.key), liveBeforeApply);
  });

  it('requires explicit accept on account mismatch', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'bob');
    const preview = previewPersonalBackup(created.fileText, 'bob');
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    assert.equal(preview.preview.accountMismatch, true);
    const denied = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      acceptAccountMismatch: false,
      syncControl: syncControl(storage),
    });
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.reason, 'account-mismatch');
    const accepted = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      acceptAccountMismatch: true,
      syncControl: syncControl(storage),
    });
    assert.equal(accepted.ok, true);
  });

  it('aborts when account changes during restore', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      expectedOwnerId: 'bob',
      syncControl: syncControl(storage),
    });
    assert.equal(report.ok, false);
    if (!report.ok) assert.equal(report.reason, 'account-changed');
  });
});
