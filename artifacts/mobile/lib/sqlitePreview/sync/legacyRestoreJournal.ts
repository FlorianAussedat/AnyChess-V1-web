/**
 * Streaming reader for version 1 reconciliation journals, which hold the whole
 * preserved state in one JSON document. Only one element is materialized at a time.
 */
import { fileChunks, portableSha256 } from '../backupStream.ts';
import { SqlitePreviewError } from '../errors.ts';
import type { GenerationBackupRuntime } from '../generationBackupProtocol.ts';

export const LEGACY_ARRAYS = ['pending', 'acked', 'conflicts', 'tombstones', 'entities', 'technical'] as const;
export type LegacyArray = (typeof LEGACY_ARRAYS)[number];

const unreadable = () => new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');

/** Splits a JSON object into its members, emitting array elements of `nested` one by one. */
class Splitter {
  private depth = 0;
  private inString = false;
  private escape = false;
  private buf: string[] = [];
  private key = '';
  private path: string[] = [];
  private capture = false;
  private mode: 'key' | 'value' = 'key';
  readonly top: Record<string, unknown> = {};
  readonly preserved: Record<string, unknown> = {};
  readonly seen = new Set<string>();
  private pending: Array<[LegacyArray, unknown]> = [];
  private started = false;
  private ended = false;

  private take() { const s = this.buf.join(''); this.buf = []; return s; }

  feed(text: string) {
    let from = 0;
    const flush = (to: number) => { if (this.capture && to > from) this.buf.push(text.slice(from, to)); from = to; };
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (c === 92) this.escape = true;
        else if (c === 34) this.inString = false;
        continue;
      }
      if (c === 34) {
        if (this.mode === 'key' && this.structural()) { from = i; this.capture = true; }
        else if (this.mode === 'value' && this.leafStart()) { from = i; this.capture = true; }
        this.inString = true;
        continue;
      }
      if (c === 123 || c === 91) {
        if (this.depth === 0) {
          if (this.started || c !== 123) throw unreadable();
          this.started = true; this.depth = 1; this.mode = 'key';
          continue;
        }
        if (this.depth === 1 && this.key === 'preserved' && c === 123 && this.mode === 'value') {
          this.path.push('preserved'); this.depth = 2; this.mode = 'key'; this.capture = false;
          continue;
        }
        if (this.depth === 2 && this.path[0] === 'preserved' && c === 91 && (LEGACY_ARRAYS as readonly string[]).includes(this.key) && this.mode === 'value') {
          this.seen.add(this.key);
          this.path.push(this.key); this.depth = 3; this.mode = 'value'; this.capture = false;
          continue;
        }
        if (this.leafStart()) { from = i; this.capture = true; }
        this.depth++;
        continue;
      }
      if (c === 125 || c === 93) {
        if (this.depth === this.base()) {
          flush(i);
          this.endValue();
          this.depth--;
          if (this.depth === 0) this.ended = true;
          else { this.path.pop(); this.mode = 'value'; this.key = ''; }
          this.capture = false;
          continue;
        }
        this.depth--;
        if (this.depth < 0) throw unreadable();
        continue;
      }
      if (this.depth === this.base()) {
        if (c === 58 && this.mode === 'key') {
          flush(i);
          this.key = JSON.parse(this.take()) as string;
          this.mode = 'value'; this.capture = false;
          continue;
        }
        if (c === 44) {
          flush(i);
          this.endValue();
          this.mode = this.depth === 3 ? 'value' : 'key';
          this.capture = false;
          continue;
        }
        if (this.mode === 'value' && !this.capture && c > 32) {
          from = i; this.capture = true;
        }
      } else if (this.depth === 0 && c > 32) throw unreadable();
    }
    flush(text.length);
  }

  private base() { return this.path.length + 1; }
  private structural() { return this.depth === this.base() && this.depth < 3; }
  private leafStart() { return this.depth === this.base() && !this.capture; }

  private endValue() {
    const raw = this.take().trim();
    if (!raw) return;
    const value = JSON.parse(raw) as unknown;
    if (this.depth === 3) this.pending.push([this.path[1] as LegacyArray, value]);
    else if (this.depth === 2) this.preserved[this.key] = value;
    else this.top[this.key] = value;
  }

  drain() { const out = this.pending; this.pending = []; return out; }
  finish() { if (!this.ended || this.depth !== 0 || this.inString) throw unreadable(); }
}

async function* chunks(runtime: GenerationBackupRuntime, path: string): AsyncGenerator<Uint8Array> {
  if (runtime.fs.size && runtime.fs.readRange) yield* fileChunks(runtime.fs, path, await runtime.fs.size(path), 256 * 1024);
  else yield await runtime.fs.readBytes(path);
}

/** Verifies the seal and walks a version 1 journal. */
export async function readLegacyJournal(runtime: GenerationBackupRuntime, path: string, each?: (name: LegacyArray, row: any) => Promise<void>) {
  const hash = (runtime.hasher ?? portableSha256)();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const split = new Splitter();
  let seal = '';
  let inBody = false;
  let blank = true;
  try {
    for await (let part of chunks(runtime, path)) {
      if (!inBody) {
        const nl = part.indexOf(10);
        const head = nl < 0 ? part : part.subarray(0, nl);
        seal += new TextDecoder().decode(head);
        if (seal.trim()) blank = false;
        if (nl < 0) { if (seal.length > 64) throw unreadable(); continue; }
        part = part.subarray(nl + 1);
        inBody = true;
      }
      hash.update(part);
      split.feed(decoder.decode(part, { stream: true }));
      for (const [name, row] of split.drain()) await each?.(name, row);
    }
    if (!inBody) throw blank ? new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_empty') : unreadable();
    split.feed(decoder.decode());
    for (const [name, row] of split.drain()) await each?.(name, row);
    split.finish();
  } catch (error) {
    if (error instanceof SqlitePreviewError) throw error;
    if (error instanceof SyntaxError || error instanceof TypeError) throw unreadable();
    throw error;
  }
  if (hash.digest() !== seal) throw unreadable();
  return { top: split.top, preserved: split.preserved, seen: split.seen };
}
