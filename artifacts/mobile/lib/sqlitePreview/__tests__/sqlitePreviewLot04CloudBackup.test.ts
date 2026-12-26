import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { readGuestBusiness, writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import {
  createSqliteCloudBackup,
  listSqliteCloudBackups,
  restoreSqliteCloudBackup,
  setSqliteCloudBackupContextForTests,
  sqliteCloudAppIdFromEnv,
  type SqliteCloudBackupContext,
} from '../sqliteCloudBackupSession.ts';
import {
  formatSqliteCloudBackupDiagnostic,
  sqliteCloudBackupDiagnostic,
} from '../sqliteCloudBackupDiagnostic.ts';
import type {
  SqliteCloudAppId,
  SqliteCloudBackupMeta,
  SqliteCloudBackupRemote,
} from '../sqliteCloudBackupRemote.ts';
import { SqliteCloudBackupError } from '../sqliteCloudBackupRemote.ts';
import {
  resumeInterruptedCloudRestore,
  restoreVerifiedCloudSnapshot,
} from '../sqliteCloudRestoreProtocol.ts';

const USER = '01234567-89ab-4def-8123-456789abcdef';
const OWNER = ownerIdFromSupabaseUser(USER);

function memoryRemote(): SqliteCloudBackupRemote & {
  objects: Map<string, Uint8Array>;
  rows: SqliteCloudBackupMeta[];
  corruptNextDownload: boolean;
} {
  const objects = new Map<string, Uint8Array>();
  const rows: SqliteCloudBackupMeta[] = [];
  return {
    objects,
    rows,
    corruptNextDownload: false,
    async list(_userId, appId) {
      return rows.filter((row) => row.appId === appId);
    },
    async findByDigest(_userId, appId, sha256) {
      return rows.find((row) => row.appId === appId && row.contentSha256 === sha256) ?? null;
    },
    async upload(path, bytes) {
      if (objects.has(path)) throw new SqliteCloudBackupError('sqlite_cloud_backup_exists');
      objects.set(path, bytes);
    },
    async download(path) {
      const bytes = objects.get(path);
      if (!bytes) throw new SqliteCloudBackupError('sqlite_cloud_backup_download_failed');
      if (this.corruptNextDownload) {
        this.corruptNextDownload = false;
        const copy = new Uint8Array(bytes);
        copy[0] = copy[0] ^ 0xff;
        return copy;
      }
      return bytes;
    },
    async insert(meta) {
      const saved: SqliteCloudBackupMeta = {
        id: meta.id,
        appId: meta.appId,
        owner: meta.owner,
        spaceId: meta.spaceId,
        generation: meta.generation,
        contentSha256: meta.contentSha256,
        byteSize: meta.byteSize,
        createdAtIso: '2026-12-26T00:00:00.000Z',
        inventory: meta.inventory,
        storagePath: meta.storagePath,
      };
      rows.push(saved);
      return saved;
    },
  };
}

async function openAccount(path: string, spaceId: string, withBusiness: boolean) {
  const db = NodeOpeningsSqlDatabase.open(path);
  await createAccountSpace(db, OWNER, spaceId);
  if (withBusiness) await writeSyntheticGuestBusiness(db, spaceId);
  await db.close();
}

function context(input: {
  root: string;
  activeDb: string;
  spaceId: string;
  remote: SqliteCloudBackupRemote;
  appId?: SqliteCloudAppId;
  adopted: string[];
}): SqliteCloudBackupContext {
  return {
    runtime: createNodeGenerationBackupRuntime(),
    root: input.root,
    activeDb: input.activeDb,
    appId: input.appId ?? 'preview',
    userId: USER,
    owner: OWNER,
    spaceId: input.spaceId,
    generation: '1',
    remote: input.remote,
    closeActive: async () => undefined,
    adoptRestoredSpace: async (spaceId) => {
      input.adopted.push(spaceId);
    },
    reopen: async () => undefined,
  };
}

describe('Lot 04 SQLite cloud backup', () => {
  it('creates a verified cloud copy and restores it after the local space id changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-cloud-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const remote = memoryRemote();
    const adopted: string[] = [];
    try {
      await openAccount(activeDb, 'space-before', true);
      setSqliteCloudBackupContextForTests(
        context({ root: backupRoot, activeDb, spaceId: 'space-before', remote, adopted }),
      );
      const created = await createSqliteCloudBackup();
      assert.equal(created.deduped, false);
      assert.equal(created.meta.owner, OWNER);
      assert.equal(created.meta.appId, 'preview');
      const again = await createSqliteCloudBackup();
      assert.equal(again.deduped, true);
      assert.equal(remote.rows.length, 1);
      assert.equal(remote.objects.size, 1);

      await rm(activeDb);
      await openAccount(activeDb, 'space-after-reinstall', false);
      setSqliteCloudBackupContextForTests(
        context({
          root: backupRoot,
          activeDb,
          spaceId: 'space-after-reinstall',
          remote,
          adopted,
        }),
      );
      await restoreSqliteCloudBackup(created.meta.id);
      assert.deepEqual(adopted, ['space-before']);
      const restored = NodeOpeningsSqlDatabase.open(activeDb);
      try {
        const business = await readGuestBusiness(restored, 'space-before');
        assert.equal(business.folderName, 'Dossier Essai');
        assert.deepEqual(business.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
      } finally {
        await restored.close();
      }
      const kept = await readFile(`${activeDb}.cloud-pre-restore`);
      assert.ok(kept.byteLength > 0);

      setSqliteCloudBackupContextForTests(
        context({
          root: backupRoot,
          activeDb,
          spaceId: 'space-before',
          remote,
          adopted,
        }),
      );
      await restoreSqliteCloudBackup(created.meta.id);
      assert.deepEqual(adopted, ['space-before', 'space-before']);
      const restoredAgain = await readFile(`${activeDb}.cloud-pre-restore.retained`);
      assert.ok(restoredAgain.byteLength > 0);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('finishes an interrupted upload on the next create without rewriting the object', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-upload-resume-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const remote = memoryRemote();
    let uploads = 0;
    const originalUpload = remote.upload.bind(remote);
    remote.upload = async (path, bytes) => {
      uploads += 1;
      await originalUpload(path, bytes);
      if (uploads === 1) throw new SqliteCloudBackupError('sqlite_cloud_backup_upload_failed');
    };
    try {
      await openAccount(activeDb, 'space-local', true);
      setSqliteCloudBackupContextForTests(
        context({ root: backupRoot, activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      await assert.rejects(() => createSqliteCloudBackup(), /sqlite_cloud_backup_upload_failed/);
      assert.equal(remote.rows.length, 0);
      assert.equal(remote.objects.size, 1);
      const created = await createSqliteCloudBackup();
      assert.equal(created.deduped, false);
      assert.equal(uploads, 2);
      assert.equal(remote.rows.length, 1);
      assert.equal(remote.objects.size, 1);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a corrupted download and leaves the local database unchanged', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-integrity-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const remote = memoryRemote();
    try {
      await openAccount(activeDb, 'space-local', true);
      const before = await readFile(activeDb);
      setSqliteCloudBackupContextForTests(
        context({ root: backupRoot, activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      const created = await createSqliteCloudBackup();
      remote.corruptNextDownload = true;
      await assert.rejects(() => restoreSqliteCloudBackup(created.meta.id), /sqlite_cloud_backup_integrity/);
      const after = await readFile(activeDb);
      assert.equal(Buffer.compare(before, after), 0);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a backup from the other application and from another owner', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-scope-'));
    const activeDb = join(root, 'account.db');
    const remote = memoryRemote();
    try {
      await openAccount(activeDb, 'space-local', true);
      remote.rows.push({
        id: 'dev-backup',
        appId: 'dev',
        owner: OWNER,
        spaceId: 'space-local',
        generation: '1',
        contentSha256: 'abc',
        byteSize: 4,
        createdAtIso: '2026-12-26T00:00:00.000Z',
        inventory: {},
        storagePath: `${USER}/dev/dev-backup.db`,
      });
      remote.rows.push({
        id: 'other-owner',
        appId: 'preview',
        owner: 'acct-ffffffffffffffffffffffffffffffff',
        spaceId: 'space-local',
        generation: '1',
        contentSha256: 'def',
        byteSize: 4,
        createdAtIso: '2026-12-26T00:00:00.000Z',
        inventory: {},
        storagePath: `${USER}/preview/other.db`,
      });
      setSqliteCloudBackupContextForTests(
        context({ root: join(root, 'backups'), activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      await assert.rejects(() => restoreSqliteCloudBackup('dev-backup'), /sqlite_cloud_backup_missing/);
      await assert.rejects(() => restoreSqliteCloudBackup('other-owner'), /sqlite_cloud_backup_owner_mismatch/);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rolls back an interrupted restore and keeps the previous database', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-interrupt-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const runtime = createNodeGenerationBackupRuntime();
    try {
      await openAccount(activeDb, 'space-local', true);
      const before = await readFile(activeDb);
      const candidate = join(root, 'snapshot.db');
      await runtime.snapshotSource(activeDb, candidate);
      const bytes = await runtime.fs.readBytes(candidate);
      const sha256 = await runtime.sha256(bytes);
      await assert.rejects(
        () =>
          restoreVerifiedCloudSnapshot(runtime, {
            root: backupRoot,
            activeDb,
            bytes,
            sha256,
            current: { owner: OWNER, spaceId: 'space-local', generation: '1' },
            backup: { owner: OWNER, spaceId: 'space-local', generation: '1' },
            faults: {
              afterActiveMoved: () => {
                throw new Error('simulated-interrupt');
              },
            },
          }),
        /simulated-interrupt/,
      );
      const after = await readFile(activeDb);
      assert.equal(Buffer.compare(before, after), 0);
      assert.equal(
        await resumeInterruptedCloudRestore(runtime, backupRoot, {
          owner: OWNER,
          spaceId: 'space-local',
          generation: '1',
        }),
        'idle',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('restores the original database after a restore interrupted by process death', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-death-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const runtime = createNodeGenerationBackupRuntime();
    try {
      await openAccount(activeDb, 'space-local', true);
      const before = await readFile(activeDb);
      const candidate = join(root, 'snapshot.db');
      await runtime.snapshotSource(activeDb, candidate);
      const bytes = await runtime.fs.readBytes(candidate);
      const sha256 = await runtime.sha256(bytes);
      const candidateDb = `${activeDb}.cloud-candidate`;
      const rollbackDb = `${activeDb}.cloud-pre-restore`;
      await runtime.fs.mkdir(backupRoot);
      await runtime.fs.writeExclusive(candidateDb, bytes);
      await runtime.fs.rename(activeDb, rollbackDb);
      await runtime.fs.writeText(
        join(backupRoot, 'cloud-restore.journal.json'),
        JSON.stringify({
          phase: 'active-moved',
          activeDb,
          candidateDb,
          rollbackDb,
          hadActive: true,
          currentOwner: OWNER,
          currentSpaceId: 'space-local',
          currentGeneration: '1',
          backupOwner: OWNER,
          backupSpaceId: 'space-local',
          backupGeneration: '1',
          sha256,
        }),
      );
      assert.equal(await runtime.fs.exists(activeDb), false);
      assert.equal(
        await resumeInterruptedCloudRestore(runtime, backupRoot, {
          owner: OWNER,
          spaceId: 'space-local',
          generation: '1',
        }),
        'rolled-back',
      );
      const after = await readFile(activeDb);
      assert.equal(Buffer.compare(before, after), 0);
      const db = NodeOpeningsSqlDatabase.open(activeDb);
      try {
        assert.equal((await readGuestBusiness(db, 'space-local')).folderName, 'Dossier Essai');
      } finally {
        await db.close();
      }
      assert.equal(await runtime.fs.exists(rollbackDb), false);
      assert.equal(await runtime.fs.exists(join(backupRoot, 'cloud-restore.journal.json')), false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps the original database when putting it back fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-rollback-fail-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const runtime = createNodeGenerationBackupRuntime();
    try {
      await openAccount(activeDb, 'space-local', true);
      const before = await readFile(activeDb);
      const candidate = join(root, 'snapshot.db');
      await runtime.snapshotSource(activeDb, candidate);
      const bytes = await runtime.fs.readBytes(candidate);
      const sha256 = await runtime.sha256(bytes);
      const candidateDb = `${activeDb}.cloud-candidate`;
      const rollbackDb = `${activeDb}.cloud-pre-restore`;
      await runtime.fs.mkdir(backupRoot);
      await runtime.fs.writeExclusive(candidateDb, bytes);
      await runtime.fs.rename(activeDb, rollbackDb);
      await runtime.fs.writeExclusive(activeDb, bytes);
      await runtime.fs.writeText(
        join(backupRoot, 'cloud-restore.journal.json'),
        JSON.stringify({
          phase: 'swapped',
          activeDb,
          candidateDb,
          rollbackDb,
          hadActive: true,
          currentOwner: OWNER,
          currentSpaceId: 'space-local',
          currentGeneration: '1',
          backupOwner: OWNER,
          backupSpaceId: 'space-other',
          backupGeneration: '1',
          sha256,
        }),
      );
      const originalRename = runtime.fs.rename.bind(runtime.fs);
      runtime.fs.rename = async (from, to) => {
        if (from === rollbackDb && to === activeDb) throw new Error('simulated-rename-failure');
        return originalRename(from, to);
      };
      await assert.rejects(
        () =>
          resumeInterruptedCloudRestore(runtime, backupRoot, {
            owner: OWNER,
            spaceId: 'space-local',
            generation: '1',
          }),
        /simulated-rename-failure|sqlite_cloud_restore_digest_mismatch|identity/,
      );
      assert.equal(await runtime.fs.exists(rollbackDb), true);
      assert.equal(Buffer.compare(before, await readFile(rollbackDb)), 0);
      assert.equal(await runtime.fs.exists(activeDb), true);
      assert.equal(await runtime.fs.exists(join(backupRoot, 'cloud-restore.journal.json')), true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not reopen a replacement database over a displaced original', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-reopen-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const remote = memoryRemote();
    const runtime = createNodeGenerationBackupRuntime();
    let reopened = 0;
    try {
      await openAccount(activeDb, 'space-local', true);
      const before = await readFile(activeDb);
      setSqliteCloudBackupContextForTests({
        runtime,
        root: backupRoot,
        activeDb,
        appId: 'preview',
        userId: USER,
        owner: OWNER,
        spaceId: 'space-local',
        generation: '1',
        remote,
        closeActive: async () => undefined,
        adoptRestoredSpace: async () => undefined,
        reopen: async () => {
          reopened += 1;
          if (!(await runtime.fs.exists(activeDb))) {
            await openAccount(activeDb, 'space-local', true);
          }
        },
      });
      const created = await createSqliteCloudBackup();
      const originalRename = runtime.fs.rename.bind(runtime.fs);
      let movedAside = false;
      runtime.fs.rename = async (from, to) => {
        if (movedAside && from.includes('.cloud-candidate') && to === activeDb) {
          throw new Error('simulated-swap-failure');
        }
        if (movedAside && from.endsWith('.cloud-pre-restore') && to === activeDb) {
          throw new Error('simulated-rollback-rename-failure');
        }
        const result = await originalRename(from, to);
        if (from === activeDb && to.endsWith('.cloud-pre-restore')) movedAside = true;
        return result;
      };
      await assert.rejects(() => restoreSqliteCloudBackup(created.meta.id), /simulated-rollback-rename-failure/);
      assert.equal(reopened, 0);
      assert.equal(await runtime.fs.exists(activeDb), false);
      const rollbackDb = `${activeDb}.cloud-pre-restore`;
      assert.equal(await runtime.fs.exists(rollbackDb), true);
      assert.equal(Buffer.compare(before, await readFile(rollbackDb)), 0);
      runtime.fs.rename = originalRename;
      assert.equal(
        await resumeInterruptedCloudRestore(runtime, backupRoot, {
          owner: OWNER,
          spaceId: 'space-local',
          generation: '1',
        }),
        'rolled-back',
      );
      assert.equal(Buffer.compare(before, await readFile(activeDb)), 0);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a guest owner before any upload', async () => {
    const remote = memoryRemote();
    setSqliteCloudBackupContextForTests({
      runtime: createNodeGenerationBackupRuntime(),
      root: '/tmp/unused',
      activeDb: '/tmp/unused.db',
      appId: 'preview',
      userId: USER,
      owner: 'guest',
      spaceId: 'guest-space',
      generation: '1',
      remote,
      closeActive: async () => undefined,
      adoptRestoredSpace: async () => undefined,
      reopen: async () => undefined,
    });
    try {
      await assert.rejects(() => createSqliteCloudBackup(), /sqlite_cloud_backup_guest_refused/);
      assert.equal(remote.objects.size, 0);
    } finally {
      setSqliteCloudBackupContextForTests(null);
    }
  });

  it('resolves Preview from the inlined public env and refuses an empty dynamic lookup', () => {
    const previousVariant = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
    const previousClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    const previousPlain = process.env.ANYCHESS_VARIANT;
    try {
      process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'preview';
      process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
      delete process.env.ANYCHESS_VARIANT;
      assert.equal(sqliteCloudAppIdFromEnv(), 'preview');
      delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      delete process.env.EXPO_PUBLIC_APP_CLIENT;
      assert.throws(
        () => sqliteCloudAppIdFromEnv(),
        (error: unknown) =>
          error instanceof SqliteCloudBackupError &&
          error.code === 'sqlite_cloud_backup_app_unknown' &&
          error.step === 'consultation',
      );
      assert.equal(
        sqliteCloudAppIdFromEnv({ EXPO_PUBLIC_ANYCHESS_VARIANT: 'development', EXPO_PUBLIC_APP_CLIENT: 'dev' }),
        'dev',
      );
    } finally {
      if (previousVariant === undefined) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previousVariant;
      if (previousClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
      else process.env.EXPO_PUBLIC_APP_CLIENT = previousClient;
      if (previousPlain === undefined) delete process.env.ANYCHESS_VARIANT;
      else process.env.ANYCHESS_VARIANT = previousPlain;
    }
  });

  it('keeps the release app identity on static process env reads', async () => {
    const source = await readFile(join(import.meta.dirname, '../sqliteCloudBackupSession.ts'), 'utf8');
    assert.match(source, /process\.env\.EXPO_PUBLIC_ANYCHESS_VARIANT/);
    assert.match(source, /process\.env\.EXPO_PUBLIC_APP_CLIENT/);
    assert.doesNotMatch(source, /env: Record<string, string \| undefined> = process\.env/);
  });

  it('names the failed cloud step and drops secret-looking diagnostic text', async () => {
    const remote = memoryRemote();
    remote.list = async () => {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_unavailable', 'consultation');
    };
    setSqliteCloudBackupContextForTests({
      runtime: createNodeGenerationBackupRuntime(),
      root: '/tmp/unused',
      activeDb: '/tmp/unused.db',
      appId: 'preview',
      userId: USER,
      owner: OWNER,
      spaceId: 'space-local',
      generation: '1',
      remote,
      closeActive: async () => undefined,
      adoptRestoredSpace: async () => undefined,
      reopen: async () => undefined,
    });
    try {
      await assert.rejects(
        () => listSqliteCloudBackups(),
        (error: unknown) =>
          error instanceof SqliteCloudBackupError &&
          error.code === 'sqlite_cloud_backup_unavailable' &&
          error.step === 'consultation',
      );
      const diagnostic = sqliteCloudBackupDiagnostic(
        new SqliteCloudBackupError('sqlite_cloud_backup_app_unknown', 'consultation'),
        'create',
        new Date('2026-12-26T02:03:00.000Z'),
      );
      assert.equal(diagnostic.step, 'consultation');
      assert.equal(diagnostic.code, 'sqlite_cloud_backup_app_unknown');
      assert.equal(diagnostic.atIso, '2026-12-26T02:03:00.000Z');
      assert.equal(diagnostic.retry, 'create');
      const copied = formatSqliteCloudBackupDiagnostic(diagnostic);
      assert.match(copied, /etape: consultation/);
      assert.match(copied, /code: sqlite_cloud_backup_app_unknown/);
      assert.match(copied, /version: 0\.1\.0/);
      assert.match(copied, /versionCode: 4/);
      assert.doesNotMatch(copied, /eyJ|Bearer|password|@/);
      const redacted = sqliteCloudBackupDiagnostic(new Error('Bearer eyJhbGciOiJIUzI1NiJ9.secret'), 'list');
      assert.equal(redacted.code, 'sqlite_cloud_backup_unavailable');
    } finally {
      setSqliteCloudBackupContextForTests(null);
    }
  });

  it('marks an upload failure as the transfer step', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-transfer-'));
    const activeDb = join(root, 'account.db');
    const remote = memoryRemote();
    remote.upload = async () => {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_upload_failed', 'transfert');
    };
    try {
      await openAccount(activeDb, 'space-local', true);
      setSqliteCloudBackupContextForTests(
        context({ root: join(root, 'backups'), activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      await assert.rejects(
        () => createSqliteCloudBackup(),
        (error: unknown) =>
          error instanceof SqliteCloudBackupError &&
          error.code === 'sqlite_cloud_backup_upload_failed' &&
          error.step === 'transfert',
      );
      assert.equal(remote.rows.length, 0);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps a transfer failure on the transfer step instead of preparation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-step-'));
    const activeDb = join(root, 'account.db');
    const remote = memoryRemote();
    remote.upload = async () => {
      throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
    };
    try {
      await openAccount(activeDb, 'space-local', true);
      setSqliteCloudBackupContextForTests(
        context({ root: join(root, 'backups'), activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      await assert.rejects(
        () => createSqliteCloudBackup(),
        (error: unknown) =>
          error instanceof SqliteCloudBackupError &&
          error.code === 'sqlite_cloud_binary_body_unsupported' &&
          error.step === 'transfert',
      );
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('copies snapshot bytes exactly, including a view offset', async () => {
    const { sqliteCloudBinaryBody } = await import('../sqliteCloudBackupRemote.ts');
    const source = new Uint8Array([9, 8, 7, 6, 5]);
    const view = source.subarray(1, 4);
    const body = new Uint8Array(sqliteCloudBinaryBody(view));
    assert.deepEqual([...body], [8, 7, 6]);
  });

  it('produces the same digest for two snapshots of unchanged business data', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot04-digest-'));
    const activeDb = join(root, 'account.db');
    const backupRoot = join(root, 'backups');
    const remote = memoryRemote();
    try {
      await openAccount(activeDb, 'space-local', true);
      setSqliteCloudBackupContextForTests(
        context({ root: backupRoot, activeDb, spaceId: 'space-local', remote, adopted: [] }),
      );
      const first = await createSqliteCloudBackup();
      const second = await createSqliteCloudBackup();
      assert.equal(second.deduped, true);
      assert.equal(second.meta.contentSha256, first.meta.contentSha256);
      assert.equal(remote.rows.length, 1);
    } finally {
      setSqliteCloudBackupContextForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });
});
