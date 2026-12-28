/**
 * Segmented cloud backup for snapshots larger than one storage object.
 *
 * The object at the backup's storage path is a manifest. Each segment is an
 * immutable object beside it, named by its SHA-256, under the same account and
 * application prefix. Segments are compressed only when that saves space, so
 * incompressible data is stored as is. Every object stays within the existing
 * 32 MiB storage limit and no server migration is needed.
 */
import pako from 'pako';
import { canStream, fileChunks } from './backupStream.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';
import { isMissingObject, SqliteCloudBackupError, type SqliteCloudBackupRemote } from './sqliteCloudBackupRemote.ts';

export const SEGMENT_FORMAT = 'anychess-sqlite-segments';
export const SEGMENT_VERSION = 1;
export const SEGMENT_BYTES = 4 * 1024 * 1024;
/** Upper bound of one reassembled snapshot. */
export const SEGMENTED_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export type Segment = { sha256: string; bytes: number; storedSha256: string; storedBytes: number; encoding: 'raw' | 'deflate' };
export type SegmentManifest = {
  format: typeof SEGMENT_FORMAT;
  version: typeof SEGMENT_VERSION;
  owner: string;
  appId: string;
  sha256: string;
  bytes: number;
  segmentBytes: number;
  segments: Segment[];
};

const integrity = () => new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation', { substep: 'segments' });
const HEX = /^[0-9a-f]{64}$/;

export function isSegmented(inventory: Record<string, unknown> | null | undefined): boolean {
  return inventory?.format === SEGMENT_FORMAT;
}

export function segmentPath(prefix: string, storedSha256: string) {
  return `${prefix}/segments/${storedSha256}.seg`;
}

function encode(raw: Uint8Array): { stored: Uint8Array; encoding: Segment['encoding'] } {
  const packed = pako.deflate(raw);
  return packed.byteLength < raw.byteLength * 0.95 ? { stored: packed, encoding: 'deflate' } : { stored: raw, encoding: 'raw' };
}

function decode(stored: Uint8Array, s: Segment): Uint8Array {
  if (s.encoding === 'raw') return stored;
  const inflater = new pako.Inflate({ chunkSize: 64 * 1024 });
  const out = new Uint8Array(s.bytes);
  let at = 0;
  let overflow = false;
  inflater.onData = (chunk) => {
    const part = chunk as Uint8Array;
    if (at + part.length > out.length) { overflow = true; return; }
    out.set(part, at);
    at += part.length;
  };
  inflater.push(stored, true);
  if (overflow || inflater.err || at !== s.bytes) throw integrity();
  return out;
}

/** Describes a snapshot as segments. Deterministic for the same bytes. */
export async function buildSegmentManifest(runtime: GenerationBackupRuntime, path: string, owner: string, appId: string, segmentBytes = SEGMENT_BYTES): Promise<SegmentManifest> {
  if (!canStream(runtime)) throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large', 'preparation', { substep: 'taille' });
  const bytes = await runtime.fs.size!(path);
  if (bytes <= 0 || bytes > SEGMENTED_MAX_BYTES) throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large', 'preparation', { substep: 'taille' });
  const whole = runtime.hasher!();
  const segments: Segment[] = [];
  for await (const raw of fileChunks(runtime.fs, path, bytes, segmentBytes)) {
    whole.update(raw);
    const sha256 = await runtime.sha256(raw);
    const { stored, encoding } = encode(raw);
    segments.push({ sha256, bytes: raw.byteLength, encoding, storedBytes: stored.byteLength, storedSha256: encoding === 'raw' ? sha256 : await runtime.sha256(stored) });
  }
  return { format: SEGMENT_FORMAT, version: SEGMENT_VERSION, owner, appId, sha256: whole.digest(), bytes, segmentBytes, segments };
}

export const manifestBytes = (m: SegmentManifest) => new TextEncoder().encode(JSON.stringify(m));

export function parseSegmentManifest(bytes: Uint8Array, owner: string, appId: string): SegmentManifest {
  let m: SegmentManifest;
  try { m = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as SegmentManifest; } catch { throw integrity(); }
  if (!m || m.format !== SEGMENT_FORMAT || m.version !== SEGMENT_VERSION) throw integrity();
  if (m.owner !== owner || m.appId !== appId) throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'validation', { substep: 'segments' });
  if (!HEX.test(m.sha256) || !Number.isSafeInteger(m.bytes) || m.bytes <= 0 || m.bytes > SEGMENTED_MAX_BYTES ||
      !Number.isSafeInteger(m.segmentBytes) || m.segmentBytes <= 0 || m.segmentBytes > 16 * 1024 * 1024 || !Array.isArray(m.segments)) throw integrity();
  let total = 0;
  m.segments.forEach((s, i) => {
    const last = i === m.segments.length - 1;
    if (!s || !HEX.test(s.sha256) || !HEX.test(s.storedSha256) || (s.encoding !== 'raw' && s.encoding !== 'deflate') ||
        !Number.isSafeInteger(s.bytes) || s.bytes <= 0 || s.bytes > m.segmentBytes || (!last && s.bytes !== m.segmentBytes) ||
        !Number.isSafeInteger(s.storedBytes) || s.storedBytes <= 0 || s.storedBytes > s.bytes) throw integrity();
    total += s.bytes;
  });
  if (total !== m.bytes) throw integrity();
  return m;
}

async function readSegment(runtime: GenerationBackupRuntime, remote: SqliteCloudBackupRemote, prefix: string, s: Segment): Promise<Uint8Array> {
  const stored = await remote.download(segmentPath(prefix, s.storedSha256));
  if (stored.byteLength !== s.storedBytes || (await runtime.sha256(stored)) !== s.storedSha256) throw integrity();
  const raw = decode(stored, s);
  if (raw.byteLength !== s.bytes || (s.encoding !== 'raw' && (await runtime.sha256(raw)) !== s.sha256)) throw integrity();
  return raw;
}

/** Uploads and verifies each segment. Segments already present are reused, which resumes an interrupted upload. */
export async function uploadSegments(runtime: GenerationBackupRuntime, remote: SqliteCloudBackupRemote, prefix: string, path: string, m: SegmentManifest, guard: () => void) {
  let i = 0;
  const done = new Set<string>();
  for await (const raw of fileChunks(runtime.fs, path, m.bytes, m.segmentBytes)) {
    const s = m.segments[i++]!;
    if (done.has(s.storedSha256)) continue;
    const { stored } = encode(raw);
    if ((await runtime.sha256(stored)) !== s.storedSha256) throw integrity();
    guard();
    try {
      await remote.upload(segmentPath(prefix, s.storedSha256), stored);
    } catch (error) {
      if (!(error instanceof SqliteCloudBackupError) || error.code !== 'sqlite_cloud_backup_exists') throw error;
    }
    await readSegment(runtime, remote, prefix, s);
    done.add(s.storedSha256);
  }
}

/** Verifies every segment and, when `target` is given, writes the snapshot there. */
export async function assembleSegments(runtime: GenerationBackupRuntime, remote: SqliteCloudBackupRemote, prefix: string, m: SegmentManifest, target?: string) {
  if (!canStream(runtime)) throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large', 'validation', { substep: 'segments' });
  const whole = runtime.hasher!();
  let first = true;
  for (const s of m.segments) {
    const raw = await readSegment(runtime, remote, prefix, s);
    whole.update(raw);
    if (target) {
      if (first) await runtime.fs.writeExclusive(target, raw);
      else await runtime.fs.append!(target, raw);
      first = false;
    }
  }
  if (whole.digest() !== m.sha256) throw integrity();
  if (target) await runtime.fs.syncFile?.(target);
}

/**
 * Restores missing segments of a stored manifest from a local snapshot that holds
 * the same bytes. Returns false when a missing segment cannot be rebuilt.
 */
export async function repairSegments(runtime: GenerationBackupRuntime, remote: SqliteCloudBackupRemote, prefix: string, stored: SegmentManifest, path: string, local: SegmentManifest | null, guard: () => void): Promise<boolean> {
  const available = new Map<string, number>();
  local?.segments.forEach((s, i) => available.set(s.storedSha256, i * local.segmentBytes));
  const checked = new Set<string>();
  for (const s of stored.segments) {
    if (checked.has(s.storedSha256)) continue;
    checked.add(s.storedSha256);
    try {
      await readSegment(runtime, remote, prefix, s);
      continue;
    } catch (error) {
      if (!isMissingObject(error)) throw error;
    }
    const offset = available.get(s.storedSha256);
    if (offset === undefined) return false;
    const { stored: bytes } = encode(await runtime.fs.readRange!(path, offset, s.bytes));
    if ((await runtime.sha256(bytes)) !== s.storedSha256) throw integrity();
    guard();
    try {
      await remote.upload(segmentPath(prefix, s.storedSha256), bytes);
    } catch (error) {
      if (!(error instanceof SqliteCloudBackupError) || error.code !== 'sqlite_cloud_backup_exists') throw error;
    }
    await readSegment(runtime, remote, prefix, s);
  }
  return true;
}
