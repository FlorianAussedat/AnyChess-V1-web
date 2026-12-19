/**
 * Read-only SQLite header parse. Uses the first 100 bytes only.
 * Does not open the database, checkpoint WAL, or change journal mode.
 */
export type SqliteHeaderFacts = {
  status: 'measured' | 'corrupt' | 'unavailable';
  pageSize?: number;
  pageCount?: number;
  freelistCount?: number;
  /** Header does not store max_page_count; always unknown without a safe pragma. */
  maxPageCount: null;
  databaseBytesFromPages?: number;
};

const MAGIC = 'SQLite format 3\0';

function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function u32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const binary =
    typeof globalThis.atob === 'function'
      ? globalThis.atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function parseSqliteHeader(bytes: Uint8Array | null | undefined): SqliteHeaderFacts {
  if (!bytes || bytes.length < 100) {
    return { status: 'unavailable', maxPageCount: null };
  }
  let magic = '';
  for (let i = 0; i < 16; i++) magic += String.fromCharCode(bytes[i]!);
  if (magic !== MAGIC) return { status: 'corrupt', maxPageCount: null };
  const rawPageSize = u16(bytes, 16);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
    return { status: 'corrupt', maxPageCount: null };
  }
  const pageCount = u32(bytes, 28);
  const freelistCount = u32(bytes, 36);
  return {
    status: 'measured',
    pageSize,
    pageCount,
    freelistCount,
    maxPageCount: null,
    databaseBytesFromPages: pageCount * pageSize,
  };
}
