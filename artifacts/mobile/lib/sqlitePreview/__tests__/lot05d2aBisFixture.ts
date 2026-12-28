/** Helpers for the 05D.2A bis reliability tests. */
import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { syncPayloadDigest } from '../sync/outbox.ts';
import { canonicalJson } from '../sync/payload.ts';
import { remoteOpFromOutbox } from '../sync/remote/adapter.ts';
import { SYNC_PROTOCOL_VERSION, SYNC_RPC, SyncTransportError, type RemoteOp, type SyncRequestScope, type SyncTransport } from '../sync/remote/contract.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import { USER_A, type Device, type World } from './lot05d1Fixture.ts';

export const code = (expected: string) => (error: unknown) => {
  assert.ok(error instanceof SyncTransportError, String(error));
  assert.equal(error.code, expected);
  return true;
};

export async function pair(w: World) {
  const a = await w.device();
  const b = await w.device();
  await a.sync();
  await b.sync();
  return { a, b };
}

export type Exchange = { method: keyof SyncTransport; request: any; response: any; up: number; down: number };

/** Records every exchange and lets a test refuse or alter requests. */
export function spy(base: SyncTransport, hook?: (method: keyof SyncTransport, request: any) => void | Promise<void>) {
  const log: Exchange[] = [];
  const transport = Object.fromEntries((Object.keys(SYNC_RPC) as Array<keyof SyncTransport>).map((method) => [method, async (request: any) => {
    await hook?.(method, request);
    const response = await (base[method] as (r: any) => Promise<any>)(request);
    log.push({ method, request, response, up: Buffer.byteLength(JSON.stringify(request)), down: Buffer.byteLength(JSON.stringify(response)) });
    return response;
  }])) as unknown as SyncTransport;
  return { transport, log, of: (m: keyof SyncTransport) => log.filter((e) => e.method === m) };
}

/** Hides remote changes from pull so that a conflict is discovered by push. */
export function blind(base: SyncTransport): SyncTransport {
  return { ...base, pull: async (q) => {
    const page = await base.pull({ ...q, limit: 1 });
    return { ...page, entities: [], cursor: q.cursor, hasMore: false, rangeCount: 0, pageHash: '000000000000' };
  } };
}

export async function raw(t: SyncTransport, installId = 'raw', user = USER_A) {
  const scope: SyncRequestScope = { protocol: SYNC_PROTOCOL_VERSION, expectedUserId: user, appId: 'preview', installId };
  const o = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const at = { ...scope, generation: o.generation };
  let page: string | null = null;
  let cursor = '';
  do {
    const s: Awaited<ReturnType<SyncTransport['snapshot']>> = await t.snapshot({ ...at, page, limit: 200 });
    cursor = s.resumeCursor;
    page = s.nextPage;
  } while (page);
  await t.completeReconcile({ ...at, cursor, settledSeq: 0 });
  let seq = 0;
  return {
    at, cursor, scope,
    async folder(id: string, name: string, baseRevision = 0): Promise<RemoteOp> {
      const payload = canonicalJson({ v: 2, id, name, parentId: null, systemKey: null, sortIndex: null, createdAt: 1, updatedAt: 1 });
      seq++;
      return { opId: `${installId}-${seq}`, seq, entityKind: 'folder', entityId: id, kind: 'upsert', baseRevision, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) };
    },
    async push(...ops: RemoteOp[]) { return (await t.push({ ...at, settledSeq: 0, ops })).results; },
  };
}

/** A remote version of each pending operation of `d` with a large name. */
export async function largeRivals(d: Device, fill: string) {
  const out: RemoteOp[] = [];
  for (const [i, row] of (await d.pending()).entries()) {
    const base = remoteOpFromOutbox(row, 2);
    const payload = canonicalJson({ ...JSON.parse(base.payload), name: fill });
    out.push({ ...base, opId: `rival-${i}`, seq: i + 1, payload, digest: await syncPayloadDigest(payload) });
  }
  return out;
}

export async function backupOf(d: Device, dir: string, name = 'backup.db') {
  const path = join(dir, name);
  await d.db.close();
  await copyFile(d.path, path);
  d.db = NodeOpeningsSqlDatabase.open(d.path);
  await d.restart();
  return path;
}

export async function restoreInto(d: Device, path: string) {
  const preserved = await captureSyncStateBeforeRestore(d.db);
  await d.db.close();
  await copyFile(path, d.path);
  d.db = NodeOpeningsSqlDatabase.open(d.path);
  await reconcileSyncStateAfterRestore(d.db, preserved);
  await d.restart();
}

export async function converged(a: Device, b: Device) {
  for (let i = 0; i < 2; i++) { await a.sync({}); await b.sync({}); }
  assert.deepEqual(await b.entities(), await a.entities());
  for (const d of [a, b]) {
    assert.deepEqual(await d.pending(), []);
    assert.deepEqual(await d.conflicts(), []);
  }
}
