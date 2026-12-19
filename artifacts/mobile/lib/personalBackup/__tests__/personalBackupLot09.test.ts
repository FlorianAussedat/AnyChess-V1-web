/**
 * Lot 09 — personal .anychess backup / restore behavioural tests.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import pako from 'pako';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
  SYNCABLE_STORAGE_KEYS,
} from '../../cloud/syncableKeys.ts';
import { docsEqual, readSyncableDocs } from '../../cloud/accountSpace.ts';
import {
  buildEnvelope,
  encodeBackupFile,
  decodeAndValidateBackup,
  inflateGzipWithLimit,
} from '../format.ts';
import { docsIntegrityDigest, scopeIntegrityDigest, utf8ByteLength } from '../integrity.ts';
import { createPersonalBackup } from '../createBackup.ts';
import {
  previewPersonalBackup,
  restorePersonalBackup,
  isPersonalRestoreInFlight,
  releasePersonalBackupSyncHold,
} from '../restoreBackup.ts';
import {
  resumeInterruptedPersonalRestore,
  writePersistedCloudHold,
  writeRestoreJournal,
  writeStagingDocs,
  readSafetyBackupDocs,
  hasUnresolvedPersonalBackupRecovery,
  PERSONAL_CLOUD_HOLD_KEY,
} from '../restoreJournal.ts';
import {
  __resetPersonalBackupBootGateForTests,
  getPersonalBackupBootGateState,
  isPersonalBackupBootGateBlocking,
  runPersonalBackupBootGate,
} from '../bootResume.ts';
import { validateBackupBusinessDocs } from '../validateBusiness.ts';
import {
  ANYCHESS_BACKUP_FORMAT_VERSION,
  ANYCHESS_BACKUP_MAGIC,
} from '../types.ts';
import { cloudSyncEngine } from '../../cloud/cloudStore.ts';
import { openingStatsBatchPartKey } from '../../openingStats/softLimits.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';

function syncControl(storage: MemoryKeyValueStorage) {
  let hold = false;
  return {
    beginHold: () => {
      hold = true;
    },
    quiesce: async () => {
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

function realAttempt(
  id: string,
  atIso: string,
): OpeningMoveAttemptEvent {
  return {
    id,
    sessionId: 'sess1',
    line: {
      fileId: 'file-1',
      pathId: 'p1',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    plyIndex: 0,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: 'e4',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: 400,
    outcome: 'correct-first-try',
    atMs: Date.parse(atIso),
    atIso,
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
        realAttempt('ev1', '2024-02-01T00:00:00.000Z'),
        realAttempt('ev2', '2024-02-02T00:00:00.000Z'),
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
  it('round-trips real gzip wire format with sha256 integrity', async () => {
    const docs: Record<string, string | null> = {
      [StorageKeys.userPreferences.key]: '{"version":1,"language":"fr"}',
      [StorageKeys.repertoires.key]: JSON.stringify({
        version: 2,
        folders: [],
        files: [],
      }),
    };
    for (const key of SYNCABLE_STORAGE_KEYS) {
      if (!(key in docs)) docs[key] = null;
    }
    const envelope = await buildEnvelope({
      docs,
      inventory: {
        folderCount: 0,
        fileCount: 0,
        lineCount: 0,
        sheetCount: 0,
        attemptCount: 0,
        gameCount: 0,
        preferencesIncluded: true,
        docKeyCount: Object.keys(docs).length,
      },
      accountScope: { ownerId: 'guest' },
      compression: 'gzip',
    });
    assert.equal(envelope.integrity.algorithm, 'sha256');
    const file = encodeBackupFile(envelope);
    assert.match(file, /^ANYCHESS1\ngzip:/);
    const decoded = await decodeAndValidateBackup(file);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    assert.equal(decoded.envelope.magic, ANYCHESS_BACKUP_MAGIC);
    assert.equal(decoded.envelope.formatVersion, ANYCHESS_BACKUP_FORMAT_VERSION);
    assert.equal(decoded.envelope.encrypted, false);
    assert.equal(
      decoded.envelope.integrity.digest,
      await docsIntegrityDigest(decoded.envelope.docs),
    );
    // gzip magic bytes 1f 8b
    const b64 = file.slice('ANYCHESS1\ngzip:'.length);
    const bytes = Buffer.from(b64, 'base64');
    assert.equal(bytes[0], 0x1f);
    assert.equal(bytes[1], 0x8b);
  });

  it('rejects corrupt, incompatible and tampered payloads', async () => {
    assert.equal((await decodeAndValidateBackup('not-a-backup')).ok, false);
    const docs: Record<string, string | null> = {
      [StorageKeys.repertoires.key]: '{"version":2,"folders":[],"files":[]}',
    };
    for (const key of SYNCABLE_STORAGE_KEYS) {
      if (!(key in docs)) docs[key] = null;
    }
    const env = await buildEnvelope({
      docs,
      inventory: {
        folderCount: 0,
        fileCount: 0,
        lineCount: 0,
        sheetCount: 0,
        attemptCount: 0,
        gameCount: 0,
        preferencesIncluded: false,
        docKeyCount: Object.keys(docs).length,
      },
      accountScope: { ownerId: 'guest' },
      compression: 'none',
    });
    const badVersion = {
      ...env,
      formatVersion: 99 as never,
    };
    assert.equal(
      (await decodeAndValidateBackup(encodeBackupFile(badVersion as never)))
        .ok,
      false,
    );
    const tampered = {
      ...env,
      docs: {
        ...env.docs,
        [StorageKeys.repertoires.key]:
          '{"version":2,"folders":[{"id":"x"}],"files":[]}',
      },
    };
    const wire = encodeBackupFile(tampered);
    const decoded = await decodeAndValidateBackup(wire);
    assert.equal(decoded.ok, false);
  });

  it('rejects decompression past the stream limit', () => {
    const payload = 'x'.repeat(64 * 1024);
    const gz = pako.gzip(payload);
    const limited = inflateGzipWithLimit(gz, 1024);
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal(limited.issue, 'too-large');
  });
});

describe('Lot 09 create → restore semantic equality', () => {
  it('exports and restores repertoire, sheets, activation, stats, games, prefs', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'user-a' });
    const before = await readSyncableDocs(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    assert.ok(created.byteSize > 0);
    assert.equal(created.byteSize, utf8ByteLength(created.fileText));
    assert.ok(created.meta.inventory.folderCount >= 2);
    assert.ok(created.meta.inventory.fileCount >= 1);
    assert.ok(created.meta.inventory.gameCount >= 1);
    assert.equal(created.meta.inventory.preferencesIncluded, true);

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
    assert.ok(report.safetyBackupKey);

    const after = await readSyncableDocs(storage);
    assert.equal(docsEqual(before, after), true);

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
  it('rolls back on simulated apply failure and keeps hold', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const liveBeforeApply = JSON.stringify({
      version: 2,
      folders: [{ id: 'other', name: 'X', parentId: null, side: 'white', enabled: true, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z' }],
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
    assert.equal(ctrl.isHeld(), true);
    assert.equal(await storage.getItem(StorageKeys.repertoires.key), liveBeforeApply);
  });

  it('aborts when verified safety backup cannot be created', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    // Force verifiedBackup failure: MemoryKV routes setItem → updateItem.
    const originalUpdate = storage.updateItem.bind(storage);
    storage.updateItem = async (key: string, update: (current: string | null) => string | null) => {
      if (key.startsWith('anychess.cloud.backup.')) {
        throw new Error('ENOSPC');
      }
      return originalUpdate(key, update);
    };
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(report.ok, false);
    if (!report.ok) assert.equal(report.reason, 'safety-failed');
    assert.equal(ctrl.isHeld(), false);
  });

  it('rolls back after partial live writes', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const before = await readSyncableDocs(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );
    const mid = await readSyncableDocs(storage);
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
      failAfterWrites: 3,
    });
    assert.equal(report.ok, false);
    if (!report.ok) {
      assert.equal(report.reason, 'apply-failed');
      assert.equal(report.rolledBack, true);
    }
    const after = await readSyncableDocs(storage);
    assert.equal(docsEqual(after, mid), true);
    assert.equal(docsEqual(after, before), false);
  });

  it('recovers from committing journal on restart via safety backup', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    // Establish a safety copy of the seeded state, then corrupt live.
    const ctrl = syncControl(storage);
    const first = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(first.ok, true);
    if (!first.ok || !first.safetyBackupKey) return;
    const safety = await readSafetyBackupDocs(
      storage,
      first.safetyBackupKey,
      { expectedOwnerId: 'alice' },
    );
    assert.equal(safety.ok, true);
    if (!safety.ok) return;
    const previousDocsDigest = await docsIntegrityDigest(safety.docs);

    // Simulate crash mid-commit: journal + partial live mutation.
    await writeRestoreJournal(storage, {
      version: 1,
      phase: 'committing',
      ownerId: 'alice',
      backupId: created.envelope.backupId,
      safetyBackupKey: first.safetyBackupKey,
      previousDocsDigest,
      targetDocsDigest: 'y',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    });
    await writeStagingDocs(storage, created.envelope.docs);
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );

    let hold = false;
    const resumed = await resumeInterruptedPersonalRestore(storage, {
      applyHold: () => {
        hold = true;
      },
      reload: async () => {},
    });
    assert.equal(resumed.recovered, true);
    assert.equal(resumed.action, 'rolled-back-to-safety');
    assert.equal(hold, true);
    assert.equal(resumed.holdKept, true);
    const live = await readSyncableDocs(storage);
    assert.equal(docsEqual(live, safety.docs), true);
    assert.ok(await storage.getItem(PERSONAL_CLOUD_HOLD_KEY));
  });

  it('keeps hold after failed rollback', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    await writeRestoreJournal(storage, {
      version: 1,
      phase: 'committing',
      ownerId: GUEST_OWNER_ID,
      backupId: 'b1',
      safetyBackupKey: 'anychess.cloud.backup.missing.v1',
      previousDocsDigest: 'x',
      targetDocsDigest: 'y',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    });
    let hold = false;
    const resumed = await resumeInterruptedPersonalRestore(storage, {
      applyHold: () => {
        hold = true;
      },
    });
    assert.equal(resumed.action, 'rollback-failed');
    assert.equal(hold, true);
    assert.equal(resumed.holdKept, true);
  });

  it('docsEqual detects PGN shard-only and stats-batch-only differences', () => {
    const base: Record<string, string | null> = {
      [StorageKeys.repertoires.key]: '{"version":2,"folders":[],"files":[]}',
    };
    const withShard = {
      ...base,
      'anychess.repertoire.body.file-1.v1': '{"pgnText":"1. e4 *"}',
    };
    const otherShard = {
      ...base,
      'anychess.repertoire.body.file-1.v1': '{"pgnText":"1. d4 *"}',
    };
    assert.equal(docsEqual(withShard, otherShard), false);
    const batchA = {
      ...base,
      'anychess.openingStats.batch.2024-02.v1':
        '{"schemaVersion":1,"month":"2024-02","events":[{"id":"a"}],"sessions":[]}',
    };
    const batchB = {
      ...base,
      'anychess.openingStats.batch.2024-02.v1':
        '{"schemaVersion":1,"month":"2024-02","events":[{"id":"b"}],"sessions":[]}',
    };
    assert.equal(docsEqual(batchA, batchB), false);
  });

  it('rejects incomplete archive even with valid integrity digest', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const incompleteDocs = { ...decoded.envelope.docs };
    delete incompleteDocs[StorageKeys.gameLibrary.key];
    const digest = await docsIntegrityDigest(incompleteDocs);
    const incomplete = {
      ...decoded.envelope,
      docs: incompleteDocs,
      integrity: {
        algorithm: 'sha256' as const,
        digest,
        scopeDigest: await scopeIntegrityDigest(decoded.envelope.accountScope.ownerId, incompleteDocs),
      },
      inventory: {
        ...decoded.envelope.inventory,
        docKeyCount: Object.keys(incompleteDocs).length,
      },
    };
    // Structural integrity OK…
    const structural = await decodeAndValidateBackup(
      encodeBackupFile(incomplete),
    );
    assert.equal(structural.ok, true);
    // …but business validation rejects missing mandatory key.
    const business = validateBackupBusinessDocs(incomplete);
    assert.equal(business.ok, false);
    if (!business.ok) assert.equal(business.issue, 'incomplete');
    const preview = await previewPersonalBackup(encodeBackupFile(incomplete), GUEST_OWNER_ID);
    assert.equal(preview.ok, false);
  });

  it('rejects folder cycles and missing PGN shards', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const cyclic = JSON.parse(
      decoded.envelope.docs[StorageKeys.repertoires.key]!,
    );
    cyclic.folders[0].parentId = 'fold-child';
    cyclic.folders[1].parentId = 'fold-root';
    const docs = {
      ...decoded.envelope.docs,
      [StorageKeys.repertoires.key]: JSON.stringify(cyclic),
    };
    const env = {
      ...decoded.envelope,
      docs,
      integrity: {
        algorithm: 'sha256' as const,
        digest: await docsIntegrityDigest(docs),
      },
    };
    const business = validateBackupBusinessDocs(env);
    assert.equal(business.ok, false);
    if (!business.ok) assert.equal(business.issue, 'incoherent-ids');

    const noPgn = JSON.parse(
      decoded.envelope.docs[StorageKeys.repertoires.key]!,
    );
    noPgn.files[0].pgnText = '';
    const docs2 = {
      ...decoded.envelope.docs,
      [StorageKeys.repertoires.key]: JSON.stringify(noPgn),
    };
    const env2 = {
      ...decoded.envelope,
      docs: docs2,
      integrity: {
        algorithm: 'sha256' as const,
        digest: await docsIntegrityDigest(docs2),
      },
    };
    const business2 = validateBackupBusinessDocs(env2);
    assert.equal(business2.ok, false);
  });

  it('requires explicit accept on account mismatch', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'bob');
    const preview = await previewPersonalBackup(created.fileText, 'bob');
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

  it('aborts export collect when account changes mid-flight', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    let flips = 0;
    const originalGet = storage.getItem.bind(storage);
    storage.getItem = async (key: string) => {
      if (key === CLOUD_ACTIVE_USER_KEY) {
        flips += 1;
        // Alternating owner on every read forces ownerA !== ownerB each attempt.
        return flips % 2 === 1 ? 'alice' : 'bob';
      }
      return originalGet(key);
    };
    await assert.rejects(
      () => createPersonalBackup({ storage, compression: 'none' }),
      (err: unknown) =>
        err instanceof Error && /account_changed|concurrent/i.test(err.message),
    );
  });

  it('persists cloud hold across resume after successful restore', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(report.ok, true);
    assert.ok(await storage.getItem(PERSONAL_CLOUD_HOLD_KEY));
    let hold = false;
    const resumed = await resumeInterruptedPersonalRestore(storage, {
      applyHold: () => {
        hold = true;
      },
    });
    assert.equal(resumed.action, 'hold-only');
    assert.equal(hold, true);
  });
});

describe('Lot 09 final validation', () => {
  it('boot gate recovers journal before reporting ready and keeps sync held', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'alice' });
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const ctrl = syncControl(storage);
    const first = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(first.ok, true);
    if (!first.ok || !first.safetyBackupKey) return;
    const safety = await readSafetyBackupDocs(storage, first.safetyBackupKey, {
      expectedOwnerId: 'alice',
    });
    assert.equal(safety.ok, true);
    if (!safety.ok) return;
    const digest = await docsIntegrityDigest(safety.docs);
    await writeRestoreJournal(storage, {
      version: 1,
      phase: 'committing',
      ownerId: 'alice',
      backupId: created.envelope.backupId,
      safetyBackupKey: first.safetyBackupKey,
      previousDocsDigest: digest,
      targetDocsDigest: 'target',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    });
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );

    __resetPersonalBackupBootGateForTests();
    assert.equal(isPersonalBackupBootGateBlocking(), true);
    const gate = await runPersonalBackupBootGate(storage);
    assert.equal(gate.status, 'ready');
    if (gate.status !== 'ready') return;
    assert.equal(gate.result.action, 'rolled-back-to-safety');
    assert.equal(isPersonalBackupBootGateBlocking(), false);
    assert.equal(cloudSyncEngine.isPersonalBackupHold(), true);
    assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), false);
  });

  it('boot gate fails closed on unresolved rollback and blocks hold release', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'alice');
    await writeRestoreJournal(storage, {
      version: 1,
      phase: 'committing',
      ownerId: 'alice',
      backupId: 'b-fail',
      safetyBackupKey: 'anychess.cloud.backup.missing.v1',
      previousDocsDigest: 'x',
      targetDocsDigest: 'y',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    });
    __resetPersonalBackupBootGateForTests();
    const gate = await runPersonalBackupBootGate(storage);
    assert.equal(gate.status, 'failed');
    assert.equal(getPersonalBackupBootGateState().status, 'failed');
    assert.equal(cloudSyncEngine.isPersonalBackupHold(), true);
    assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), true);
    const release = await releasePersonalBackupSyncHold(storage);
    assert.equal(release.ok, false);
  });

  it('rejects safety backup owner mismatch', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(
      'anychess.cloud.backup.other.v1',
      JSON.stringify({
        version: 2,
        ownerId: 'alice',
        docs: { [StorageKeys.repertoires.key]: null },
      }),
    );
    const result = await readSafetyBackupDocs(
      storage,
      'anychess.cloud.backup.other.v1',
      { expectedOwnerId: 'bob' },
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, 'owner-mismatch');
  });

  it('preserves pre-existing hold when restore aborts before commit', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const prior = {
      version: 1 as const,
      ownerId: GUEST_OWNER_ID,
      reason: 'restore' as const,
      sinceIso: '2024-01-01T00:00:00.000Z',
      safetyBackupKey: 'anychess.cloud.backup.prior.v1',
      backupId: 'prior',
    };
    await writePersistedCloudHold(storage, prior);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
      failAfterSafety: true,
    });
    assert.equal(report.ok, false);
    // After apply-failed with rollback we keep restore-interrupted hold,
    // which is intentional; priorHold is used when aborting pre-commit without mutation.
    // Force pre-commit abort via resume path:
    await writeRestoreJournal(storage, {
      version: 1,
      phase: 'staged',
      ownerId: GUEST_OWNER_ID,
      backupId: 'abort',
      safetyBackupKey: null,
      previousDocsDigest: 'a',
      targetDocsDigest: 'b',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
      priorHold: prior,
    });
    const resumed = await resumeInterruptedPersonalRestore(storage, {
      applyHold: () => ctrl.beginHold(),
      releaseHold: () => ctrl.releaseHold(),
    });
    assert.equal(resumed.action, 'aborted-pre-commit');
    assert.equal(resumed.holdKept, true);
    const hold = JSON.parse((await storage.getItem(PERSONAL_CLOUD_HOLD_KEY))!);
    assert.equal(hold.backupId, 'prior');
  });

  it('rejects concurrent restores', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const ctrl = syncControl(storage);
    let releaseBlock!: () => void;
    const block = new Promise<void>((resolve) => {
      releaseBlock = resolve;
    });
    // Stall first restore during safety by wrapping verified path via failAfterSafety after hold.
    const first = restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: {
        ...ctrl,
        quiesce: async () => {
          ctrl.beginHold();
          await block;
        },
      },
    });
    const waitStarted = Date.now();
    while (!isPersonalRestoreInFlight() && Date.now() - waitStarted < 1000) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(isPersonalRestoreInFlight(), true);
    const second = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(second.ok, false);
    if (!second.ok) assert.match(second.detail ?? '', /already_in_flight/);
    releaseBlock();
    const firstResult = await first;
    assert.equal(firstResult.ok, true);
  });

  it('round-trips empty account and empty repertoire', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'fresh');
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    assert.equal(created.meta.inventory.folderCount, 0);
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(report.ok, true);

    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({ version: 2, folders: [], files: [] }),
    );
    const emptyRep = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const report2 = await restorePersonalBackup({
      raw: emptyRep.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(report2.ok, true);
  });

  it('round-trips repertoire body shards and partitioned stats batches', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'shard-user');
    await storage.setItem(
      StorageKeys.repertoires.key,
      JSON.stringify({
        version: 2,
        folders: [
          {
            id: 'f1',
            name: 'Root',
            parentId: null,
            side: 'white',
            enabled: true,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          },
        ],
        files: [
          {
            id: 'file-shard',
            folderId: 'f1',
            filename: 'a.pgn',
            importedAt: '2024-01-01T00:00:00.000Z',
            pgnText: '',
            summary: {
              gameCount: 1,
              positionCount: 1,
              branchCount: 1,
              parseSucceeded: true,
              errors: [],
              warnings: [],
            },
            enabled: true,
          },
        ],
      }),
    );
    await storage.setItem(
      'anychess.repertoire.body.file-shard.v1',
      JSON.stringify({ pgnText: '[White "W"]\n[Black "B"]\n\n1. e4 e5 *' }),
    );
    await storage.setItem(
      StorageKeys.openingStatsMeta.key,
      JSON.stringify({
        schemaVersion: 1,
        batchMonths: ['2024-06'],
        batchParts: { '2024-06': 2 },
        tombstones: [],
        updatedAt: '2024-06-01T00:00:00.000Z',
      }),
    );
    await storage.setItem(
      openingStatsBatchPartKey('2024-06', 0),
      JSON.stringify({
        schemaVersion: 1,
        month: '2024-06',
        events: [realAttempt('e1', '2024-06-01T00:00:00.000Z')],
        sessions: [],
        updatedAt: '2024-06-01T00:00:00.000Z',
      }),
    );
    await storage.setItem(
      openingStatsBatchPartKey('2024-06', 1),
      JSON.stringify({
        schemaVersion: 1,
        month: '2024-06',
        events: [realAttempt('e2', '2024-06-02T00:00:00.000Z')],
        sessions: [],
        updatedAt: '2024-06-02T00:00:00.000Z',
      }),
    );
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    assert.ok(created.meta.inventory.attemptCount >= 2);
    await storage.removeItem(openingStatsBatchPartKey('2024-06', 1));
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      syncControl: ctrl,
    });
    assert.equal(report.ok, true);
    assert.ok(await storage.getItem(openingStatsBatchPartKey('2024-06', 1)));
    assert.ok(
      await storage.getItem('anychess.repertoire.body.file-shard.v1'),
    );
  });

  it('rejects missing partitioned stats batch referenced by meta', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const docs = { ...decoded.envelope.docs };
    docs[StorageKeys.openingStatsMeta.key] = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-06'],
      batchParts: { '2024-06': 1 },
      tombstones: [],
      updatedAt: '2024-06-01T00:00:00.000Z',
    });
    // Intentionally omit the part document.
    const envelope = {
      ...decoded.envelope,
      docs,
      integrity: {
        algorithm: 'sha256' as const,
        digest: await docsIntegrityDigest(docs),
      },
      inventory: {
        ...decoded.envelope.inventory,
        docKeyCount: Object.keys(docs).length,
      },
    };
    // Inventory will mismatch too — either incomplete or inventory-mismatch is fine.
    const business = validateBackupBusinessDocs(envelope);
    assert.equal(business.ok, false);
  });

  it('round-trips real opening attempts with atIso/atMs and keeps every id', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage, { ownerId: 'pixel-owner' });
    const month = '2026-12';
    const batchKey = `anychess.openingStats.batch.${month}.v1`;
    const events = [
      realAttempt('pixel-att-1', '2026-12-01T10:00:00.000Z'),
      realAttempt('pixel-att-2', '2026-12-02T11:00:00.000Z'),
      realAttempt('pixel-att-3', '2026-12-03T12:00:00.000Z'),
    ];
    await storage.setItem(
      StorageKeys.openingStatsMeta.key,
      JSON.stringify({
        schemaVersion: 1,
        batchMonths: [month],
        tombstones: [],
        updatedAt: '2026-12-03T12:00:00.000Z',
      }),
    );
    await storage.setItem(
      batchKey,
      JSON.stringify({
        schemaVersion: 1,
        month,
        events,
        sessions: [],
      }),
    );

    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    assert.equal(created.meta.inventory.attemptCount, 5);
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const business = validateBackupBusinessDocs(decoded.envelope);
    assert.equal(business.ok, true);

    await storage.removeItem(batchKey);
    const ctrl = syncControl(storage);
    const report = await restorePersonalBackup({
      raw: created.fileText,
      storage,
      expectedOwnerId: 'pixel-owner',
      syncControl: ctrl,
    });
    assert.equal(report.ok, true);
    const restored = JSON.parse((await storage.getItem(batchKey))!) as {
      events: OpeningMoveAttemptEvent[];
    };
    assert.deepEqual(
      restored.events.map((event) => event.id),
      ['pixel-att-1', 'pixel-att-2', 'pixel-att-3'],
    );
    assert.equal(restored.events[0]?.atIso, '2026-12-01T10:00:00.000Z');
    assert.equal(restored.events[2]?.atMs, Date.parse('2026-12-03T12:00:00.000Z'));
  });

  it('still accepts a legacy attempt timestamp field without rewriting history', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    await storage.setItem(
      'anychess.openingStats.batch.2024-02.v1',
      JSON.stringify({
        schemaVersion: 1,
        month: '2024-02',
        events: [{ id: 'legacy-1', at: '2024-02-01T00:00:00.000Z' }],
        sessions: [],
      }),
    );
    const created = await createPersonalBackup({
      storage,
      compression: 'none',
    });
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    const batch = JSON.parse(
      decoded.envelope.docs['anychess.openingStats.batch.2024-02.v1']!,
    ) as { events: Array<{ id: string; at?: string }> };
    assert.equal(batch.events[0]?.id, 'legacy-1');
    assert.equal(batch.events[0]?.at, '2024-02-01T00:00:00.000Z');
  });

  it('rejects an opening attempt that has neither atIso nor a legacy at', async () => {
    const storage = new MemoryKeyValueStorage();
    await seedWorkspace(storage);
    await storage.setItem(
      'anychess.openingStats.batch.2024-02.v1',
      JSON.stringify({
        schemaVersion: 1,
        month: '2024-02',
        events: [{ id: 'missing-at', atMs: 1 }],
        sessions: [],
      }),
    );
    await assert.rejects(
      () => createPersonalBackup({ storage, compression: 'none' }),
      /export_self_invalid:business-invalid:attempt-at:anychess\.openingStats\.batch\.2024-02\.v1:missing-at/,
    );
  });
});
