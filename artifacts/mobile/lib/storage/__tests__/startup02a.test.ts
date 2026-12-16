import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { StorageKeys } from '../StorageKeys.ts';
import {
  runStorageMigrations,
  startLocalWorkspace,
  startupFailure,
  verifyDatabaseInventory,
} from '../runStorageMigrations.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../../cloud/syncableKeys.ts';
import {
  ensureOpeningsSchema,
  replaceRepertoireSnapshot,
  applyCorpusKvWrite,
} from '../../openingsSqlite/openingsCorpus.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import {
  getOpeningsSqliteDb,
  resetOpeningsSqliteSingletonForTests,
} from '../../openingsSqlite/openingsDbSingleton.ts';
import { SqliteRepertoireStorage } from '../../repertoire/storage/SqliteRepertoireStorage.ts';
import { PERSONAL_RESTORE_JOURNAL_KEY } from '../../personalBackup/restoreJournal.ts';

const marker = StorageKeys.schemaVersion.key;
const body = 'anychess.repertoire.body.file.v1';
const now = '2026-01-01';
const snapshot = {
  version: 2 as const,
  folders: [{ id: 'folder', name: 'Synthetic', parentId: null, createdAt: now, updatedAt: now }],
  files: [
    {
      id: 'file',
      filename: 'a.pgn',
      importedAt: now,
      folderId: 'folder',
      pgnText: '1.e4 {test} e5 *',
      summary: {
        gameCount: 1,
        positionCount: 2,
        branchCount: 1,
        parseSucceeded: true,
        errors: [],
        warnings: [],
      },
    },
  ],
  syncDeletedIds: ['historical'],
};
async function fixture(populated = true) {
  const sql = new DatabaseSync(':memory:');
  const db = await ExpoOpeningsSqlDatabase.connect({
    async execAsync(q) {
      sql.exec(q);
    },
    async runAsync(q, p = []) {
      return sql.prepare(q).run(...(p as []));
    },
    async getFirstAsync<T>(q: string, p = []) {
      return (sql.prepare(q).get(...p) ?? null) as T;
    },
    async getAllAsync<T>(q: string, p = []) {
      return sql.prepare(q).all(...p) as T[];
    },
    async closeAsync() {
      sql.close();
    },
  });
  await ensureOpeningsSchema(db);
  const kv = new MemoryKeyValueStorage();
  if (populated) {
    await replaceRepertoireSnapshot(db, snapshot);
    await applyCorpusKvWrite(
      db,
      StorageKeys.openingLineMastery.key,
      JSON.stringify({ version: 1, lines: { file: { totalAttempts: 73 } } }),
    );
    await kv.setItem(marker, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'A');
    await kv.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({ user: { id: 'A', email: 'a@example.invalid' }, accessToken: 'synthetic' }),
    );
    await kv.setItem(
      StorageKeys.gameLibrary.key,
      JSON.stringify({ version: 2, folders: [], games: [{ id: 'game' }] }),
    );
  }
  const inspect = () => runStorageMigrations(kv, async () => db);
  const contents = async () => ({
    kv: await Promise.all((await kv.getAllKeys()).map(async (k) => [k, await kv.getItem(k)])),
    sql: ['folders', 'files', 'sync_deleted', 'kv_docs'].map((table) =>
      sql.prepare('SELECT * FROM ' + table).all(),
    ),
  });
  return { db, kv, sql, inspect, contents };
}

test('fresh, offline, then current with saturated KV and no further writes', async () => {
  const { kv, db, inspect } = await fixture(false);
  assert.equal((await inspect()).from, null);
  assert.equal(await kv.getItem(marker), '2');
  kv.setItem = async () => {
    throw Error('quota');
  };
  assert.equal((await inspect()).stepsApplied, 0);
  assert.equal((await readControl(db))?.owner, 'guest');
  await db.close();
});

for (const [value, reason] of [
  [null, 'marker_missing'],
  ['0', 'version_0'],
  ['1', 'version_1'],
  ['3', 'future'],
  ['x', 'marker_invalid'],
  ['2x', 'marker_invalid'],
  ['', 'marker_invalid'],
  ['02', 'marker_invalid'],
  [' 2', 'marker_invalid'],
] as const) {
  test('preserve historical records for marker ' + JSON.stringify(value), async () => {
    const { kv, db, inspect, contents } = await fixture();
    if (value === null) await kv.removeItem(marker);
    else await kv.setItem(marker, value);
    const before = await contents();
    for (let i = 0; i < 2; i++) await assert.rejects(inspect(), { reason });
    assert.deepEqual(await contents(), before);
    await db.close();
  });
}

test('SQL alone without marker cannot be stamped', async () => {
  const { db, kv, inspect, contents } = await fixture(false);
  await replaceRepertoireSnapshot(db, snapshot);
  const before = await contents();
  await assert.rejects(inspect(), { reason: 'marker_missing' });
  assert.deepEqual(await contents(), before);
  assert.equal(await kv.getItem(marker), null);
  await db.close();
});

test('transient native marker exception never enters restore, stores or cloud', async () => {
  const { kv, db, inspect, contents } = await fixture();
  const before = await contents();
  const get = kv.getItem.bind(kv);
  let fail = true,
    enabled = 0;
  kv.getItem = async (k) => {
    if (k === marker && fail) throw Error('PRIVATE_PGN');
    return get(k);
  };
  const boot = () =>
    startLocalWorkspace({
      inspect,
      recover: async () => {
        enabled++;
        return { status: 'ready' };
      },
      load: async () => {
        enabled++;
      },
      enable: () => {
        enabled++;
      },
      cancelled: () => false,
    });
  await assert.rejects(boot(), { reason: 'marker_unreadable' });
  assert.equal(enabled, 0);
  fail = false;
  await boot();
  assert.equal(enabled, 3);
  assert.deepEqual(await contents(), before);
  await db.close();
});

test('two copies, quota, mismatched identity and corrupt journal are never replaced', async () => {
  for (const reason of ['legacy', 'owner', 'interrupted', 'quota', 'invalid']) {
    const { kv, db, inspect, contents } = await fixture();
    if (reason === 'legacy') await kv.setItem(body, '{"version":1,"pgnText":"1.d4 *"}');
    if (reason === 'owner') await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'B');
    if (reason === 'interrupted')
      await kv.setItem(PERSONAL_RESTORE_JOURNAL_KEY, '{"version":1,"phase":"unknown"}');
    if (reason === 'invalid') await kv.setItem(StorageKeys.gameLibrary.key, '{');
    const before = await contents();
    kv.setItem = async () => {
      throw Error('quota');
    };
    if (reason === 'quota') await inspect();
    else await assert.rejects(inspect(), { reason });
    assert.deepEqual(await contents(), before);
    await db.close();
  }
});

test('blocked first stamp can be retried after quota, no blind success', async () => {
  const { kv, db, inspect } = await fixture(false);
  const write = kv.setItem.bind(kv);
  kv.setItem = async () => {
    throw Error('quota');
  };
  await assert.rejects(inspect(), { reason: 'quota' });
  assert.equal(await kv.getItem(marker), null);
  kv.setItem = write;
  await inspect();
  await db.close();
});

test('owner change inside save rolls back SQL and pending switch stops boot', async () => {
  const { kv, db, inspect, sql } = await fixture();
  await inspect();
  const store = new SqliteRepertoireStorage(async () => db, kv);
  const data = await store.load();
  const get = kv.getItem.bind(kv);
  let reads = 0;
  kv.getItem = async (k) => (k === CLOUD_ACTIVE_USER_KEY && ++reads === 2 ? 'B' : get(k));
  await assert.rejects(store.save({ ...data, files: [] }), /owner_changed/);
  assert.equal(sql.prepare('SELECT id FROM files').get()?.id, 'file');
  await recordWorkspace(db, await readControl(db), 'A', 'B');
  await assert.rejects(inspect(), { reason: 'owner' });
  await db.close();
});

test('independent writer survives rollback, foreign keys and projection failures propagate', async () => {
  const { db, sql, contents } = await fixture();
  const before = await contents();
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = db.withTransaction(async (tx) => {
    await tx.run("UPDATE files SET filename = 'wrong'");
    started();
    await barrier;
    throw Error('stop');
  });
  await ready;
  const second = db.run("INSERT INTO meta VALUES ('writer','ok')");
  release();
  await assert.rejects(first, /stop/);
  await second;
  assert.equal(sql.prepare("SELECT value FROM meta WHERE key='writer'").get()?.value, 'ok');
  await assert.rejects(db.run("UPDATE files SET folder_id='orphan'"), /FOREIGN KEY/);
  await db.exec(
    "CREATE TRIGGER fail BEFORE UPDATE ON files BEGIN SELECT RAISE(ABORT,'projection'); END;",
  );
  await assert.rejects(
    applyCorpusKvWrite(db, body, '{"version":1,"pgnText":"1.d4 *"}'),
    /projection/,
  );
  assert.deepEqual(await contents(), before);
  await db.close();
});

test('future SQL versions rejected before DDL, singleton retries after open failure', async (t) => {
  const { db, contents } = await fixture();
  const before = await contents();
  await db.exec('PRAGMA user_version=50');
  await assert.rejects(ensureOpeningsSchema(db), /unknown_version/);
  await db.exec("PRAGMA user_version=0;UPDATE meta SET value='sqlite_v99' WHERE key='engine'");
  await assert.rejects(ensureOpeningsSchema(db), /unknown_engine/);
  assert.deepEqual(await contents(), before);
  await db.close();
  await resetOpeningsSqliteSingletonForTests();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { product: 'ReactNative' },
  });
  t.after(async () => {
    await resetOpeningsSqliteSingletonForTests();
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  let opens = 0;
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => {
    if (!opens++) throw Error('SQLITE_BUSY');
    return (await fixture(false)).db;
  });
  await assert.rejects(getOpeningsSqliteDb(), /BUSY/);
  assert.equal(await getOpeningsSqliteDb(), await getOpeningsSqliteDb());
  assert.equal(opens, 2);
});

test('termination around SQLite commit preserves one whole generation', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'synthetic-startup-')), 'fixture.db');
  const seed = new DatabaseSync(path);
  seed.exec(
    "CREATE TABLE history(id TEXT PRIMARY KEY,pgn TEXT,n INT);INSERT INTO history VALUES('a','1.e4 *',73)",
  );
  seed.close();
  for (const step of ['open', 'begin', 'write', 'commit']) {
    const child = spawnSync(process.execPath, [
      '-e',
      `
      const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
      function stop(at){if(at===process.argv[2])process.kill(process.pid,'SIGKILL')}
      stop('open');db.exec('BEGIN IMMEDIATE');stop('begin');
      db.exec("INSERT INTO history VALUES('b','1.d4 *',9)");stop('write');db.exec('COMMIT');stop('commit');
    `,
      path,
      step,
    ]);
    assert.equal(child.signal, 'SIGKILL');
    for (let i = 0; i < 2; i++) {
      const check = new DatabaseSync(path);
      const rows = check.prepare('SELECT * FROM history ORDER BY id').all();
      assert.equal(rows.length, step === 'commit' ? 2 : 1);
      assert.deepEqual({ ...rows[0] }, { id: 'a', pgn: '1.e4 *', n: 73 });
      check.close();
    }
  }
});

test('each interrupted startup boundary blocks enable and permits repeated checks', async () => {
  for (const cut of [1, 2, 3, 4, 5]) {
    const { db, inspect, contents } = await fixture();
    const before = await contents();
    let phase = 0,
      enabled = false;
    const checkpoint = () => {
      if (++phase === cut) throw Error('interrupted');
    };
    await assert.rejects(
      startLocalWorkspace({
        inspect: async () => {
          const result = await inspect();
          checkpoint();
          return {
            ...result,
            assertOwner: async () => {
              await result.assertOwner();
              checkpoint();
            },
          };
        },
        recover: async () => {
          checkpoint();
          return { status: 'ready' };
        },
        load: async () => checkpoint(),
        enable: () => {
          enabled = true;
        },
        cancelled: () => false,
      }),
      /interrupted/,
    );
    assert.equal(enabled, false);
    await inspect();
    await inspect();
    assert.deepEqual(await contents(), before);
    await db.close();
  }
});

test('technical diagnostics never echo private data', () => {
  for (const [msg, reason] of [
    ['SQLITE_BUSY', 'locked'],
    ['CursorWindow', 'large'],
    ['ENOSPC', 'full'],
    ['quota', 'quota'],
    ['SQLITE_FULL', 'capacity'],
    ['OutOfMemory', 'memory'],
    ['EACCES', 'unavailable'],
    ['unclassified', 'unknown'],
  ]) {
    const e = startupFailure(Error(msg + ' PRIVATE_TOKEN'));
    assert.equal(e.reason, reason);
    assert.doesNotMatch(e.message, /PRIVATE_TOKEN/);
  }
});

test('preferences remain readable without writing missing defaults or upgrading a document', async () => {
  const { PreferencesStore } = await import('../../preferences/PreferencesStore.ts');
  const kv = new MemoryKeyValueStorage();
  const preferences = new PreferencesStore(kv);
  const original = '{"language":"fr","unknown":"preserve"}';
  await kv.setItem(StorageKeys.userPreferences.key, original);
  let writes = 0;
  kv.setItem = async () => {
    writes++;
    throw Error('quota');
  };
  await preferences.loadForStartup();
  assert.equal(preferences.getPreferences().language, 'fr');
  assert.equal(writes, 0);
  assert.equal(await kv.getItem(StorageKeys.userPreferences.key), original);
  kv.getItem = async () => {
    throw Error('read failed');
  };
  await assert.rejects(preferences.loadForStartup(), /read failed/);
  assert.equal(writes, 0);
});

test('missing projection, invalid session and unreadable key enumeration block activation', async () => {
  for (const reason of ['invalid', 'owner', 'unavailable']) {
    const { db, kv, inspect, contents } = await fixture();
    if (reason === 'invalid')
      await db.run('UPDATE kv_docs SET value=? WHERE key=?', [
        '{"version":1,"pgnText":"divergent"}',
        body,
      ]);
    if (reason === 'owner') await kv.removeItem(CLOUD_SESSION_KEY);
    const before = await contents();
    const enumerate = kv.getAllKeys.bind(kv);
    if (reason === 'unavailable')
      kv.getAllKeys = async () => {
        throw Error('EACCES');
      };
    await assert.rejects(inspect(), { reason });
    kv.getAllKeys = enumerate;
    assert.deepEqual(await contents(), before);
    await db.close();
  }
});

test('enumeration failure cannot publish a partially empty workspace', async () => {
  const { readSyncableDocs } = await import('../../cloud/accountSpace.ts');
  const kv = new MemoryKeyValueStorage();
  kv.getAllKeys = async () => {
    throw Error('read failed');
  };
  await assert.rejects(readSyncableDocs(kv), /read failed/);
});

test('normal startup wiring has no reset step, and retry uses the same gate', async () => {
  const { readFileSync } = await import('node:fs');
  const layout = readFileSync(fileURLToPath(new URL('../../../app/_layout.tsx', import.meta.url).href), 'utf8');
  const migrations = readFileSync(fileURLToPath(new URL('../migrations.ts', import.meta.url).href), 'utf8');
  const runner = readFileSync(fileURLToPath(new URL('../runStorageMigrations.ts', import.meta.url).href), 'utf8');
  assert.doesNotMatch(
    migrations + runner,
    /wipeLegacy|clearOpeningsCorpus|\.removeItem\(|\.multiRemove\(/,
  );
  assert.match(layout, /startLocalWorkspace\(\{/);
  assert.match(layout, /setAttempt\(/);
  assert.doesNotMatch(layout, /retryPersonalBackupBootGate|runStorageMigrations\(\)\.catch/);
});

test('process death across real boot boundaries never discards the SQL corpus', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'synthetic-boot-')), 'corpus.db');
  // The KV fixture is rebuilt identically and refuses writes. SQLite persists across processes.
  const script = `
    import { DatabaseSync } from 'node:sqlite';
    import { ExpoOpeningsSqlDatabase } from './lib/openingsSqlite/ExpoOpeningsSqlDatabase.ts';
    import { ensureOpeningsSchema, replaceRepertoireSnapshot } from './lib/openingsSqlite/openingsCorpus.ts';
    import { runStorageMigrations, startLocalWorkspace } from './lib/storage/runStorageMigrations.ts';
    import { MemoryKeyValueStorage } from './lib/storage/KeyValueStorage.ts';
    const sqlite = new DatabaseSync(process.argv[1]);
    const stop = phase => { if(process.argv[2]===phase) process.kill(process.pid,'SIGKILL') };
    const db = await ExpoOpeningsSqlDatabase.connect({
      async execAsync(q){sqlite.exec(q)},
      async runAsync(q,p){sqlite.prepare(q).run(...p);if(p[0]==='workspace.control.v1')stop('binding')},
      async getFirstAsync(q,p=[]){return sqlite.prepare(q).get(...p)??null},
      async getAllAsync(q,p=[]){return sqlite.prepare(q).all(...p)},
      async closeAsync(){sqlite.close()}
    });
    await ensureOpeningsSchema(db);
    if(process.argv[2]==='seed')await replaceRepertoireSnapshot(db,${JSON.stringify(snapshot)});
    const kv = new MemoryKeyValueStorage();
    await kv.setItem('anychess.storage.schemaVersion','2');
    await kv.setItem('anychess.cloud.activeUser.v1','A');
    await kv.setItem('anychess.cloud.session.v1',JSON.stringify({user:{id:'A',email:'a@example.invalid'},accessToken:'fixture'}));
    kv.setItem=kv.removeItem=async()=>{throw Error('unexpected KV write')};
    stop('seed');
    await startLocalWorkspace({
      inspect:async()=>{const result=await runStorageMigrations(kv,async()=>db);stop('inspect');return result},
      recover:async()=>{stop('recover');return {status:'ready'}},
      load:async()=>stop('load'),enable:()=>stop('enable'),cancelled:()=>false
    });
    await db.close();
  `;
  for (const phase of [
    'seed',
    'binding',
    'inspect',
    'recover',
    'load',
    'enable',
    'reopen',
    'reopen',
  ]) {
    const child = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        './scripts/register-tsx-loader.mjs',
        '--input-type=module',
        '-e',
        script,
        path,
        phase,
      ],
      { encoding: 'utf8', timeout: 15000 },
    );
    if (phase === 'reopen') assert.equal(child.status, 0, child.stderr);
    else assert.equal(child.signal, 'SIGKILL', child.stderr);
    const check = new DatabaseSync(path);
    assert.deepEqual(
      { ...check.prepare('SELECT id,folder_id,pgn_text FROM files').get() },
      { id: 'file', folder_id: 'folder', pgn_text: snapshot.files[0].pgnText },
    );
    assert.equal(check.prepare('SELECT id FROM sync_deleted').get()?.id, 'historical');
    assert.equal(
      check.prepare("SELECT count(*) AS n FROM meta WHERE key='workspace.control.v1'").get()?.n,
      ['seed', 'binding'].includes(phase) ? 0 : 1,
    );
    assert.equal(check.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    check.close();
  }
});

test('native directory differentiates new install, orphaned score, sidecar and absent current database', () => {
  verifyDatabaseInventory([], true);
  verifyDatabaseInventory(['anychess_openings_v1.db', 'anychess-opening-score-41.db'], false);
  assert.throws(() => verifyDatabaseInventory(['anychess-opening-score-41.db'], true), {
    reason: 'marker_missing',
  });
  assert.throws(() => verifyDatabaseInventory(['anychess_openings_v1.db-wal'], true), {
    reason: 'sqlite',
  });
  assert.throws(() => verifyDatabaseInventory([], false), { reason: 'sqlite' });
});
