/**
 * Copyable cloud-backup diagnostic.
 * Technical step, code, and time only. No token, password, email, or account id.
 */
import {
  SqliteCloudBackupError,
  type SqliteCloudBackupStep,
} from './sqliteCloudBackupRemote.ts';

export type SqliteCloudBackupDiagnostic = {
  step: SqliteCloudBackupStep;
  code: string;
  atIso: string;
  retry: 'list' | 'create' | 'restore' | null;
};

const SAFE_CODE = /^[a-z0-9_]{1,80}$/;
const NO_RETRY = new Set([
  'sqlite_cloud_backup_guest_refused',
  'sqlite_cloud_backup_not_signed_in',
  'sqlite_cloud_backup_owner_mismatch',
  'sqlite_cloud_backup_other_app',
  'sqlite_cloud_restore_generation_mismatch',
]);

export function sqliteCloudBackupDiagnostic(
  error: unknown,
  retry: SqliteCloudBackupDiagnostic['retry'],
  at: Date = new Date(),
): SqliteCloudBackupDiagnostic {
  const raw =
    error instanceof SqliteCloudBackupError
      ? error.code
      : error instanceof Error && error.message
        ? error.message
        : 'sqlite_cloud_backup_unavailable';
  const code = SAFE_CODE.test(raw) ? raw : 'sqlite_cloud_backup_unavailable';
  const step = error instanceof SqliteCloudBackupError ? error.step : 'consultation';
  return {
    step,
    code,
    atIso: at.toISOString(),
    retry: NO_RETRY.has(code) ? null : retry,
  };
}

export function formatSqliteCloudBackupDiagnostic(diagnostic: SqliteCloudBackupDiagnostic): string {
  return [
    'AnyChess sauvegarde cloud',
    `etape: ${diagnostic.step}`,
    `code: ${diagnostic.code}`,
    `heure: ${diagnostic.atIso}`,
  ].join('\n');
}
