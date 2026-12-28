/**
 * Remote SQLite cloud backup transport.
 * The user access token is required. The anon key alone cannot read or write a backup.
 * An existing object is never overwritten.
 * Binary bodies use ArrayBuffer: React Native 0.81 rejects Blob parts built from typed arrays.
 */
import { resolveSupabaseAnonKey, resolveSupabaseUrl } from '../cloud/supabaseConfig.ts';
import { authResponseExpired } from '../cloud/SupabaseCloud.ts';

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

export type SqliteCloudBackupErrorDetails = {
  substep?: string;
  httpStatus?: number;
  nativeCategory?: string;
  correlationId?: string;
  /** Storage explicitly reported that this object does not exist. */
  objectMissing?: boolean;
};

export class SqliteCloudBackupError extends Error {
  readonly code: string;
  readonly step: SqliteCloudBackupStep;
  readonly substep?: string;
  readonly httpStatus?: number;
  readonly nativeCategory?: string;
  readonly correlationId?: string;
  readonly objectMissing?: boolean;
  constructor(
    code: string,
    step: SqliteCloudBackupStep = 'consultation',
    details: SqliteCloudBackupErrorDetails = {},
  ) {
    super(code);
    this.code = code;
    this.step = step;
    this.substep = details.substep;
    this.httpStatus = details.httpStatus;
    this.nativeCategory = details.nativeCategory;
    this.correlationId = details.correlationId;
    this.objectMissing = details.objectMissing;
  }
}

const SAFE_CODE = /^[a-z0-9_.:-]{1,120}$/i;

export function sqliteCloudNativeCategory(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const message = error.message || '';
  if (/Creating blobs from 'ArrayBuffer'/i.test(message)) return 'blob_typed_array_unsupported';
  if (/Network request failed|Failed to fetch|network/i.test(message)) return 'network';
  if (/timed out|timeout|aborted/i.test(message)) return 'timeout';
  if (error.name && error.name !== 'Error') return error.name.slice(0, 40);
  return undefined;
}

export function sqliteCloudBackupFailure(
  error: unknown,
  step: SqliteCloudBackupStep,
  substep?: string,
): SqliteCloudBackupError {
  if (error instanceof SqliteCloudBackupError) {
    if (error.substep || !substep) return error;
    return new SqliteCloudBackupError(error.code, error.step, {
      substep,
      httpStatus: error.httpStatus,
      nativeCategory: error.nativeCategory,
      correlationId: error.correlationId,
    });
  }
  const nativeCategory = sqliteCloudNativeCategory(error);
  const message = error instanceof Error ? error.message : '';
  let code = 'sqlite_cloud_backup_unavailable';
  if (SAFE_CODE.test(message)) code = message;
  else if (nativeCategory === 'blob_typed_array_unsupported') code = 'sqlite_cloud_binary_body_unsupported';
  else if (nativeCategory === 'network') code = 'sqlite_cloud_network_unavailable';
  else if (nativeCategory === 'timeout') code = 'sqlite_cloud_timeout';
  else if (message === 'session_absent') code = 'sqlite_cloud_session_absent';
  else if (message === 'session_expired') code = 'sqlite_cloud_session_expired';
  else if (message === 'session_offline') code = 'sqlite_cloud_network_unavailable';
  else if (message === 'session_unavailable') code = 'sqlite_cloud_session_refresh_failed';
  return new SqliteCloudBackupError(code, step, { substep, nativeCategory });
}

/** Exact byte copy. Honors view offsets. Does not use Blob. */
export function sqliteCloudBinaryBody(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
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

export const isMissingObject = (error: unknown) => error instanceof SqliteCloudBackupError && error.objectMissing === true;

function httpFailure(
  status: number,
  body: string,
  step: SqliteCloudBackupStep,
  substep: string,
  fallback: string,
): SqliteCloudBackupError {
  if (status === 404 || status === 406) {
    return new SqliteCloudBackupError('sqlite_cloud_backup_migration_pending', step, { substep, httpStatus: status });
  }
  if (authResponseExpired(status, body)) {
    return new SqliteCloudBackupError('sqlite_cloud_session_expired', step, { substep, httpStatus: status });
  }
  if (status === 401 || status === 403) {
    return new SqliteCloudBackupError('sqlite_cloud_backup_access_denied', step, { substep, httpStatus: status });
  }
  if (status === 408 || status === 504) {
    return new SqliteCloudBackupError('sqlite_cloud_timeout', step, { substep, httpStatus: status });
  }
  if (status === 413 || /payload too large|maximum.*size|entity too large/i.test(body)) {
    return new SqliteCloudBackupError('sqlite_cloud_backup_too_large', step, { substep, httpStatus: status });
  }
  if (status === 507 || /quota|insufficient.*storage|storage.*limit/i.test(body)) {
    return new SqliteCloudBackupError('sqlite_cloud_storage_quota', step, { substep, httpStatus: status });
  }
  return new SqliteCloudBackupError(fallback, step, { substep, httpStatus: status });
}

export function createSupabaseSqliteCloudBackupRemote(input: {
  accessToken: () => string | null;
  ensureSession?: () => Promise<
    | { status: 'ready'; token: string; userId: string }
    | { status: 'absent' | 'expired' | 'offline' | 'unavailable' }
  >;
  refreshSession?: () => Promise<boolean>;
  currentUserId?: () => string | null;
}): SqliteCloudBackupRemote {
  const baseUrl = () => {
    const url = resolveSupabaseUrl();
    if (!url) throw new SqliteCloudBackupError('sqlite_cloud_backup_unconfigured', 'consultation', { substep: 'configuration' });
    return url.replace(/\/$/, '');
  };

  const sessionToken = async (step: SqliteCloudBackupStep, substep: string): Promise<{ token: string; userId: string | null }> => {
    if (input.ensureSession) {
      const ensured = await input.ensureSession();
      if (ensured.status === 'ready') return { token: ensured.token, userId: ensured.userId };
      if (ensured.status === 'absent') {
        throw new SqliteCloudBackupError('sqlite_cloud_session_absent', step, { substep });
      }
      if (ensured.status === 'expired') {
        throw new SqliteCloudBackupError('sqlite_cloud_session_expired', step, { substep });
      }
      if (ensured.status === 'offline') {
        throw new SqliteCloudBackupError('sqlite_cloud_network_unavailable', step, { substep });
      }
      throw new SqliteCloudBackupError('sqlite_cloud_session_refresh_failed', step, { substep });
    }
    const token = input.accessToken();
    if (!token) throw new SqliteCloudBackupError('sqlite_cloud_backup_not_signed_in', step, { substep });
    return { token, userId: input.currentUserId?.() ?? null };
  };

  const request = async (
    step: SqliteCloudBackupStep,
    substep: string,
    send: (token: string) => Promise<Response>,
  ): Promise<Response> => {
    const first = await sessionToken(step, substep);
    let response: Response;
    try {
      response = await send(first.token);
    } catch (error) {
      throw sqliteCloudBackupFailure(error, step, substep);
    }
    if (response.status !== 401 && response.status !== 403) return response;
    const body = await response.clone().text().catch(() => '');
    const expired = authResponseExpired(response.status, body) || (response.status === 403 && !body);
    if (!expired || !input.refreshSession) return response;
    const renewed = await input.refreshSession();
    if (!renewed) return response;
    if (first.userId && input.currentUserId && input.currentUserId() !== first.userId) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', step, { substep: 'compte' });
    }
    const second = await sessionToken(step, substep);
    if (first.userId && second.userId && second.userId !== first.userId) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', step, { substep: 'compte' });
    }
    try {
      return await send(second.token);
    } catch (error) {
      throw sqliteCloudBackupFailure(error, step, substep);
    }
  };

  return {
    async list(userId, appId) {
      const response = await request('consultation', 'liste', (token) =>
        fetch(
          `${baseUrl()}/rest/v1/sqlite_cloud_backups?user_id=eq.${encodeURIComponent(userId)}&app_id=eq.${appId}&select=id,app_id,owner,space_id,generation,content_sha256,byte_size,inventory,storage_path,created_at&order=created_at.desc`,
          { headers: headers(token) },
        ),
      );
      if (!response.ok) {
        throw httpFailure(response.status, await response.text().catch(() => ''), 'consultation', 'liste', 'sqlite_cloud_backup_list_failed');
      }
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) throw new SqliteCloudBackupError('sqlite_cloud_backup_invalid_response', 'consultation', { substep: 'liste' });
      return rows.map((row) => mapMeta(row as Record<string, unknown>));
    },
    async findByDigest(userId, appId, sha256) {
      const response = await request('consultation', 'empreinte', (token) =>
        fetch(
          `${baseUrl()}/rest/v1/sqlite_cloud_backups?user_id=eq.${encodeURIComponent(userId)}&app_id=eq.${appId}&content_sha256=eq.${encodeURIComponent(sha256)}&select=id,app_id,owner,space_id,generation,content_sha256,byte_size,inventory,storage_path,created_at&limit=1`,
          { headers: headers(token) },
        ),
      );
      if (!response.ok) {
        throw httpFailure(
          response.status,
          await response.text().catch(() => ''),
          'consultation',
          'empreinte',
          'sqlite_cloud_backup_digest_lookup_failed',
        );
      }
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return mapMeta(rows[0] as Record<string, unknown>);
    },
    async upload(path, bytes) {
      let body: ArrayBuffer;
      try {
        body = sqliteCloudBinaryBody(bytes);
      } catch (error) {
        throw sqliteCloudBackupFailure(error, 'transfert', 'corps_binaire');
      }
      const response = await request('transfert', 'envoi', (token) =>
        fetch(`${baseUrl()}/storage/v1/object/${SQLITE_CLOUD_BACKUP_BUCKET}/${path}`, {
          method: 'POST',
          headers: headers(token, {
            'Content-Type': 'application/octet-stream',
            'x-upsert': 'false',
          }),
          body,
        }),
      );
      if (response.status === 409) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_exists', 'transfert', { substep: 'envoi', httpStatus: 409 });
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        // Storage reports an existing object as HTTP 400 with an inner 409.
        if (response.status === 400 && /"statusCode"\s*:\s*"?409|"error"\s*:\s*"Duplicate"/.test(text)) {
          throw new SqliteCloudBackupError('sqlite_cloud_backup_exists', 'transfert', { substep: 'envoi', httpStatus: 409 });
        }
        throw httpFailure(response.status, text, 'transfert', 'envoi', 'sqlite_cloud_backup_upload_failed');
      }
    },
    async download(path) {
      const downloadOnce = (token: string, bust: boolean) => {
        const suffix = bust ? `?cache=${Date.now()}` : '';
        return fetch(`${baseUrl()}/storage/v1/object/authenticated/${SQLITE_CLOUD_BACKUP_BUCKET}/${path}${suffix}`, {
          headers: headers(token, { 'Cache-Control': 'no-store', Pragma: 'no-cache' }),
          cache: 'no-store',
        });
      };
      let response = await request('validation', 'telechargement', (token) => downloadOnce(token, false));
      if (response.status === 304) {
        response = await request('validation', 'telechargement', (token) => downloadOnce(token, true));
      }
      if (response.status === 304) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_download_incomplete', 'validation', {
          substep: 'telechargement',
          httpStatus: 304,
        });
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        const failure = httpFailure(response.status, text, 'validation', 'telechargement', 'sqlite_cloud_backup_download_failed');
        if ((response.status === 400 || response.status === 404) && /"error"\s*:\s*"not_found"|Object not found|NoSuchKey/.test(text) && !/Bucket not found/i.test(text)) {
          throw new SqliteCloudBackupError(failure.code, failure.step, { substep: failure.substep, httpStatus: failure.httpStatus, objectMissing: true });
        }
        throw failure;
      }
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        throw sqliteCloudBackupFailure(error, 'validation', 'telechargement');
      }
      const bytes = new Uint8Array(buffer);
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > 0 && declared !== bytes.byteLength) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_download_incomplete', 'validation', {
          substep: 'telechargement',
          httpStatus: response.status,
        });
      }
      if (bytes.byteLength === 0) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_download_incomplete', 'validation', {
          substep: 'telechargement',
          httpStatus: response.status,
        });
      }
      return bytes;
    },
    async insert(meta) {
      const response = await request('validation', 'metadonnees', (token) =>
        fetch(`${baseUrl()}/rest/v1/sqlite_cloud_backups`, {
          method: 'POST',
          headers: headers(token, {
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
        }),
      );
      if (response.status === 409) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_duplicate', 'validation', { substep: 'metadonnees', httpStatus: 409 });
      }
      if (!response.ok) {
        throw httpFailure(
          response.status,
          await response.text().catch(() => ''),
          'validation',
          'metadonnees',
          'sqlite_cloud_backup_insert_failed',
        );
      }
      const rows = (await response.json()) as unknown;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row || typeof row !== 'object') {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_invalid_response', 'validation', { substep: 'metadonnees' });
      }
      return mapMeta(row as Record<string, unknown>);
    },
  };
}
