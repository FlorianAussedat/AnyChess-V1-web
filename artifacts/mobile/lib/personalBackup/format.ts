/**
 * Encode / decode / validate portable .anychess backups.
 * Wire format: UTF-8 text beginning with `ANYCHESS1\n` then either:
 *   - `json:` + envelope JSON (tests / small)
 *   - `gzip:` + base64(deflate(envelope JSON without docs duplication))
 *
 * The envelope itself always carries `docs` as plain strings (not nested gzip)
 * so integrity is independent of transport compression.
 */
import pako from 'pako';
import { APP_VERSION } from '../app/version.ts';
import { isExtendedSyncableStorageKey } from '../cloud/syncableKeys.ts';
import { isExcludedBackupKey } from './excluded.ts';
import { docsIntegrityDigest, verifyDocsIntegrity } from './integrity.ts';
import {
  ANYCHESS_BACKUP_FORMAT_VERSION,
  ANYCHESS_BACKUP_LIMITS,
  ANYCHESS_BACKUP_MAGIC,
  type AnyChessBackupEnvelope,
  type BackupInventory,
  type BackupValidationIssue,
} from './types.ts';

const WIRE_PREFIX = 'ANYCHESS1\n';

function newBackupId(): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return rand;
}

export function buildEnvelope(input: {
  docs: Record<string, string | null>;
  inventory: BackupInventory;
  accountScope: { ownerId: string; username?: string | null };
  createdAtIso?: string;
  backupId?: string;
  appVersion?: string;
  compression?: 'none' | 'gzip';
}): AnyChessBackupEnvelope {
  const docs: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(input.docs)) {
    if (isExcludedBackupKey(key)) continue;
    docs[key] = value;
  }
  return {
    magic: ANYCHESS_BACKUP_MAGIC,
    formatVersion: ANYCHESS_BACKUP_FORMAT_VERSION,
    appVersion: input.appVersion ?? APP_VERSION,
    createdAtIso: input.createdAtIso ?? new Date().toISOString(),
    backupId: input.backupId ?? newBackupId(),
    compression: input.compression ?? 'gzip',
    encrypted: false,
    accountScope: {
      ownerId: input.accountScope.ownerId,
      username: input.accountScope.username ?? null,
    },
    inventory: input.inventory,
    integrity: {
      algorithm: 'fnv1a32',
      digest: docsIntegrityDigest(docs),
    },
    docs,
  };
}

export function encodeBackupFile(envelope: AnyChessBackupEnvelope): string {
  const json = JSON.stringify(envelope);
  if (envelope.compression === 'none') {
    return `${WIRE_PREFIX}json:${json}`;
  }
  const compressed = pako.deflate(json);
  let binary = '';
  for (let i = 0; i < compressed.length; i += 1) {
    binary += String.fromCharCode(compressed[i]!);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(compressed).toString('base64');
  return `${WIRE_PREFIX}gzip:${b64}`;
}

export type DecodeBackupResult =
  | { ok: true; envelope: AnyChessBackupEnvelope; uncompressedBytes: number }
  | { ok: false; issue: BackupValidationIssue; detail?: string };

function decodeWire(raw: string): DecodeBackupResult {
  if (!raw.startsWith(WIRE_PREFIX)) {
    // Accept raw JSON envelope for older prototypes / tests.
    try {
      const parsed = JSON.parse(raw) as AnyChessBackupEnvelope;
      return {
        ok: true,
        envelope: parsed,
        uncompressedBytes: raw.length,
      };
    } catch {
      return { ok: false, issue: 'corrupt', detail: 'missing ANYCHESS1 header' };
    }
  }
  const body = raw.slice(WIRE_PREFIX.length);
  if (body.startsWith('json:')) {
    const json = body.slice('json:'.length);
    try {
      return {
        ok: true,
        envelope: JSON.parse(json) as AnyChessBackupEnvelope,
        uncompressedBytes: json.length,
      };
    } catch {
      return { ok: false, issue: 'corrupt', detail: 'json parse' };
    }
  }
  if (body.startsWith('gzip:')) {
    const b64 = body.slice('gzip:'.length);
    try {
      const binary =
        typeof atob === 'function'
          ? atob(b64)
          : Buffer.from(b64, 'base64').toString('binary');
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const inflater = new pako.Inflate({ to: 'string', chunkSize: 16384 });
      const chunks: string[] = [];
      inflater.onData = (s: string) => {
        chunks.push(s);
      };
      inflater.push(bytes, true);
      if (inflater.err) {
        return { ok: false, issue: 'corrupt', detail: 'inflate err' };
      }
      const json = chunks.join('');
      return {
        ok: true,
        envelope: JSON.parse(json) as AnyChessBackupEnvelope,
        uncompressedBytes: json.length,
      };
    } catch (e) {
      return {
        ok: false,
        issue: 'corrupt',
        detail: e instanceof Error ? e.message : 'gzip',
      };
    }
  }
  return { ok: false, issue: 'corrupt', detail: 'unknown encoding' };
}

function inventoryLooksSane(inv: BackupInventory): boolean {
  if (!inv || typeof inv !== 'object') return false;
  const nums = [
    inv.folderCount,
    inv.fileCount,
    inv.lineCount,
    inv.sheetCount,
    inv.attemptCount,
    inv.gameCount,
    inv.docKeyCount,
  ];
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) {
    return false;
  }
  if (inv.folderCount > ANYCHESS_BACKUP_LIMITS.maxInventoryFolders) return false;
  if (inv.lineCount > ANYCHESS_BACKUP_LIMITS.maxInventoryLines) return false;
  if (inv.gameCount > ANYCHESS_BACKUP_LIMITS.maxInventoryGames) return false;
  if (inv.attemptCount > ANYCHESS_BACKUP_LIMITS.maxInventoryAttempts) return false;
  return typeof inv.preferencesIncluded === 'boolean';
}

/**
 * Full structural validation before any live write.
 */
export function validateBackupEnvelope(
  envelope: AnyChessBackupEnvelope,
  opts?: { uncompressedBytes?: number },
): DecodeBackupResult {
  if (!envelope || typeof envelope !== 'object') {
    return { ok: false, issue: 'corrupt' };
  }
  if (envelope.magic !== ANYCHESS_BACKUP_MAGIC) {
    return { ok: false, issue: 'corrupt', detail: 'bad magic' };
  }
  if (envelope.formatVersion !== ANYCHESS_BACKUP_FORMAT_VERSION) {
    return {
      ok: false,
      issue: 'incompatible-version',
      detail: String(envelope.formatVersion),
    };
  }
  if (envelope.encrypted) {
    return { ok: false, issue: 'unsupported-encryption' };
  }
  if (
    typeof envelope.createdAtIso !== 'string' ||
    typeof envelope.backupId !== 'string' ||
    !envelope.backupId ||
    typeof envelope.appVersion !== 'string'
  ) {
    return { ok: false, issue: 'incomplete' };
  }
  if (
    !envelope.accountScope ||
    typeof envelope.accountScope.ownerId !== 'string' ||
    !envelope.accountScope.ownerId
  ) {
    return { ok: false, issue: 'incomplete', detail: 'accountScope' };
  }
  if (!inventoryLooksSane(envelope.inventory)) {
    return { ok: false, issue: 'too-large', detail: 'inventory' };
  }
  if (
    !envelope.docs ||
    typeof envelope.docs !== 'object' ||
    Array.isArray(envelope.docs)
  ) {
    return { ok: false, issue: 'incomplete', detail: 'docs' };
  }
  const keys = Object.keys(envelope.docs);
  if (keys.length === 0) {
    return { ok: false, issue: 'incomplete', detail: 'empty docs' };
  }
  if (keys.length > ANYCHESS_BACKUP_LIMITS.maxDocs) {
    return { ok: false, issue: 'too-large', detail: 'doc count' };
  }
  if (
    opts?.uncompressedBytes != null &&
    opts.uncompressedBytes > ANYCHESS_BACKUP_LIMITS.maxUncompressedBytes
  ) {
    return { ok: false, issue: 'too-large', detail: 'uncompressed' };
  }
  for (const key of keys) {
    if (isExcludedBackupKey(key)) {
      return { ok: false, issue: 'incoherent-ids', detail: `excluded:${key}` };
    }
    // Extended syncable keys only (fixed + batches + repertoire bodies).
    if (!isExtendedSyncableStorageKey(key)) {
      return { ok: false, issue: 'incoherent-ids', detail: key };
    }
    const value = envelope.docs[key];
    if (value != null && typeof value !== 'string') {
      return { ok: false, issue: 'corrupt', detail: `doc:${key}` };
    }
    if (
      typeof value === 'string' &&
      value.length > ANYCHESS_BACKUP_LIMITS.maxSingleDocBytes
    ) {
      return { ok: false, issue: 'too-large', detail: key };
    }
  }
  if (
    !envelope.integrity ||
    envelope.integrity.algorithm !== 'fnv1a32' ||
    typeof envelope.integrity.digest !== 'string'
  ) {
    return { ok: false, issue: 'bad-integrity' };
  }
  if (!verifyDocsIntegrity(envelope.docs, envelope.integrity.digest)) {
    return { ok: false, issue: 'bad-integrity' };
  }
  return {
    ok: true,
    envelope,
    uncompressedBytes: opts?.uncompressedBytes ?? 0,
  };
}

export function decodeAndValidateBackup(raw: string): DecodeBackupResult {
  const decoded = decodeWire(raw);
  if (!decoded.ok) return decoded;
  return validateBackupEnvelope(decoded.envelope, {
    uncompressedBytes: decoded.uncompressedBytes,
  });
}

export function backupFilename(createdAt = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${createdAt.getFullYear()}${pad(createdAt.getMonth() + 1)}${pad(createdAt.getDate())}-${pad(createdAt.getHours())}${pad(createdAt.getMinutes())}${pad(createdAt.getSeconds())}`;
  return `AnyChess-sauvegarde-${stamp}.anychess`;
}
