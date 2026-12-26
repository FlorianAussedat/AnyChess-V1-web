/**
 * Remote SQLite cloud backup transport.
 * The user access token is required. The anon key alone cannot read or write a backup.
 * An existing object is never overwritten.
 */
import { resolveSupabaseAnonKey, resolveSupabaseUrl } from '../cloud/supabaseConfig.ts';

export const SQLITE_CLOUD_BACKUP_BUCKET = 'sqlite-cloud-backups';
export const SQLITE_CLOUD_BACKUP_MAX_BYTES = 32 * 1024 * 1024;

export type SqliteCloudAppId = 'preview' | 'dev';

export type SqliteCloudBackupMeta = {
  id: string;
  appId: SqliteCloudAppId;
  owner: string;
  spaceId: string;
  generation: string;
  contentSha256: string;
  byteSize: number;
  createdAtIso: string;
  inventory: Record<string, unknown>;
  storagePath: string;
};

export type SqliteCloudBackupRemote = {
  list(userId: string, appId: SqliteCloudAppId): Promise<SqliteCloudBackupMeta[]>;
  findByDigest(userId: string, appId: SqliteCloudAppId, sha256: string): Promise<SqliteCloudBackupMeta | null>;
  upload(path: string, bytes: Uint8Array): Promise<void>;
  download(path: string): Promise<Uint8Array>;
  insert(meta: Omit<SqliteCloudBackupMeta, 'createdAtIso'> & { userId: string }): Promise<SqliteCloudBackupMeta>;
};

export type SqliteCloudBackupStep =
  | 'consultation'
  | 'preparation'
  | 'transfert'
  | 'validation'
  | 'restauration';

export class SqliteCloudBackupError extends Error {
  readonly code: string;
  readonly step: SqliteCloudBackupStep;
  constructor(code: string, step: SqliteCloudBackupStep = 'consultation') {
    super(code);
    this.code = code;
    this.step = step;
  }
}

export function sqliteCloudBackupFailure(
  error: unknown,
  step: SqliteCloudBackupStep,
): SqliteCloudBackupError {
  if (error instanceof SqliteCloudBackupError) return error;
  const code = error instanceof Error && error.message ? error.message : 'sqlite_cloud_backup_unavailable';
  return new SqliteCloudBackupError(code, step);
}

function headers(token: string, extra?: Record<string, string>): Record<string, string> {
  const anon = resolveSupabaseAnonKey() ?? '';
  return {
    apikey: anon,
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

function mapMeta(row: Record<string, unknown>): SqliteCloudBackupMeta {
  const appId = row.app_id === 'dev' ? 'dev' : row.app_id === 'preview' ? 'preview' : null;
  if (
    !appId ||
    typeof row.id !== 'string' ||
    typeof row.owner !== 'string' ||
    typeof row.space_id !== 'string' ||
    typeof row.generation !== 'string' ||
    typeof row.content_sha256 !== 'string' ||
    typeof row.byte_size !== 'number' ||
    typeof row.storage_path !== 'string' ||
    typeof row.created_at !== 'string'
  ) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_invalid_response');
  }
  return {
    id: row.id,
    appId,
    owner: row.owner,
    spaceId: row.space_id,
    generation: row.generation,
    contentSha256: row.content_sha256,
    byteSize: row.byte_size,
    createdAtIso: row.created_at,
    inventory: row.inventory && typeof row.inventory === 'object' ? (row.inventory as Record<string, unknown>) : {},
    storagePath: row.storage_path,
  };
}

export function createSupabaseSqliteCloudBackupRemote(input: {
  accessToken: () => string | null;
}): SqliteCloudBackupRemote {
  const tokenOrThrow = () => {
    const token = input.accessToken();
    if (!token) throw new SqliteCloudBackupError('sqlite_cloud_backup_not_signed_in');
    return token;
  };
  const baseUrl = () => {
    const url = resolveSupabaseUrl();
    if (!url) throw new SqliteCloudBackupError('sqlite_cloud_backup_unconfigured');
    return url;
  };

  return {
    async list(userId, appId) {
      const response = await fetch(
        `${baseUrl()}/rest/v1/sqlite_cloud_backups?user_id=eq.${encodeURIComponent(userId)}&app_id=eq.${appId}&select=id,app_id,owner,space_id,generation,content_sha256,byte_size,inventory,storage_path,created_at&order=created_at.desc`,
        { headers: headers(tokenOrThrow()) },
      );
      if (response.status === 404 || response.status === 406) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_migration_pending', 'consultation');
      }
      if (response.status === 401 || response.status === 403) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_access_denied', 'consultation');
      }
      if (!response.ok) throw new SqliteCloudBackupError('sqlite_cloud_backup_unavailable', 'consultation');
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) throw new SqliteCloudBackupError('sqlite_cloud_backup_invalid_response');
      return rows.map((row) => mapMeta(row as Record<string, unknown>));
    },
    async findByDigest(userId, appId, sha256) {
      const response = await fetch(
        `${baseUrl()}/rest/v1/sqlite_cloud_backups?user_id=eq.${encodeURIComponent(userId)}&app_id=eq.${appId}&content_sha256=eq.${encodeURIComponent(sha256)}&select=id,app_id,owner,space_id,generation,content_sha256,byte_size,inventory,storage_path,created_at&limit=1`,
        { headers: headers(tokenOrThrow()) },
      );
      if (response.status === 404 || response.status === 406) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_migration_pending', 'consultation');
      }
      if (!response.ok) throw new SqliteCloudBackupError('sqlite_cloud_backup_unavailable', 'consultation');
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return mapMeta(rows[0] as Record<string, unknown>);
    },
    async upload(path, bytes) {
      const response = await fetch(
        `${baseUrl()}/storage/v1/object/${SQLITE_CLOUD_BACKUP_BUCKET}/${path}`,
        {
          method: 'POST',
          headers: headers(tokenOrThrow(), {
            'Content-Type': 'application/octet-stream',
            'x-upsert': 'false',
          }),
          body: new Blob([Uint8Array.from(bytes)]),
        },
      );
      if (response.status === 409) throw new SqliteCloudBackupError('sqlite_cloud_backup_exists', 'transfert');
      if (!response.ok) throw new SqliteCloudBackupError('sqlite_cloud_backup_upload_failed', 'transfert');
    },
    async download(path) {
      const response = await fetch(
        `${baseUrl()}/storage/v1/object/authenticated/${SQLITE_CLOUD_BACKUP_BUCKET}/${path}`,
        { headers: headers(tokenOrThrow()) },
      );
      if (!response.ok) throw new SqliteCloudBackupError('sqlite_cloud_backup_download_failed', 'validation');
      return new Uint8Array(await response.arrayBuffer());
    },
    async insert(meta) {
      const response = await fetch(`${baseUrl()}/rest/v1/sqlite_cloud_backups`, {
        method: 'POST',
        headers: headers(tokenOrThrow(), {
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: JSON.stringify({
          id: meta.id,
          user_id: meta.userId,
          app_id: meta.appId,
          owner: meta.owner,
          space_id: meta.spaceId,
          generation: meta.generation,
          content_sha256: meta.contentSha256,
          byte_size: meta.byteSize,
          inventory: meta.inventory,
          storage_path: meta.storagePath,
        }),
      });
      if (response.status === 409) throw new SqliteCloudBackupError('sqlite_cloud_backup_duplicate', 'validation');
      if (!response.ok) throw new SqliteCloudBackupError('sqlite_cloud_backup_insert_failed', 'validation');
      const rows = (await response.json()) as unknown;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row || typeof row !== 'object') throw new SqliteCloudBackupError('sqlite_cloud_backup_invalid_response');
      return mapMeta(row as Record<string, unknown>);
    },
  };
}
