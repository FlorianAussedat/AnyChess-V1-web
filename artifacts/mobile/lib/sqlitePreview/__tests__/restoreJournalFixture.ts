/** Libraries with engine-created conflicts for the reconciliation journal tests. */
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { blind, largeRivals, raw } from './lot05d2aBisFixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { paths } from './syncRestoreFixture.ts';

export function treeSize(path: string): number {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  return s.isDirectory() ? readdirSync(path).reduce((n, f) => n + treeSize(join(path, f)), 0) : s.size;
}

/** Creates `n` conflicts on folders whose rival names repeat a backslash. Leaves backup.db beside the library. */
export async function seedConflicts(dir: string, n: number, chars = 520_000) {
  const server = new MemorySyncServer();
  server.quotaBytes = Number.MAX_SAFE_INTEGER;
  const d = await new Device(paths(dir).activeDb, USER_A, 'space-a', server.transport(USER_A)).open();
  await d.sync();
  await d.store.createFolder('base');
  await d.sync({});
  await d.db.close();
  copyFileSync(d.path, join(dir, 'backup.db'));
  await d.open(false);
  const r = await raw(server.transport(USER_A));
  for (let i = 0; i < n; i++) await d.store.createFolder(`f${i}`);
  for (const op of n ? await largeRivals(d, '\\'.repeat(chars)) : []) assert.equal((await r.push(op))[0]!.outcome, 'applied');
  d.use(blind(d.transport));
  assert.equal((await d.sync({})).conflicts, n);
  await d.db.close();
  return server;
}
