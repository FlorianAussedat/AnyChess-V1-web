import { lab, library } from './lab02c.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sourceKey, inventory } from '../migrationSource.ts';
import { bindLibrary } from '../libraryAccess.ts';
import { libraryRoute, migrateSynthetic } from '../migrationCoordinator.ts';
import { SqliteGameLibraryRepository } from '../SqliteGameLibraryRepository.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { writeSnapshot } from '../../../storage/snapshotStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, cloudWorkspaceKey } from '../../../cloud/syncableKeys.ts';

type Lab = Awaited<ReturnType<typeof lab>>;
const physical = async (d: Lab) =>
  Promise.all((await d.kv.getAllKeys()).map(async (k) => [k, await d.kv.getItem(k)]));
async function preserved(d: Lab, before: unknown) {
  assert.equal(d.kv.writes, 0);
  assert.deepEqual(await physical(d), before);
}
const fail = async () => {
  throw Error('interrupted');
};
const route = (d: Lab) => libraryRoute(d.db, d.owner);
test('vc30 mixed compressed, parked roots, exact copies, routed reads, no fallback after edit', async () => {
  const d = await lab(103, { shared: true, owner: 'A' });
  const foreign = cloudWorkspaceKey('guest');
  await d.kv.inject(
    foreign,
    JSON.stringify({ ownerId: 'guest', origin: 'guest', docs: { [sourceKey]: 'private' } }),
  );
  await d.kv.inject('anychess.cloud.backup.sample.v1', 'backup');
  const before = await physical(d);
  assert.ok(before.some(([, v]) => v?.startsWith('@deflate/1:')));
  assert.equal((await inventory(d.kv)).parked.length, 1);
  const old = await bindLibrary(d.db, 'A');
  const legacy = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
  await d.run(async (stage) => {
    if (stage === 'after_commit') {
      assert.equal((await route(d)).backend, 'async_v1');
      await assert.rejects(legacy.setItem(sourceKey, 'stale'), /consumer_suspended/);
    }
  });
  await assert.rejects(
    old.present(() => assert.fail()),
    /expired|stale/,
  );
  await assert.rejects(legacy.getItem(sourceKey), /consumer_suspended/);
  const expected = library(103);
  const rows = await d.db.getAll<{ key: string; value: string }>(
    "SELECT key,value FROM game_library_meta WHERE generation=1 AND key LIKE 'archive.%' ORDER BY CAST(substr(key,9) AS INTEGER)",
  );
  assert.deepEqual(
    rows.slice(3, -2).map((r) => JSON.parse(r.value)),
    JSON.parse(JSON.stringify(expected.games)),
  );
  assert.deepEqual(
    rows.slice(-2).map((r) => JSON.parse(r.value)),
    expected.syncDeletedIds,
  );
  assert.deepEqual(JSON.parse(rows[0].value).order, ['child', 'root']);
  const access = await bindLibrary(d.db, 'A');
  for (const consumer of ['sync', 'restore', 'backup', 'imports', 'account'] as const)
    await assert.rejects(
      access.run(consumer, async () => assert.fail()),
      /consumer_suspended/,
    );
  assert.equal((await access.run('folders', (r) => r.getFolder('child')))?.parentId, 'root');
  assert.equal(
    (await access.run('reader', (r) => r.getGame('g0', { includePgn: true })))?.source.rawPgn,
    expected.games[0].source.rawPgn,
  );
  assert.equal((await access.run('library', (r) => r.count())).games, 103);
  assert.ok(
    (await access.run('search', (r) => r.search({ query: 'White' }, { limit: 4 }))).items.length,
  );
  await access.run('analyzer', (r) => r.updateGame('g0', { displayName: 'post publication' }));
  await d.db.close();
  d.kv.unreadable = true;
  await d.run();
  assert.equal(
    (await (await bindLibrary(d.db, 'A')).run('reader', (r) => r.getGame('g0')))?.displayName,
    'post publication',
  );
  d.kv.unreadable = false;
  await preserved(d, before);
  await d.db.close();
});
test('flat v1 chunks, huge annotated PGN, absent, explicit null, empty v2', async () => {
  const g = library(1).games[0];
  const { folderId, ...flat } = g;
  flat.source.rawPgn += ' {' + '♞'.repeat(180000) + '}';
  const text = JSON.stringify({ version: 1, games: [{ ...flat, displayName: null }] });
  const d = await lab(0, { text: null });
  d.kv.locked = false;
  await writeSnapshot(d.kv, sourceKey, text);
  d.kv.locked = true;
  const before = await physical(d);
  assert.ok(before.some(([k]) => k?.includes('.chunks.')));
  await d.run();
  const row = await d.db.getFirst("SELECT value FROM game_library_meta WHERE key='archive.1'");
  assert.deepEqual(JSON.parse(String(row?.value)), JSON.parse(text).games[0]);
  await preserved(d, before);
  await d.db.close();
  const empty = await lab(0, { text: '{"version":2,"folders":[],"games":[]}' });
  await empty.run();
  assert.equal((await route(empty)).backend, 'sqlite_v1');
  await empty.db.close();
});
test('absence, native limits, malformed payloads, restore and ownership fail closed', async () => {
  const doc = library(1);
  for (const text of [
    null,
    '{',
    '{"version":1,"games":[],"games":[]}',
    '{"version":1,"games":[],"unknown":9007199254740993}',
    '{"version":2,"games":[{"id":"bad"}],"folders":[]}',
    ...[
      { ...doc, folders: [] },
      { ...doc, folders: [{ ...doc.folders[0], parentId: 'child' }] },
      { ...doc, syncDeletedIds: ['g0'] },
      { ...doc, games: [...doc.games, ...doc.games] },
      { ...doc, games: [{ ...doc.games[0], moves: [{ ply: 1, san: 'e4', fenAfter: '?' }] }] },
    ].map((v) => JSON.stringify(v)),
  ]) {
    const d = await lab(0, { text });
    const before = await physical(d);
    await assert.rejects(d.run(), text === null ? /absent/ : /corrupt/);
    await preserved(d, before);
    await d.db.close();
  }
  for (const [key, reason] of [
    [CLOUD_ACTIVE_USER_KEY, /owner_changed/],
    [StorageKeys.schemaVersion.key, /storage_version/],
    ['anychess.personalBackup.restoreJournal.v1', /restore_pending/],
  ] as const) {
    const d = await lab(1);
    await d.kv.inject(key, '1');
    await assert.rejects(d.run(), reason);
    await d.db.close();
  }
  const d = await lab(1);
  d.kv.unreadable = true;
  await assert.rejects(d.run(), /native_limit/);
  assert.equal((await route(d)).backend, 'async_v1');
  await d.db.close();
});
test('generation, changed source, altered projection, false batch digest and disk full', async () => {
  for (const cause of ['generation', 'source', 'projection', 'batch', 'disk']) {
    const d = await lab(2);
    const before = await physical(d);
    await assert.rejects(
      d.run(async (stage) => {
        if (stage === 'before_commit' && cause === 'disk') throw Error('SQLITE_FULL secret');
        if (stage === 'validating') {
          if (cause === 'generation')
            await d.db.run(
              "INSERT INTO game_library_meta VALUES('guest',0,'active_generation','9')",
            );
          if (cause === 'projection')
            await d.db.run("UPDATE game_sources SET raw_pgn='substituted'");
          if (cause === 'batch')
            await d.db.run("UPDATE game_library_meta SET value='bad' WHERE key='batch.0'");
        }
        if (stage === 'before_publish' && cause === 'source')
          await d.kv.inject(sourceKey, JSON.stringify(library(3)));
      }),
      /generation_changed|modified_during_copy|projection_mismatch|batch_mismatch|disk_full/,
    );
    assert.equal((await route(d)).backend, 'async_v1');
    if (cause !== 'source') await preserved(d, before);
    else assert.equal(await d.kv.getItem(sourceKey), JSON.stringify(library(3)));
    await d.db.close();
  }
});
test('A B A without any intermediate read retires old repo, UI and journal', async () => {
  const d = await lab(2, { owner: 'A' });
  const repo = new SqliteGameLibraryRepository(d.db);
  await repo.ensureGeneration();
  const lease = await bindLibrary(d.db, 'A');
  await assert.rejects(
    d.run(async (stage) => {
      if (stage === 'prepared') {
        for (const owner of ['B', 'A'])
          await recordWorkspace(d.db, await readControl(d.db), owner, null);
      }
    }),
    /owner_changed/,
  );
  await assert.rejects(repo.count(), /owner_mismatch/);
  await assert.rejects(repo.createGame(library(1).games[0]), /retired/);
  await assert.rejects(
    lease.present(() => assert.fail()),
    /stale/,
  );
  await assert.rejects(d.run(), /journal_conflict/);
  assert.equal((await route(d)).backend, 'async_v1');
  await d.db.close();
});
test('two connections cannot reserve the same target for different revisions', async () => {
  const a = await lab(3),
    b = await lab(4, { path: a.path });
  await assert.rejects(
    a.run(async (s) => {
      if (s === 'prepared') await fail();
    }),
    /interrupted/,
  );
  await assert.rejects(b.run(), /modified_during_copy/);
  await a.run();
  assert.equal((await b.db.getFirst('SELECT COUNT(*) n FROM migration_operations'))?.n, 1);
  await a.db.close();
  await b.db.close();
});
for (const phase of [
  'before_prepare',
  'prepared',
  'inside_batch',
  'before_commit',
  'after_commit',
  'closed',
  'validating',
  'before_publish',
  'publishing',
  'published',
]) {
  test('SIGKILL and two cold resumes ' + phase, async () => {
    const d = await lab(202);
    const before = await physical(d);
    await d.db.close();
    const child = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        './scripts/register-tsx-loader.mjs',
        '--input-type=module',
        '-e',
        `
 import {lab} from './lib/gameLibrary/sqlite/__tests__/lab02c.ts';
 const device=await lab(202,{path:${JSON.stringify(d.path)}});
 await device.run(async(stage,cursor)=>{
 if(stage==='${phase}'&&(stage!=='before_commit'||cursor===200))process.kill(process.pid,'SIGKILL');
 });
 `,
      ],
      { timeout: 20000 },
    );
    assert.equal(child.signal, 'SIGKILL', String(child.stderr));
    const next = await lab(202, { path: d.path });
    assert.equal((await route(next)).backend, phase === 'published' ? 'sqlite_v1' : 'async_v1');
    if (['before_commit', 'after_commit'].includes(phase))
      assert.equal(
        (await next.db.getFirst('SELECT progress_cursor FROM migration_operations'))
          ?.progress_cursor,
        '100',
      );
    for (let i = 0; i < 2; i++) {
      await next.run();
      assert.equal((await next.db.getFirst('SELECT COUNT(*) n FROM games'))?.n, 202);
      assert.equal(
        (await next.db.getFirst('SELECT state FROM migration_operations'))?.state,
        'published',
      );
      await preserved(next, before);
      await next.db.close();
    }
  });
}

test('two simultaneous runners, one reservation and one visible generation', async () => {
  const a = await lab(104),
    b = await lab(104, { path: a.path });
  const outcomes = await Promise.allSettled([a.run(), b.run()]);
  assert.ok(outcomes.some((r) => r.status === 'fulfilled'));
  const fresh = await lab(104, { path: a.path });
  await fresh.run();
  assert.equal((await fresh.db.getFirst('SELECT COUNT(*) n FROM migration_operations'))?.n, 1);
  assert.equal((await fresh.db.getFirst('SELECT COUNT(*) n FROM games'))?.n, 104);
  for (const d of [a, b, fresh]) if (d.db.usable) await d.db.close();
});
test('pending identity survives a killed worker, old generation stays visible before publication', async () => {
  const d = await lab(2);
  const repo = new SqliteGameLibraryRepository(d.db);
  await repo.ensureGeneration();
  await d.db.close();
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--import',
      './scripts/register-tsx-loader.mjs',
      '--input-type=module',
      '-e',
      `
 import {lab} from './lib/gameLibrary/sqlite/__tests__/lab02c.ts';
 import {recordWorkspace,readControl} from './lib/openingsSqlite/workspaceControl.ts';
 const d=await lab(2,{path:${JSON.stringify(d.path)}});
 await d.run(async stage=>{
 if(stage==='after_commit'){
 await recordWorkspace(d.db,await readControl(d.db),'guest','B');
 process.kill(process.pid,'SIGKILL');
 }
 });
 `,
    ],
    { timeout: 20000 },
  );
  assert.equal(child.signal, 'SIGKILL');
  const fresh = await lab(2, { path: d.path });
  await assert.rejects(fresh.run(), /owner_changed/);
  assert.equal(
    (await fresh.db.getFirst("SELECT value FROM game_library_meta WHERE key='active_generation'"))
      ?.value,
    '1',
  );
  assert.equal(
    (await fresh.db.getFirst('SELECT state FROM migration_operations'))?.state,
    'validating',
  );
  await fresh.db.close();
});
test('disk estimate refuses a too-small freeBytes probe and keeps historical bytes', async () => {
  const d = await lab(20);
  const before = await physical(d);
  await assert.rejects(
    migrateSynthetic({
      owner: d.owner,
      kv: d.kv,
      db: d.db,
      reopen: async () => d.db,
      freeBytes: 64,
    }),
    /disk_full/,
  );
  assert.equal((await route(d)).backend, 'async_v1');
  await preserved(d, before);
  await d.run();
  const detail = await d.db.getFirst<{ detail_json: string }>(
    'SELECT detail_json FROM migration_operations',
  );
  const parsed = JSON.parse(String(detail?.detail_json));
  assert.ok(parsed.resources.recommendedFreeBytes > 0);
  assert.ok(parsed.resources.estimatedSqlGrowthBytes > 0);
  assert.equal(typeof parsed.decodeMemory?.heapDelta, 'number');
  await preserved(d, before);
  await d.db.close();
});

test('successive interruptions of one migration resume idempotently without duplicating rows', async () => {
  const d = await lab(250);
  const before = await physical(d);
  await assert.rejects(
    d.run(async (stage, cursor) => {
      if (stage === 'after_commit' && cursor === 100) throw Error('interrupted');
    }),
    /interrupted/,
  );
  await assert.rejects(
    d.run(async (stage, cursor) => {
      if (stage === 'after_commit' && cursor === 200) throw Error('interrupted');
    }),
    /interrupted/,
  );
  await d.run();
  assert.equal((await d.db.getFirst('SELECT COUNT(*) n FROM games'))?.n, 250);
  assert.equal(
    (await d.db.getFirst('SELECT COUNT(*) n FROM migration_operations'))?.n,
    1,
  );
  assert.equal((await route(d)).backend, 'sqlite_v1');
  await preserved(d, before);
  await d.db.close();
});

test('legacy library reads are suspended while the migration lock is held', async () => {
  const d = await lab(5);
  const legacy = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
  await assert.rejects(
    d.run(async (stage) => {
      if (stage === 'prepared') {
        await assert.rejects(legacy.getItem(sourceKey), /consumer_suspended/);
        await assert.rejects(legacy.setItem(sourceKey, 'x'), /consumer_suspended/);
        throw Error('interrupted');
      }
    }),
    /interrupted/,
  );
  assert.equal((await route(d)).backend, 'async_v1');
  await d.db.close();
});

test('no synthetic seal, future SQLite or broken publication cannot select a stale backend', async () => {
  for (const sql of [
    "UPDATE meta SET value='other' WHERE key='fixture.02c'",
    'PRAGMA user_version=8',
    "UPDATE meta SET value='2' WHERE key='library.schema'",
  ]) {
    const d = await lab(1);
    await d.db.exec(sql);
    await assert.rejects(d.run(), /synthetic_only|schema/);
    assert.equal((await d.db.getFirst('SELECT COUNT(*) n FROM migration_operations'))?.n, 0);
    await d.db.close();
  }
  const d = await lab(1);
  await d.run();
  d.kv.unreadable = true;
  await d.db.run("UPDATE game_library_meta SET value='async_v1' WHERE key='active_backend'");
  await assert.rejects(d.run(), /backend_invalid/);
  await d.db.close();
});
