import { validateScoreAttachment, type ScoreAttachment } from './scoreAttachment.ts';
/**
 * Encode / decode / validate portable .anychess backups.
 * Wire format: UTF-8 text beginning with `ANYCHESS1\n` then either:
 *   - `json:` + envelope JSON (tests / small)
 *   - `gzip:` + base64(real gzip of envelope JSON)
 *
 * Integrity digests the canonical docs JSON (SHA-256 preferred).
 * Integrity is corruption detection — not authentication or encryption.
 */
import pako from 'pako';
import { APP_VERSION } from '../app/version.ts';
import { isExtendedSyncableStorageKey } from '../cloud/syncableKeys.ts';
import { isExcludedBackupKey } from './excluded.ts';
import {
  docsIntegrityDigest,
  scopeIntegrityDigest,
  utf8ByteLength,
  verifyDocsIntegrity,
} from './integrity.ts';
import {
  ANYCHESS_BACKUP_FORMAT_VERSION,
  ANYCHESS_BACKUP_SCORE_FORMAT_VERSION,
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

export async function buildEnvelope(input: {
  docs: Record<string, string | null>;
  inventory: BackupInventory;
  accountScope: { ownerId: string; username?: string | null };
  createdAtIso?: string;
  backupId?: string;
  appVersion?: string;
  compression?: 'none' | 'gzip';
  scoreJournal?: ScoreAttachment;
}): Promise<AnyChessBackupEnvelope> {
  const docs: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(input.docs)) {
    if (isExcludedBackupKey(key)) continue;
    docs[key] = value;
  }
  if (input.scoreJournal && !(await validateScoreAttachment(input.scoreJournal, input.accountScope.ownerId))) {
    throw new Error('invalid_score_attachment');
  }
  return {
    magic: ANYCHESS_BACKUP_MAGIC,
    formatVersion: input.scoreJournal ? ANYCHESS_BACKUP_SCORE_FORMAT_VERSION : ANYCHESS_BACKUP_FORMAT_VERSION,
    ...(input.scoreJournal ? { scoreJournal: input.scoreJournal } : {}),
    appVersion: input.appVersion ?? APP_VERSION,
    createdAtIso: input.createdAtIso ?? new Date().toISOString(),
    backupId: input.backupId ?? newBackupId(),
    compression: input.compression ?? 'gzip',
    encrypted: false,
    accountScope: {
      ownerId: input.accountScope.ownerId,
      username: input.accountScope.username ?? null,
    },
    inventory: input.scoreJournal ? { ...input.inventory, scoreEventCount: input.scoreJournal.events.length } : input.inventory,
    integrity: {
      algorithm: 'sha256',
      digest: await docsIntegrityDigest(docs),
      scopeDigest: await scopeIntegrityDigest(input.accountScope.ownerId, docs),
    },
    docs,
  };
}

export function encodeBackupFile(envelope: AnyChessBackupEnvelope): string {
  const json = JSON.stringify(envelope);
  if (envelope.compression === 'none') {
    return `${WIRE_PREFIX}json:${json}`;
  }
  // Real gzip (RFC 1952), matching the `gzip:` wire label.
  const compressed = pako.gzip(json);
  const b64 =
    typeof Buffer !== 'undefined'
      ? Buffer.from(compressed).toString('base64')
      : (() => {
          let binary = '';
          for (let i = 0; i < compressed.length; i += 1) {
            binary += String.fromCharCode(compressed[i]!);
          }
          return btoa(binary);
        })();
  return `${WIRE_PREFIX}gzip:${b64}`;
}

export type DecodeBackupResult =
  | { ok: true; envelope: AnyChessBackupEnvelope; uncompressedBytes: number }
  | { ok: false; issue: BackupValidationIssue; detail?: string };

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Gunzip with a hard cap checked during inflation (not only after).
 * Accepts legacy zlib-wrapped payloads from early lot-09 builds (deflate).
 */
/** Exported for reliability tests (decompression bomb / stream cap). */
export function inflateGzipWithLimit(
  bytes: Uint8Array,
  maxBytes: number,
): { ok: true; json: string } | { ok: false; issue: BackupValidationIssue; detail?: string } {
  if (bytes.byteLength > ANYCHESS_BACKUP_LIMITS.maxCompressedBytes) {
    return { ok: false, issue: 'too-large', detail: 'compressed' };
  }
  // windowBits 15+32: auto-detect gzip/zlib. Raw deflate uses -15.
  const attempts: number[] = [15 + 32, -15];
  for (const windowBits of attempts) {
    try {
      const inflater = new pako.Inflate({ chunkSize: 16384, windowBits });
      let total = 0;
      const parts: Uint8Array[] = [];
      let overflow = false;
      inflater.onData = (chunk: string | Uint8Array) => {
        const part =
          typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : chunk;
        total += part.byteLength;
        if (total > maxBytes) {
          overflow = true;
          return;
        }
        parts.push(part);
      };
      inflater.push(bytes, true);
      if (overflow) {
        return { ok: false, issue: 'too-large', detail: 'uncompressed-stream' };
      }
      if (inflater.err) {
        continue;
      }
      let length = 0;
      for (const p of parts) length += p.byteLength;
      const merged = new Uint8Array(length);
      let offset = 0;
      for (const p of parts) {
        merged.set(p, offset);
        offset += p.byteLength;
      }
      if (merged.byteLength > maxBytes) {
        return { ok: false, issue: 'too-large', detail: 'uncompressed' };
      }
      const json = new TextDecoder('utf-8', { fatal: false }).decode(merged);
      return { ok: true, json };
    } catch (e) {
      if (e instanceof Error && /too-large/i.test(e.message)) {
        return { ok: false, issue: 'too-large', detail: 'uncompressed-stream' };
      }
      // try next windowBits
    }
  }
  return { ok: false, issue: 'corrupt', detail: 'inflate err' };
}

function decodeWire(raw: string): DecodeBackupResult {
  const wireBytes = utf8ByteLength(raw);
  if (wireBytes > ANYCHESS_BACKUP_LIMITS.maxWireBytes) {
    return { ok: false, issue: 'too-large', detail: 'wire' };
  }
  if (!raw.startsWith(WIRE_PREFIX)) {
    // Accept raw JSON envelope for older prototypes / tests.
    try {
      const parsed = JSON.parse(raw) as AnyChessBackupEnvelope;
      return {
        ok: true,
        envelope: parsed,
        uncompressedBytes: wireBytes,
      };
    } catch {
      return { ok: false, issue: 'corrupt', detail: 'missing ANYCHESS1 header' };
    }
  }
  const body = raw.slice(WIRE_PREFIX.length);
  if (body.startsWith('json:')) {
    const json = body.slice('json:'.length);
    const uncompressedBytes = utf8ByteLength(json);
    if (uncompressedBytes > ANYCHESS_BACKUP_LIMITS.maxUncompressedBytes) {
      return { ok: false, issue: 'too-large', detail: 'uncompressed' };
    }
    try {
      return {
        ok: true,
        envelope: JSON.parse(json) as AnyChessBackupEnvelope,
        uncompressedBytes,
      };
    } catch {
      return { ok: false, issue: 'corrupt', detail: 'json parse' };
    }
  }
  if (body.startsWith('gzip:')) {
    const b64 = body.slice('gzip:'.length);
    try {
      const bytes = decodeBase64ToBytes(b64);
      if (bytes.byteLength === 0) {
        return { ok: false, issue: 'corrupt', detail: 'empty-gzip' };
      }
      if (bytes.byteLength > ANYCHESS_BACKUP_LIMITS.maxCompressedBytes) {
        return { ok: false, issue: 'too-large', detail: 'compressed' };
      }
      const inflated = inflateGzipWithLimit(
        bytes,
        ANYCHESS_BACKUP_LIMITS.maxUncompressedBytes,
      );
      if (!inflated.ok) return inflated;
      try {
        return {
          ok: true,
          envelope: JSON.parse(inflated.json) as AnyChessBackupEnvelope,
          uncompressedBytes: utf8ByteLength(inflated.json),
        };
      } catch {
        return { ok: false, issue: 'corrupt', detail: 'json parse' };
      }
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
 * Structural validation before any live write (schemas → validateBusiness).
 */
export async function validateBackupEnvelope(
  envelope: AnyChessBackupEnvelope,
  opts?: { uncompressedBytes?: number; allowLegacyUnauthenticated?: boolean },
): Promise<DecodeBackupResult> {
  if (!envelope || typeof envelope !== 'object') {
    return { ok: false, issue: 'corrupt' };
  }
  if (envelope.magic !== ANYCHESS_BACKUP_MAGIC) {
    return { ok: false, issue: 'corrupt', detail: 'bad magic' };
  }
  if (envelope.formatVersion !== ANYCHESS_BACKUP_FORMAT_VERSION &&
    envelope.formatVersion !== ANYCHESS_BACKUP_SCORE_FORMAT_VERSION) {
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
  if (envelope.formatVersion === ANYCHESS_BACKUP_SCORE_FORMAT_VERSION) {
    if (!(await validateScoreAttachment(envelope.scoreJournal, envelope.accountScope.ownerId))) {
      return { ok: false, issue: 'bad-integrity', detail: 'opening-score-journal' };
    }
  } else if (envelope.scoreJournal !== undefined) {
    return { ok: false, issue: 'incompatible-version', detail: 'opening-score-journal' };
  }
  if (envelope.scoreJournal && envelope.inventory?.scoreEventCount !== envelope.scoreJournal.events.length) {
    return { ok: false, issue: 'inventory-mismatch', detail: 'opening-score-journal' };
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
    if (!isExtendedSyncableStorageKey(key)) {
      return { ok: false, issue: 'incoherent-ids', detail: key };
    }
    const value = envelope.docs[key];
    if (value != null && typeof value !== 'string') {
      return { ok: false, issue: 'corrupt', detail: `doc:${key}` };
    }
    if (
      typeof value === 'string' &&
      utf8ByteLength(value) > ANYCHESS_BACKUP_LIMITS.maxSingleDocBytes
    ) {
      return { ok: false, issue: 'too-large', detail: key };
    }
  }
  if (
    !envelope.integrity ||
    (envelope.integrity.algorithm !== 'sha256' &&
      envelope.integrity.algorithm !== 'fnv1a32') ||
    typeof envelope.integrity.digest !== 'string'
  ) {
    return { ok: false, issue: 'bad-integrity' };
  }
  if (
    !(await verifyDocsIntegrity(
      envelope.docs,
      envelope.integrity.digest,
      envelope.integrity.algorithm,
    ))
  ) {
    return { ok: false, issue: 'bad-integrity' };
  }
  if (envelope.integrity.scopeDigest == null) {
    if (!opts?.allowLegacyUnauthenticated) {
      return { ok: false, issue: 'bad-integrity', detail: 'scope-required' };
    }
  } else if (
    typeof envelope.integrity.scopeDigest !== 'string' ||
    envelope.integrity.scopeDigest !==
      (await scopeIntegrityDigest(envelope.accountScope.ownerId, envelope.docs))
  ) {
    return { ok: false, issue: 'bad-integrity', detail: 'owner-scope' };
  }
  return {
    ok: true,
    envelope,
    uncompressedBytes: opts?.uncompressedBytes ?? 0,
  };
}

export async function decodeAndValidateBackup(
  raw: string,
  opts?: { allowLegacyUnauthenticated?: boolean },
): Promise<DecodeBackupResult> {
  const decoded = decodeWire(raw);
  if (!decoded.ok) return decoded;
  return validateBackupEnvelope(decoded.envelope, {
    uncompressedBytes: decoded.uncompressedBytes,
    allowLegacyUnauthenticated: opts?.allowLegacyUnauthenticated,
  });
}

export function backupFilename(createdAt = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${createdAt.getFullYear()}${pad(createdAt.getMonth() + 1)}${pad(createdAt.getDate())}-${pad(createdAt.getHours())}${pad(createdAt.getMinutes())}${pad(createdAt.getSeconds())}`;
  return `AnyChess-sauvegarde-${stamp}.anychess`;
}
