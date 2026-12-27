/**
 * Copyable cloud-backup diagnostic.
 * Technical identity, step, code, and time only.
 * No token, password, email, account id, signed URL, or database content.
 */
import {
  SqliteCloudBackupError,
  sqliteCloudBackupFailure,
  type SqliteCloudBackupStep,
} from './sqliteCloudBackupRemote.ts';

export type SqliteCloudBackupDiagnostic = {
  version: string;
  versionCode: string;
  gitSha: string;
  variant: string;
  platform: string;
  step: SqliteCloudBackupStep;
  substep: string;
  code: string;
  httpStatus: string;
  nativeCategory: string;
  atIso: string;
  correlationId: string;
  retry: 'list' | 'create' | 'restore' | null;
};

const SAFE_CODE = /^[a-z0-9_.:-]{1,120}$/i;
const NO_RETRY = new Set([
  'sqlite_cloud_backup_guest_refused',
  'sqlite_cloud_backup_not_signed_in',
  'sqlite_cloud_session_absent',
  'sqlite_cloud_backup_owner_mismatch',
  'sqlite_cloud_backup_other_app',
  'sqlite_cloud_restore_generation_mismatch',
  'sqlite_cloud_session_expired',
]);

function randomCorrelationId(): string {
  const bytes = new Uint8Array(4);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function publicVariant(): string {
  const variant = (process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? process.env.ANYCHESS_VARIANT ?? '').toLowerCase();
  const client = (process.env.EXPO_PUBLIC_APP_CLIENT ?? '').toLowerCase();
  if (variant === 'development' || client === 'dev') return 'dev';
  if (variant === 'preview' || client === 'preview') return 'preview';
  return 'inconnu';
}

function publicPlatform(): string {
  const product = (globalThis as { navigator?: { product?: string } }).navigator?.product;
  if (product === 'ReactNative') return 'android';
  return 'node';
}

function publicGitSha(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants').default as { expoConfig?: { extra?: { gitSha?: string } } };
    const embedded = String(Constants.expoConfig?.extra?.gitSha ?? '').trim().toLowerCase();
    if (/^[0-9a-f]{40}$/.test(embedded)) return embedded;
  } catch {
    /* Node tests do not load Expo constants. */
  }
  const dedicated = String(process.env.ANYCHESS_PREVIEW_APP_GIT_SHA ?? '').trim().toLowerCase();
  if (/^[0-9a-f]{40}$/.test(dedicated)) return dedicated;
  return 'local';
}

export function sqliteCloudBackupDiagnostic(
  error: unknown,
  retry: SqliteCloudBackupDiagnostic['retry'],
  at: Date = new Date(),
): SqliteCloudBackupDiagnostic {
  const normalized = sqliteCloudBackupFailure(
    error,
    error instanceof SqliteCloudBackupError ? error.step : 'consultation',
  );
  const code = SAFE_CODE.test(normalized.code) ? normalized.code : 'sqlite_cloud_backup_unavailable';
  const variant = publicVariant();
  return {
    version: '0.1.0',
    versionCode: variant === 'dev' ? '1' : '5',
    gitSha: publicGitSha(),
    variant,
    platform: publicPlatform(),
    step: normalized.step,
    substep: normalized.substep && /^[a-z0-9_]{1,40}$/.test(normalized.substep) ? normalized.substep : 'indetermine',
    code,
    httpStatus: normalized.httpStatus ? String(normalized.httpStatus) : 'n/a',
    nativeCategory:
      normalized.nativeCategory && SAFE_CODE.test(normalized.nativeCategory)
        ? normalized.nativeCategory
        : 'n/a',
    atIso: at.toISOString(),
    correlationId: normalized.correlationId && SAFE_CODE.test(normalized.correlationId)
      ? normalized.correlationId
      : randomCorrelationId(),
    retry: NO_RETRY.has(code) || code.startsWith('sqlite_cloud_restore_') ? null : retry,
  };
}

export function formatSqliteCloudBackupDiagnostic(diagnostic: SqliteCloudBackupDiagnostic): string {
  return [
    'AnyChess sauvegarde cloud',
    `version: ${diagnostic.version}`,
    `versionCode: ${diagnostic.versionCode}`,
    `sha: ${diagnostic.gitSha}`,
    `variante: ${diagnostic.variant}`,
    `plateforme: ${diagnostic.platform}`,
    `etape: ${diagnostic.step}`,
    `sous_etape: ${diagnostic.substep}`,
    `code: ${diagnostic.code}`,
    `http: ${diagnostic.httpStatus}`,
    `natif: ${diagnostic.nativeCategory}`,
    `correlation: ${diagnostic.correlationId}`,
    `heure: ${diagnostic.atIso}`,
  ].join('\n');
}
