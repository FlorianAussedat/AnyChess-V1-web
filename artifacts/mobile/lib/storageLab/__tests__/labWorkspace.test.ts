import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { createSqliteGameLibraryRepository } from '../../gameLibrary/sqlite/createSqliteGameLibrary.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import {
  createLabWorkspace,
  reopenLabWorkspace,
  switchLabWorkspace,
} from '../labWorkspace.ts';
import { STORAGE_LAB_FIXTURE_KEY, STORAGE_LAB_FIXTURE_VALUE } from '../constants.ts';

async function openNodeDb(path: string) {
  const h = new DatabaseSync(path);
  h.exec('PRAGMA journal_mode = WAL;');
  h.exec('PRAGMA foreign_keys = ON;');
  return ExpoOpeningsSqlDatabase.connect({
    async execAsync(q) {
      h.exec(q);
    },
    async getFirstAsync<T>(q: string, p = []) {
      return (h.prepare(q).get(...(p as never[])) ?? null) as T;
    },
    async getAllAsync<T>(q: string, p = []) {
      return h.prepare(q).all(...(p as never[])) as T[];
    },
    async runAsync(q, p = []) {
      h.prepare(q).run(...(p as never[]));
    },
    async closeAsync() {
      h.close();
    },
  });
}

describe('Storage Lab workspace create vs reopen', () => {
  let prevClient: string | undefined;
  let dir: string;

  before(() => {
    prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
    dir = mkdtempSync(join(tmpdir(), 'storagelab-ws-'));
  });

  after(() => {
    if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates once, reopens without bumping epoch, keeps owner and data', async () => {
    const path = join(dir, 'happy.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    const created = await createLabWorkspace(db, 'guest');
    assert.equal(created.created, true);
    assert.equal(created.owner, 'guest');
    assert.equal(created.epoch, 1);
    const seal = await db.getFirst<{ value: string }>(
      'SELECT value FROM meta WHERE key=?',
      [STORAGE_LAB_FIXTURE_KEY],
    );
    assert.equal(seal?.value, STORAGE_LAB_FIXTURE_VALUE);

    const marker = 'persist-me';
    await db.run('INSERT OR REPLACE INTO meta VALUES(?,?)', ['lab.marker', marker]);
    await db.close();

    const again = await openNodeDb(path);
    await createSqliteGameLibraryRepository(again);
    const reopened = await reopenLabWorkspace(again, 'guest');
    assert.equal(reopened.created, false);
    assert.equal(reopened.epoch, 1);
    assert.equal(reopened.owner, 'guest');
    assert.equal((await readControl(again))?.epoch, 1);
    assert.equal(
      (await again.getFirst<{ value: string }>("SELECT value FROM meta WHERE key='lab.marker'"))
        ?.value,
      marker,
    );
    assert.equal((await reopenLabWorkspace(again, 'guest')).epoch, 1);
    await again.close();
  });

  it('refuses create when control already exists (failed-reset leftover)', async () => {
    const path = join(dir, 'leftover.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    await createLabWorkspace(db, 'guest');
    await assert.rejects(() => createLabWorkspace(db, 'guest'), /workspace_changed/);
    await db.close();
  });

  it('refuses reopen with incompatible owner without mutating epoch', async () => {
    const path = join(dir, 'owner.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    await createLabWorkspace(db, 'guest');
    const before = await readControl(db);
    await assert.rejects(() => reopenLabWorkspace(db, 'user_B'), /workspace_changed/);
    assert.deepEqual(await readControl(db), before);
    await db.close();
  });

  it('refuses reopen when workspace is absent', async () => {
    const path = join(dir, 'absent.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    await assert.rejects(() => reopenLabWorkspace(db, 'guest'), /workspace_changed/);
    await db.close();
  });

  it('supports intentional A→B→A without masking workspace_changed', async () => {
    const path = join(dir, 'aba.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    const a = await createLabWorkspace(db, 'user_A');
    const b = await switchLabWorkspace(db, 'user_A', 'user_B');
    assert.equal(b.owner, 'user_B');
    assert.ok(b.epoch > a.epoch);
    await assert.rejects(
      () =>
        recordWorkspace(
          db,
          { version: 1, owner: 'user_A', pending: null, epoch: a.epoch },
          'user_A',
          null,
        ),
      /workspace_changed/,
    );
    const back = await switchLabWorkspace(db, 'user_B', 'user_A');
    assert.equal(back.owner, 'user_A');
    assert.ok(back.epoch > b.epoch);
    await db.close();
  });

  it('keeps product recordWorkspace(null) semantics intact', async () => {
    const path = join(dir, 'product.db');
    const db = await openNodeDb(path);
    await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'guest', null);
    await assert.rejects(() => recordWorkspace(db, null, 'guest', null), /workspace_changed/);
    await db.close();
  });
});
