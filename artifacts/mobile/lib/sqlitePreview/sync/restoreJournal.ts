/**
 * Immutable, individually verified blocks of the restore reconciliation journal.
 * A small sealed manifest names index pages; each index page names blocks.
 * Payloads are stored verbatim after a JSON header, without a second escaping.
 */
import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { joinBackupPath } from '../backupFs.ts';
import { portableSha256, type IncrementalHash } from '../backupStream.ts';
import { SqlitePreviewError } from '../errors.ts';
import type { GenerationBackupRuntime } from '../generationBackupProtocol.ts';
import { syncPayloadDigest } from './outbox.ts';

export const JOURNAL_BLOCK_CHARS = 1024 * 1024;
export const JOURNAL_BLOCK_ROWS = 500;
const INDEX_PAGE = 256;
const ID_BLOCK = 2048;

export const SECTIONS = ['pending', 'acked', 'conflicts', 'technical', 'entities', 'tombstones', 'ids'] as const;
export type Section = (typeof SECTIONS)[number];

/** [length in UTF-16 units, sha256, rows, first key] */
type BlockRef = [number, string, number, string?];
type PageRef = [number, string];
export type SectionRef = { rows: number; blocks: number; pages: PageRef[] };
export type JournalIndex = Record<Section, SectionRef>;

export type Row = Record<string, any>;

const BODY: Partial<Record<Section, string>> = { pending: 'payload', acked: 'payload', conflicts: 'payload', technical: 'value' };

export const blocksRoot = (root: string) => joinBackupPath(root, 'sync-reconcile.blocks');
export const blocksDir = (root: string, id: string) => joinBackupPath(blocksRoot(root), /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : `x-${[...id].map((c) => c.codePointAt(0)!.toString(16)).join('').slice(0, 120)}`);

const unreadable = () => new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
const isHash = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

/** Byte order of UTF-8, which is SQLite's BINARY collation. */
export function compareKeys(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // Surrogates sort after U+E000..U+FFFF in UTF-8.
    if (x >= 0xd800) x += x < 0xe000 ? 0x2000 : -0x800;
    if (y >= 0xd800) y += y < 0xe000 ? 0x2000 : -0x800;
    return x - y;
  }
  return a.length - b.length;
}

function wellFormed(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0xd800 || c > 0xdfff) continue;
    const d = s.charCodeAt(i + 1);
    if (c > 0xdbff || !(d >= 0xdc00 && d <= 0xdfff)) return false;
    i++;
  }
  return true;
}

export function validIndex(index: unknown): index is JournalIndex {
  if (!index || typeof index !== 'object') return false;
  return SECTIONS.every((s) => {
    const r = (index as JournalIndex)[s];
    return r && isCount(r.rows) && isCount(r.blocks) && Array.isArray(r.pages) && r.pages.length === Math.ceil(r.blocks / INDEX_PAGE) &&
      r.pages.every((p) => Array.isArray(p) && isCount(p[0]) && isHash(p[1])) && (r.rows === 0) === (r.blocks === 0);
  });
}

async function writeVerified(runtime: GenerationBackupRuntime, path: string, text: string): Promise<string> {
  const sha = await syncPayloadDigest(text);
  await runtime.fs.writeExclusive(path, text);
  await runtime.fs.syncFile?.(path);
  const back = await runtime.fs.readText(path);
  if (back !== text) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_incomplete');
  return sha;
}

async function readVerified(runtime: GenerationBackupRuntime, path: string, length: number, sha: string): Promise<string> {
  if (!(await runtime.fs.exists(path))) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_block_missing');
  const text = await runtime.fs.readText(path);
  if (text == null || text.length !== length || (await syncPayloadDigest(text)) !== sha) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_block_corrupt');
  }
  return text;
}

class SectionWriter {
  private refs: BlockRef[] = [];
  private pages: PageRef[] = [];
  private blocks = 0;
  private rows = 0;
  private head: Row[] = [];
  private lengths: number[] = [];
  private bodies: string[] = [];
  private chars = 0;
  private readonly runtime: GenerationBackupRuntime;
  private readonly dir: string;
  private readonly id: string;
  private readonly section: Section;

  constructor(runtime: GenerationBackupRuntime, dir: string, id: string, section: Section) {
    this.runtime = runtime; this.dir = dir; this.id = id; this.section = section;
  }

  async add(row: Row) {
    const field = BODY[this.section];
    if (field && this.head.length && this.chars + String(row[field] ?? '').length > JOURNAL_BLOCK_CHARS) await this.flush();
    let meta: Row = row;
    let length = -1;
    if (field && typeof row[field] === 'string' && wellFormed(row[field])) {
      meta = { ...row, [field]: '' };
      length = row[field].length;
      this.bodies.push(row[field]);
      this.chars += length;
    }
    this.head.push(meta);
    this.lengths.push(length);
    this.chars += 256;
    const limit = this.section === 'ids' ? ID_BLOCK : JOURNAL_BLOCK_ROWS;
    if (this.head.length >= limit || (this.section !== 'ids' && this.chars >= JOURNAL_BLOCK_CHARS)) await this.flush();
  }

  private async flush() {
    if (!this.head.length) return;
    const header = JSON.stringify({ j: this.id, s: this.section, i: this.blocks, r: this.head, l: this.lengths });
    const text = `${header}\n${this.bodies.join('')}`;
    const sha = await writeVerified(this.runtime, joinBackupPath(this.dir, `${this.section}-${this.blocks}.blk`), text);
    const ref: BlockRef = [text.length, sha, this.head.length];
    if (this.section === 'ids') ref.push(this.head[0]!.id);
    this.refs.push(ref);
    this.blocks++;
    this.rows += this.head.length;
    this.head = []; this.lengths = []; this.bodies = []; this.chars = 0;
    if (this.refs.length === INDEX_PAGE) await this.flushPage();
  }

  private async flushPage() {
    if (!this.refs.length) return;
    const text = JSON.stringify(this.refs);
    const sha = await writeVerified(this.runtime, joinBackupPath(this.dir, `${this.section}-index-${this.pages.length}.json`), text);
    this.pages.push([text.length, sha]);
    this.refs = [];
  }

  async finish(): Promise<SectionRef> {
    await this.flush();
    await this.flushPage();
    return { rows: this.rows, blocks: this.blocks, pages: this.pages };
  }
}

export class JournalWriter {
  readonly dir: string;
  private readonly runtime: GenerationBackupRuntime;
  private readonly writers: Record<Section, SectionWriter>;
  private idRun: string[] = [];
  private runs = 0;
  private sorted: boolean;

  private constructor(runtime: GenerationBackupRuntime, dir: string, id: string, sorted: boolean) {
    this.runtime = runtime;
    this.dir = dir;
    this.sorted = sorted;
    this.writers = Object.fromEntries(SECTIONS.map((s) => [s, new SectionWriter(runtime, dir, id, s)])) as Record<Section, SectionWriter>;
  }

  static async create(runtime: GenerationBackupRuntime, root: string, id: string, sortedIds = true) {
    const dir = blocksDir(root, id);
    await runtime.fs.remove(dir, { recursive: true });
    await runtime.fs.mkdir(dir);
    return new JournalWriter(runtime, dir, id, sortedIds);
  }

  async add(section: Section, row: Row) {
    await this.writers[section].add(row);
    if (!this.sorted && (section === 'pending' || section === 'acked')) {
      this.idRun.push(row.op_id);
      if (this.idRun.length >= ID_BLOCK * 4) await this.spill();
    }
  }

  addId(id: string) { return this.writers.ids.add({ id }); }

  private async spill() {
    if (!this.idRun.length) return;
    this.idRun.sort(compareKeys);
    await this.runtime.fs.writeExclusive(joinBackupPath(this.dir, `run-${this.runs++}.tmp`), JSON.stringify(this.idRun));
    this.idRun = [];
  }

  /** Merges spilled runs into one sorted index, holding one run of each input. */
  private async mergeRuns() {
    await this.spill();
    const runs: Array<{ ids: string[]; at: number }> = [];
    for (let i = 0; i < this.runs; i++) runs.push({ ids: JSON.parse((await this.runtime.fs.readText(joinBackupPath(this.dir, `run-${i}.tmp`)))!), at: 0 });
    for (;;) {
      let best: (typeof runs)[number] | null = null;
      for (const r of runs) if (r.at < r.ids.length && (!best || compareKeys(r.ids[r.at]!, best.ids[best.at]!) < 0)) best = r;
      if (!best) break;
      await this.addId(best.ids[best.at++]!);
    }
    for (let i = 0; i < this.runs; i++) await this.runtime.fs.remove(joinBackupPath(this.dir, `run-${i}.tmp`));
  }

  async finish(): Promise<JournalIndex> {
    if (!this.sorted) await this.mergeRuns();
    const out = {} as JournalIndex;
    for (const s of SECTIONS) out[s] = await this.writers[s].finish();
    await this.runtime.fs.syncDir?.(this.dir);
    return out;
  }
}

export class JournalReader {
  private readonly runtime: GenerationBackupRuntime;
  private readonly dir: string;
  private readonly id: string;
  readonly index: JournalIndex;
  private page: { key: string; refs: BlockRef[] } | null = null;
  private idBlock: { i: number; ids: Set<string> } | null = null;
  private idFirst: string[] | null = null;

  constructor(runtime: GenerationBackupRuntime, root: string, id: string, index: JournalIndex) {
    this.runtime = runtime;
    this.dir = blocksDir(root, id);
    this.id = id;
    this.index = index;
  }

  private async ref(section: Section, i: number): Promise<BlockRef> {
    const s = this.index[section];
    const p = Math.floor(i / INDEX_PAGE);
    const key = `${section}-index-${p}.json`;
    if (this.page?.key !== key) {
      const [length, sha] = s.pages[p]!;
      const refs = JSON.parse(await readVerified(this.runtime, joinBackupPath(this.dir, key), length, sha)) as BlockRef[];
      if (!Array.isArray(refs) || refs.length !== Math.min(INDEX_PAGE, s.blocks - p * INDEX_PAGE)) throw unreadable();
      this.page = { key, refs };
    }
    return this.page.refs[i % INDEX_PAGE]!;
  }

  async block(section: Section, i: number): Promise<Row[]> {
    const [length, sha, count] = await this.ref(section, i);
    const text = await readVerified(this.runtime, joinBackupPath(this.dir, `${section}-${i}.blk`), length, sha);
    const cut = text.indexOf('\n');
    const h = JSON.parse(text.slice(0, cut)) as { j: string; s: string; i: number; r: Row[]; l: number[] };
    if (h.j !== this.id || h.s !== section || h.i !== i || h.r.length !== count || h.l.length !== count) throw unreadable();
    const field = BODY[section];
    let at = cut + 1;
    for (let k = 0; k < count; k++) {
      const n = h.l[k]!;
      if (n < 0) continue;
      h.r[k]![field!] = text.slice(at, at + n);
      at += n;
    }
    if (at !== text.length) throw unreadable();
    return h.r;
  }

  /** Checks every block once before anything is written. */
  async verify(check: (section: Section, row: Row) => void) {
    for (const s of SECTIONS) {
      let rows = 0;
      for (let i = 0; i < this.index[s].blocks; i++) {
        const block = await this.block(s, i);
        rows += block.length;
        for (const row of block) check(s, row);
      }
      if (rows !== this.index[s].rows) throw unreadable();
    }
  }

  async hasId(opId: string): Promise<boolean> {
    const n = this.index.ids.blocks;
    if (!n) return false;
    if (!this.idFirst) {
      const first: string[] = [];
      for (let i = 0; i < n; i++) first.push((await this.ref('ids', i))[3]!);
      this.idFirst = first;
    }
    let lo = 0, hi = n - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (compareKeys(this.idFirst[mid]!, opId) <= 0) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (found < 0) return false;
    if (this.idBlock?.i !== found) this.idBlock = { i: found, ids: new Set((await this.block('ids', found)).map((r) => r.id as string)) };
    return this.idBlock.ids.has(opId);
  }

  cursor(section: Section, pos: Position = { b: 0, o: 0 }) { return new Cursor(this, section, pos); }
}

export type Position = { b: number; o: number };

/** Sequential reader over one section that holds a single block. */
export class Cursor {
  private rows: Row[] | null = null;
  readonly pos: Position;
  private readonly reader: JournalReader;
  private readonly section: Section;
  constructor(reader: JournalReader, section: Section, pos: Position) {
    this.reader = reader; this.section = section; this.pos = { ...pos };
  }
  async peek(): Promise<Row | null> {
    while (this.pos.b < this.reader.index[this.section].blocks) {
      this.rows ??= await this.reader.block(this.section, this.pos.b);
      if (this.pos.o < this.rows.length) return this.rows[this.pos.o]!;
      this.pos.b++; this.pos.o = 0; this.rows = null;
    }
    return null;
  }
  async next(): Promise<Row | null> {
    const row = await this.peek();
    if (row) this.pos.o++;
    return row;
  }
}

/** Reads a table in key order, sizing each page from the rows seen before. */
export async function* scanTable<T extends Record<string, SqlValue>>(
  db: OpeningsSqlDatabase, table: string, keys: string[], where = '1', params: SqlValue[] = [], after: SqlValue[] | null = null,
): AsyncGenerator<T> {
  const order = keys.join(', ');
  const body = table === 'sync_meta' ? 'value' : table === 'sync_outbox' || table === 'sync_conflicts' ? 'payload' : null;
  let last = after;
  let sizes: number[] = [];
  for (;;) {
    const cond = last ? `AND (${order}) > (${keys.map(() => '?').join(', ')})` : '';
    const args = last ? [...params, ...last] : params;
    let page = 500;
    if (body) {
      // Sizes are read first, so a page never holds more content than one block.
      if (!sizes.length) sizes = (await db.getAll<{ n: number }>(`SELECT length(${body}) AS n FROM ${table} WHERE ${where} ${cond} ORDER BY ${order} LIMIT 500`, args)).map((r) => Number(r.n));
      if (!sizes.length) return;
      let chars = 0;
      page = 0;
      for (const n of sizes) {
        chars += n + 256;
        if (page && chars > JOURNAL_BLOCK_CHARS) break;
        page++;
      }
      sizes = sizes.slice(page);
    }
    const rows = await db.getAll<T>(`SELECT * FROM ${table} WHERE ${where} ${cond} ORDER BY ${order} LIMIT ${page}`, args);
    for (const row of rows) yield row;
    if (rows.length < page) return;
    const tail = rows[rows.length - 1]!;
    last = keys.map((k) => tail[k]!);
  }
}

/** Incremental SHA-256 of text pieces. */
export class TextHash {
  private readonly hash: IncrementalHash;
  private readonly encoder = new TextEncoder();
  constructor(runtime?: Pick<GenerationBackupRuntime, 'hasher'>) { this.hash = (runtime?.hasher ?? portableSha256)(); }
  add(text: string) { this.hash.update(this.encoder.encode(text)); return this; }
  digest() { return this.hash.digest(); }
}
