import type { ScoreAttachment } from './scoreAttachment.ts';
/**
 * Lot 09 — portable personal backup (.anychess) types.
 * Distinct from cloud sync (lot 10) and community share (lot 11).
 */

export const ANYCHESS_BACKUP_MAGIC = 'anychess.personal-backup' as const;
export const ANYCHESS_BACKUP_FORMAT_VERSION = 1 as const;
export const ANYCHESS_BACKUP_SCORE_FORMAT_VERSION = 2 as const;
export const ANYCHESS_BACKUP_EXTENSION = '.anychess';

/** Soft limits to reject hostile / absurd payloads before touching live storage. */
export const ANYCHESS_BACKUP_LIMITS = {
  maxDocs: 2_000,
  /** Compressed payload (gzip bytes) before inflation. */
  maxCompressedBytes: 32 * 1024 * 1024,
  /** Wire file UTF-8 size (header + encoding) before full decode. */
  maxWireBytes: 48 * 1024 * 1024,
  maxUncompressedBytes: 48 * 1024 * 1024,
  maxSingleDocBytes: 16 * 1024 * 1024,
  maxInventoryFolders: 50_000,
  maxInventoryLines: 500_000,
  maxInventoryGames: 200_000,
  maxInventoryAttempts: 2_000_000,
} as const;

export type BackupInventory = {
  /** Repertoire folders. Kept for existing backup envelopes. */
  folderCount: number;
  /** Game-library folders. Absent on older envelopes. */
  libraryFolderCount?: number;
  fileCount: number;
  /** Opening training lines. */
  lineCount: number;
  sheetCount: number;
  attemptCount: number;
  gameCount: number;
  preferencesIncluded: boolean;
  docKeyCount: number;
  scoreEventCount?: number;
};

export type BackupAccountScope = {
  /** Cloud owner id or `guest`. Never an auth token. */
  ownerId: string;
  username?: string | null;
};

export type BackupIntegrity = {
  /**
   * Preferred: sha256 of canonical docs JSON.
   * Legacy fnv1a32 accepted on read only (not written by new exports).
   * Integrity is corruption detection, not authentication or encryption.
   */
  algorithm: 'sha256' | 'fnv1a32';
  /** Digest of the canonical docs JSON (sorted keys). */
  digest: string;
  /**
   * Present on new exports. SHA-256 of owner id and canonical docs.
   * A rewritten owner fails validation. Legacy files omit this field.
   */
  scopeDigest?: string;
};

/**
 * Logical envelope after decode/validate.
 * On disk the file may be gzip-wrapped; see encode/decode.
 */
export type AnyChessBackupEnvelope = {
  magic: typeof ANYCHESS_BACKUP_MAGIC;
  formatVersion: typeof ANYCHESS_BACKUP_FORMAT_VERSION | typeof ANYCHESS_BACKUP_SCORE_FORMAT_VERSION;
  scoreJournal?: ScoreAttachment;
  appVersion: string;
  createdAtIso: string;
  backupId: string;
  compression: 'none' | 'gzip';
  encrypted: false;
  accountScope: BackupAccountScope;
  inventory: BackupInventory;
  integrity: BackupIntegrity;
  /** Extended syncable workspace documents (same model as cloud workspace). */
  docs: Record<string, string | null>;
};

export type BackupCreateProgress =
  | { phase: 'collect'; ratio: number }
  | { phase: 'encode'; ratio: number }
  | { phase: 'write'; ratio: number }
  | { phase: 'done'; ratio: 1 };

export type BackupRestoreProgress =
  | { phase: 'validate'; ratio: number }
  | { phase: 'preview'; ratio: number }
  | { phase: 'safety'; ratio: number }
  | { phase: 'stage'; ratio: number }
  | { phase: 'apply'; ratio: number }
  | { phase: 'reload'; ratio: number }
  | { phase: 'done'; ratio: 1 };

export type BackupValidationIssue =
  | 'corrupt'
  | 'incomplete'
  | 'incompatible-version'
  | 'bad-integrity'
  | 'incoherent-ids'
  | 'too-large'
  | 'unsupported-encryption'
  | 'account-mismatch'
  | 'read-error'
  | 'business-invalid'
  | 'inventory-mismatch';

export type BackupPreview = {
  envelope: AnyChessBackupEnvelope;
  byteSize: number;
  accountMismatch: boolean;
  currentOwnerId: string;
};

export type LastPersonalBackupMeta = {
  version: 1;
  backupId: string;
  createdAtIso: string;
  filename: string;
  byteSize: number;
  inventory: BackupInventory;
  ownerId: string;
};

export type RestoreReport = {
  ok: true;
  backupId: string;
  /** Durable verifiedBackup key for pre-restore state (null only if workspace was empty). */
  safetyBackupKey: string | null;
  inventory: BackupInventory;
  restoredDocKeys: number;
  rolledBack: false;
} | {
  ok: false;
  reason:
    | BackupValidationIssue
    | 'cancelled'
    | 'account-changed'
    | 'apply-failed'
    | 'rollback-failed'
    | 'safety-failed'
    | 'concurrent-mutation'
    | 'verify-failed';
  detail?: string;
  rolledBack: boolean;
  safetyBackupKey: string | null;
};

export type PersonalCloudHoldRecord = {
  version: 1;
  ownerId: string;
  reason: 'restore' | 'restore-interrupted' | 'rollback-failed';
  sinceIso: string;
  safetyBackupKey?: string | null;
  backupId?: string | null;
};

/**
 * Durable intent for decision A (keep-local) atomic replace.
 * Survives a lost HTTP response after the server already committed.
 */
export type KeepLocalReplaceIntent = {
  version: 1;
  ownerId: string;
  expectedGeneration: number;
  newGeneration: number;
  /** Score stage token (`score-${expected}-${digest}`) or empty when no journal. */
  token: string;
  scoreDigest: string | null;
  generationPayload: string;
  /** Digest of the expected remote docs map after replace (local + generation). */
  docsDigest: string;
  createdAtIso: string;
};

/** Durable restore journal (survives process death). */
export type PersonalRestoreJournal = {
  version: 1;
  phase:
    | 'safety'
    | 'staged'
    | 'committing'
    | 'verifying'
    | 'reloading'
    | 'completed'
    | 'rolling_back';
  ownerId: string;
  backupId: string;
  safetyBackupKey: string | null;
  previousDocsDigest: string;
  targetDocsDigest: string;
  scoreRestoreId?: string;
  scoreRestoreGeneration?: number;
  startedAtIso: string;
  holdPersisted: true;
  /** Hold that existed before this restore attempt (must be restored on abort). */
  priorHold?: PersonalCloudHoldRecord | null;
};
