/** Product local and cloud backup flows around a Device, with an in-memory storage. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { publishGenerationBackup } from '../generationBackupProtocol.ts';
import { admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { restoreGuestGenerationBackup, setGuestBackupRebindForTests, setGuestBackupRuntimeForTests } from '../guestBackupSession.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { resetOwnerSessionForTests } from '../ownerSessionContext.ts';
import { SQLITE_CLOUD_BACKUP_MAX_BYTES, SqliteCloudBackupError, type SqliteCloudBackupMeta, type SqliteCloudBackupRemote } from '../sqliteCloudBackupRemote.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../sqliteCloudBackupSession.ts';
import type { SyncTransport } from '../sync/remote/contract.ts';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { bindLocal, OWNER, paths } from './syncRestoreFixture.ts';

/** Behaves like the storage bucket: immutable objects of at most 32 MiB. */
export class Bucket implements SqliteCloudBackupRemote {
  objects = new Map<string, Uint8Array>();
  rows: SqliteCloudBackupMeta[] = [];
  capacity = Infinity;
  uploads = 0;
  failAfter = Infinity;
  get used() { let n = 0; for (const o of this.objects.values()) n += o.byteLength; return n; }
  async list(_u: string, appId: string) { return this.rows.filter((r) => r.appId === appId).reverse(); }
  async findByDigest(_u: string, appId: string, sha: string) { return this.rows.find((r) => r.appId === appId && r.contentSha256 === sha) ?? null; }
  async upload(path: string, bytes: Uint8Array) {
    if (this.objects.has(path)) throw new SqliteCloudBackupError('sqlite_cloud_backup_exists');
    if (bytes.byteLength > SQLITE_CLOUD_BACKUP_MAX_BYTES) throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large');
    if (this.uploads >= this.failAfter) throw new SqliteCloudBackupError('sqlite_cloud_network_unavailable');
    if (this.used + bytes.byteLength > this.capacity) throw new SqliteCloudBackupError('sqlite_cloud_storage_quota');
    this.uploads++;
    this.objects.set(path, bytes.slice());
  }
  async download(path: string) {
    const o = this.objects.get(path);
    if (!o) throw new SqliteCloudBackupError('sqlite_cloud_backup_download_failed');
    return o.slice();
  }
  async insert(meta: Parameters<SqliteCloudBackupRemote['insert']>[0]) {
    const { userId: _u, ...rest } = meta;
    const saved = { ...rest, createdAtIso: '2026-12-27T00:00:00.000Z' };
    this.rows.push(saved);
    return saved;
  }
}

/** Same bucket with objects on disk, so that memory measurements exclude the storage. */
export class DiskBucket extends Bucket {
  private readonly folder: string;
  constructor(folder: string) { super(); this.folder = folder; }
  private file(path: string) { return join(this.folder, encodeURIComponent(path)); }
  override async upload(path: string, bytes: Uint8Array) {
    await super.upload(path, bytes);
    writeFileSync(this.file(path), bytes);
    this.objects.set(path, new Uint8Array(0));
  }
  override async download(path: string) {
    if (!this.objects.has(path)) throw new SqliteCloudBackupError('sqlite_cloud_backup_download_failed');
    return new Uint8Array(readFileSync(this.file(path)));
  }
}

export class BackupDevice {
  readonly device: Device;
  readonly bucket: Bucket;
  readonly runtime = createNodeGenerationBackupRuntime();
  private readonly dir: string;
  private n = 0;

  constructor(dir: string, transport: SyncTransport, bucket = new Bucket(), space = 'space-a') {
    this.dir = dir;
    this.bucket = bucket;
    this.device = new Device(paths(dir).activeDb, USER_A, space, transport);
  }

  private async closed<T>(work: () => Promise<T>): Promise<T> {
    const d = this.device;
    await d.db.close();
    try {
      return await work();
    } finally {
      setSqliteCloudBackupContextForTests(null);
      setGuestBackupRuntimeForTests(null);
      setGuestBackupRebindForTests(null);
      await closeGuestDatabaseForTests();
      setGuestDatabaseOpenerForTests(null);
      admitGuestAccessForTests(null);
      resetOwnerSessionForTests();
      await d.open(false);
    }
  }

  private bind() {
    const { root, activeDb } = paths(this.dir);
    setSqliteCloudBackupContextForTests({
      runtime: this.runtime, root, activeDb, appId: 'preview', userId: USER_A, owner: OWNER, spaceId: this.device.space,
      generation: '1', remote: this.bucket, closeActive: async () => undefined, adoptRestoredSpace: async () => undefined, reopen: async () => undefined,
    });
  }

  cloud() { return this.closed(() => { this.bind(); return createSqliteCloudBackup(); }); }
  restoreCloud(id: string) { return this.closed(() => { this.bind(); return restoreSqliteCloudBackup(id); }); }
  local() {
    return this.closed(async () => (await publishGenerationBackup(this.runtime, {
      root: paths(this.dir).root, sourceDb: this.device.path, spaceId: this.device.space, generation: '1', owner: OWNER, id: `gen-${++this.n}`,
    })));
  }
  restoreLocal(id: string) {
    return this.closed(() => { bindLocal(this.dir, this.runtime, OWNER, this.device.space); return restoreGuestGenerationBackup(id); });
  }
  localPath(id: string) { return join(paths(this.dir).root, id, 'snapshot.db'); }
}
