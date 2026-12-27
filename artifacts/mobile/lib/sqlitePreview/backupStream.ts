/**
 * Bounded-memory access to backup files.
 * Files up to STREAM_THRESHOLD keep the historical whole-file path.
 */
import type { BackupFs } from './backupFs.ts';

export const STREAM_THRESHOLD = 32 * 1024 * 1024;
export const STREAM_CHUNK = 1024 * 1024;

export type IncrementalHash = { update(bytes: Uint8Array): void; digest(): string };

type StreamRuntime = { fs: BackupFs; sha256: (bytes: Uint8Array) => Promise<string>; hasher?: () => IncrementalHash };

export function canStream(runtime: StreamRuntime): boolean {
  return Boolean(runtime.fs.size && runtime.fs.readRange && runtime.fs.append && runtime.hasher);
}

async function large(runtime: StreamRuntime, path: string): Promise<number | null> {
  if (!canStream(runtime)) return null;
  const size = await runtime.fs.size!(path);
  return size > STREAM_THRESHOLD ? size : null;
}

export async function fileSize(runtime: StreamRuntime, path: string): Promise<number> {
  return runtime.fs.size ? runtime.fs.size(path) : (await runtime.fs.readBytes(path)).byteLength;
}

export async function* fileChunks(fs: BackupFs, path: string, size: number, chunk = STREAM_CHUNK): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < size; at += chunk) {
    const want = Math.min(chunk, size - at);
    const part = await fs.readRange!(path, at, want);
    if (part.byteLength !== want) throw new Error('sqlitepreview_backup_digest_mismatch');
    yield part;
  }
}

/** Physical SHA-256 and length of a file. */
export async function fileDigest(runtime: StreamRuntime, path: string): Promise<{ sha256: string; bytes: number }> {
  const size = await large(runtime, path);
  if (size === null) {
    const bytes = await runtime.fs.readBytes(path);
    return { sha256: await runtime.sha256(bytes), bytes: bytes.byteLength };
  }
  const hash = runtime.hasher!();
  for await (const part of fileChunks(runtime.fs, path, size)) hash.update(part);
  return { sha256: hash.digest(), bytes: size };
}

export async function copyFileExclusive(runtime: StreamRuntime, from: string, to: string): Promise<void> {
  const size = await large(runtime, from);
  if (size === null) {
    await runtime.fs.writeExclusive(to, await runtime.fs.readBytes(from));
    return;
  }
  let first = true;
  for await (const part of fileChunks(runtime.fs, from, size)) {
    if (first) await runtime.fs.writeExclusive(to, part);
    else await runtime.fs.append!(to, part);
    first = false;
  }
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Portable incremental SHA-256 for runtimes without a streaming digest. */
export function portableSha256(): IncrementalHash {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const buf = new Uint8Array(64);
  let fill = 0;
  let total = 0;
  const block = (b: Uint8Array, o: number) => {
    for (let i = 0; i < 16; i++) w[i] = (b[o + 4 * i]! << 24) | (b[o + 4 * i + 1]! << 16) | (b[o + 4 * i + 2]! << 8) | b[o + 4 * i + 3]!;
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!, y = w[i - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = w[i - 16]! + s0 + w[i - 7]! + s1;
    }
    let a = h[0]!, bb = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + s1 + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0]! += a; h[1]! += bb; h[2]! += c; h[3]! += d; h[4]! += e; h[5]! += f; h[6]! += g; h[7]! += hh;
  };
  return {
    update(bytes) {
      total += bytes.length;
      let i = 0;
      if (fill) {
        while (fill < 64 && i < bytes.length) buf[fill++] = bytes[i++]!;
        if (fill < 64) return;
        block(buf, 0);
        fill = 0;
      }
      for (; i + 64 <= bytes.length; i += 64) block(bytes, i);
      while (i < bytes.length) buf[fill++] = bytes[i++]!;
    },
    digest() {
      const bits = total * 8;
      buf[fill++] = 0x80;
      if (fill > 56) { buf.fill(0, fill); block(buf, 0); fill = 0; }
      buf.fill(0, fill, 56);
      const view = new DataView(buf.buffer);
      view.setUint32(56, Math.floor(bits / 2 ** 32));
      view.setUint32(60, bits >>> 0);
      block(buf, 0);
      return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
    },
  };
}
