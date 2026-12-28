/**
 * Reads immutable remote versions in bounded chunks and reuses content this
 * database already holds. Partial content is stored so an interruption resumes
 * at the next byte.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { syncPayloadDigest } from '../outbox.ts';
import type { SyncEntityKind } from '../schema.ts';
import { ARCHIVED_PAYLOAD, deleteMetaPrefix, META, metaRange } from '../technical.ts';
import { SYNC_LIMITS, SyncTransportError, contentCapacity, chunkWireBytes, utf8Length, type ContentItem, type ContentRequest, type RemoteEntity, type SyncRequestScope, type SyncTransport, type VersionRef, type WireEntity } from './contract.ts';
import { adaptiveRead, requestSize, responseTooLarge, type SyncLimits } from './limits.ts';
import { collect, type SyncMeasure } from './metrics.ts';
import { ENTITY_WHERE, type SyncStore } from './store.ts';
import { checkContent, checkEntity, decodeBase64, encodeBase64, InvalidSyncResponse } from './validate.ts';

export type ContentContext = {
  store: SyncStore;
  transport: SyncTransport;
  scope: SyncRequestScope & { generation: number };
  limits: SyncLimits;
  local: (db: OpeningsSqlDatabase, kind: SyncEntityKind, id: string) => Promise<string | null>;
};

const chunkPrefix = (r: VersionRef) => `${META.chunk}${r.digest}:`;
const chunkKey = (r: VersionRef, offset: number) => `${chunkPrefix(r)}${String(offset).padStart(8, '0')}`;

export function entityFrom(r: VersionRef, payload: string): RemoteEntity {
  const { bytes: _bytes, ...rest } = r;
  return { ...rest, payload };
}

export function refOf(e: WireEntity): VersionRef {
  const { payload: _p, content: _c, bytes, ...rest } = e;
  return { ...rest, bytes: bytes ?? 0 };
}

/** Content with this digest already stored for the same entity. */
export async function heldContent(ctx: ContentContext, r: VersionRef): Promise<string | null> {
  const { store } = ctx;
  const key = store.key(r.entityKind, r.entityId);
  const conflict = await store.db.getFirst<{ payload: string }>(`SELECT payload FROM sync_conflicts WHERE ${ENTITY_WHERE} AND digest = ? LIMIT 1`, [...key, r.digest]);
  if (conflict) return conflict.payload;
  const op = await store.db.getFirst<{ payload: string }>(
    `SELECT payload FROM sync_outbox WHERE ${ENTITY_WHERE} AND digest = ? AND payload != ? LIMIT 1`, [...key, r.digest, ARCHIVED_PAYLOAD],
  );
  if (op) return op.payload;
  const state = await store.state(store.db, r.entityKind, r.entityId);
  if (state?.digest === r.digest && !Number(state.deleted)) {
    const payload = await ctx.local(store.db, r.entityKind as SyncEntityKind, r.entityId);
    if (payload !== null && (await syncPayloadDigest(payload)) === r.digest) return payload;
  }
  return null;
}

async function stored(db: OpeningsSqlDatabase, r: VersionRef): Promise<Uint8Array> {
  const out = new Uint8Array(r.bytes);
  let at = 0;
  let after = '';
  for (;;) {
    const rows = await metaRange(db, chunkPrefix(r), after, 16);
    for (const row of rows) {
      const offset = Number(row.key.slice(chunkPrefix(r).length));
      const part = decodeBase64(row.value);
      if (offset !== at || at + part.length > r.bytes) return out.subarray(0, at);
      out.set(part, at);
      at += part.length;
    }
    if (rows.length < 16) return out.subarray(0, at);
    after = rows[rows.length - 1]!.key;
  }
}

export const dropChunks = (db: OpeningsSqlDatabase, r: VersionRef) => deleteMetaPrefix(db, chunkPrefix(r));

/**
 * Resolves versions one by one. `use` receives each verified entity, or null when
 * the server no longer has that version. Only one batch of content is in memory.
 */
export async function fetchVersions(
  ctx: ContentContext, refs: VersionRef[], use: (ref: VersionRef, entity: RemoteEntity | null) => Promise<void>,
  unsendable?: (ref: VersionRef, error: SyncTransportError) => void,
): Promise<void> {
  const { store } = ctx;
  const queue: Array<{ ref: VersionRef; offset: number }> = [];
  const later: VersionRef[] = [];
  const queued = new Set<string>();
  let reused = 0;
  let fetched = 0;
  const deliver = async (ref: VersionRef, payload: string) => {
    const entity = entityFrom(ref, payload);
    if (utf8Length(payload) !== ref.bytes) throw new InvalidSyncResponse('content_length');
    await checkEntity(entity);
    await use(ref, entity);
    if (await readSyncMeta(store.db, chunkKey(ref, 0)) !== null) await store.transaction((tx) => dropChunks(tx, ref));
  };
  const finish = async (ref: VersionRef) => {
    const bytes = await stored(store.db, ref);
    let payload: string;
    try {
      payload = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      await store.transaction((tx) => dropChunks(tx, ref));
      throw new InvalidSyncResponse('content_encoding');
    }
    try {
      await deliver(ref, payload);
    } catch (error) {
      if (error instanceof InvalidSyncResponse) await store.transaction((tx) => dropChunks(tx, ref));
      throw error;
    }
  };

  for (const ref of refs) {
    if (ref.deleted || ref.bytes === 0) { await deliver(ref, ''); continue; }
    const held = await heldContent(ctx, ref);
    if (held !== null) { reused += ref.bytes; await deliver(ref, held); continue; }
    if (queued.has(ref.digest)) { later.push(ref); continue; }
    const offset = (await stored(store.db, ref)).length;
    if (offset === ref.bytes) { await finish(ref); continue; }
    queued.add(ref.digest);
    queue.push({ ref, offset });
  }

  const { limits } = ctx;
  let sent!: { request: ContentRequest; size: number };
  while (queue.length) {
    let batch: typeof queue = [];
    let chunks: Awaited<ReturnType<typeof checkContent>>;
    try {
      chunks = await adaptiveRead(limits, ['content', 'contentItems', 'contentRequest', 'fragment'], async () => {
        const maxBytes = limits.get('content');
        const fragmentBytes = limits.get('fragment');
        const request: ContentRequest = { ...ctx.scope, items: [], maxBytes, ...(fragmentBytes < SYNC_LIMITS.payloadBytes ? { fragmentBytes } : {}) };
        let size = requestSize(request);
        const room = limits.get('contentRequest');
        batch = [];
        for (const entry of queue) {
          if (batch.length >= limits.get('contentItems')) break;
          const { ref, offset } = entry;
          const item: ContentItem = { entityKind: ref.entityKind, entityId: ref.entityId, revision: ref.revision, digest: ref.digest, offset };
          const bytes = utf8Length(JSON.stringify(item)) + 1;
          if (batch.length && size + bytes > room) break;
          request.items.push(item);
          batch.push(entry);
          size += bytes;
        }
        sent = { request, size: requestSize(request) };
        return checkContent(await ctx.transport.content(request), request.items, maxBytes, fragmentBytes);
      }, async (error) => {
        const { request, size } = sent;
        let reduced = false;
        if (!responseTooLarge(error) && request.items.length > 1) {
          reduced = (await limits.shrink('contentItems', request.items.length)) || reduced;
          reduced = (await limits.shrink('contentRequest', size)) || reduced;
        }
        if (await limits.shrink('content', request.maxBytes!)) reduced = true;
        else {
          const used = Math.min(limits.get('fragment'), contentCapacity(request.maxBytes! - SYNC_LIMITS.envelopeBytes - chunkWireBytes(request.items[0]!)));
          if (await limits.shrink('fragment', used)) reduced = true;
        }
        return reduced;
      });
    } catch (error) {
      if (!unsendable || !(error instanceof SyncTransportError) || error.code !== 'response_too_large' || batch.length !== 1) throw error;
      queue.splice(queue.indexOf(batch[0]!), 1);
      unsendable(batch[0]!.ref, error);
      continue;
    }
    for (const [i, chunk] of chunks.entries()) {
      const entry = batch[i]!;
      if ('missing' in chunk) {
        queue.splice(queue.indexOf(entry), 1);
        await store.transaction((tx) => dropChunks(tx, entry.ref));
        await use(entry.ref, null);
        continue;
      }
      if (chunk.total !== entry.ref.bytes) throw new InvalidSyncResponse('content_length');
      fetched += chunk.bytes.length;
      if (entry.offset === 0 && chunk.bytes.length === chunk.total) {
        queue.splice(queue.indexOf(entry), 1);
        let payload: string;
        try { payload = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(chunk.bytes); } catch { throw new InvalidSyncResponse('content_encoding'); }
        await deliver(entry.ref, payload);
        continue;
      }
      await store.transaction((tx) => writeSyncMeta(tx, chunkKey(entry.ref, entry.offset), encodeBase64(chunk.bytes)));
      entry.offset += chunk.bytes.length;
      if (entry.offset === chunk.total) {
        queue.splice(queue.indexOf(entry), 1);
        await finish(entry.ref);
      }
    }
  }
  if (reused || fetched) collect<SyncMeasure>(store.measure, () => ({ kind: 'content', reused, fetched }));
  if (later.length) await fetchVersions(ctx, later, use, unsendable);
}
