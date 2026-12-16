import { buildScoreAttachment } from '../../../personalBackup/scoreAttachment.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { control, recover } from '../recoveryBlobs.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import {
  applyCorpusKvWrite,
  loadRepertoireSnapshot,
} from '../../../openingsSqlite/openingsCorpus.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { sourceKey } from '../migrationSource.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  appendScoreEvent,
  snapshotScoreForBackup,
  stageScoreRestore,
  commitScoreRestore,
} from '../../../openingScore/store.ts';
import { buildOpeningLineIdentity } from '../../../openingStats/identity.ts';

type Lab = Awaited<ReturnType<typeof lab>>;
const prefs = StorageKeys.userPreferences.key;
async function seed(d: Lab, n: number) {
  const now = '2024-01-01T00:00:00.000Z';
  const folder = {
    id: 'f',
    name: 'Folder' + n,
    parentId: null,
    side: 'black',
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  const file = {
    id: 'p',
    folderId: 'f',
    filename: 'test.pgn',
    importedAt: now,
    pgnText: '1. e4 {note ' + n + '} c5 (1... e5) *',
    summary: {
      gameCount: 1,
      positionCount: 3,
      branchCount: 1,
      parseSucceeded: true,
      errors: [],
      warnings: [],
    },
    enabled: true,
  };
  await applyCorpusKvWrite(
    d.db,
    StorageKeys.repertoires.key,
    JSON.stringify({ version: 2, folders: [folder], files: [file] }),
  );
  await applyCorpusKvWrite(
    d.db,
    StorageKeys.openingLineMastery.key,
    JSON.stringify({
      version: 1,
      lines: { 'p:path': { recent: [], totalAttempts: n, totalSuccesses: 1, lastRevisionAt: now } },
    }),
  );
  await applyCorpusKvWrite(
    d.db,
    StorageKeys.openingStatsMeta.key,
    JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-01'],
      tombstones: [],
      updatedAt: now,
    }),
  );
  await applyCorpusKvWrite(
    d.db,
    'anychess.openingStats.batch.2024-01.v1',
    JSON.stringify({
      schemaVersion: 1,
      month: '2024-01',
      events: [{ id: 'ev' + n, type: 'attempt', at: now }],
      sessions: [{ id: 'session' + n }],
    }),
  );
  await d.kv.inject(prefs, JSON.stringify({ language: n === 1 ? 'fr' : 'en' }));
}
const open = (d: Lab) => GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
async function setup(n = 101) {
  const d = await lab(n);
  await d.run();
  await seed(d, 1);
  const target = await workspaceBackup(d);
  await seed(d, 2);
  await (await open(d)).renameGame('g0', 'recent');
  const safety = await workspaceBackup(d);
  return { d, target, safety };
}
test('actual corpus, KV quota and second score SQLite file: never signal partial success', async (t) => {
  const d = await lab(3, { owner: 'score04' });
  const scoreDb = NodeOpeningsSqlDatabase.open(d.path + '.score.db');
  t.mock.method(
    ExpoOpeningsSqlDatabase,
    'open',
    async () => scoreDb as unknown as ExpoOpeningsSqlDatabase,
  );
  const port = Object.assign(d, {
    score: {
      snapshot: snapshotScoreForBackup,
      stage: stageScoreRestore,
      commit: commitScoreRestore,
    },
  });
  try {
    await d.run();
    await seed(d, 1);
    const event = {
      episodeId: 'ep',
      attemptId: 'a',
      sequence: 0,
      rulesVersion: 1 as const,
      at: 1,
      mode: 'play' as const,
      kind: 'wrong' as const,
      line: buildOpeningLineIdentity({ fileId: 'p', pathId: 'path' }),
    };
    await appendScoreEvent(event, d.owner);
    const target = await workspaceBackup(port);
    await appendScoreEvent({ ...event, sequence: 1, at: 2 }, d.owner);
    await seed(d, 2);
    const safety = await workspaceBackup(port);
    await prepareWorkspaceRestore(port, target.fileText, safety);
    await assert.rejects(resumeWorkspaceRestore(port), /quota/);
    await assert.rejects(open(d), /restore_pending/);
    assert.equal((await loadRepertoireSnapshot(d.db)).folders[0].name, 'Folder2');
    d.kv.locked = false;
    await assert.rejects(
      resumeWorkspaceRestore({
        ...port,
        point: async (stage) => {
          if (stage === 'score') throw Error('stop');
        },
      }),
      /stop/,
    );
    await d.reopen();
    await resumeWorkspaceRestore(port);
    const final = await workspaceBackup(port);
    assert.deepEqual(final.envelope.docs, target.envelope.docs);
    assert.deepEqual(final.envelope.scoreJournal, target.envelope.scoreJournal);
    await stageScoreRestore(d.owner, 'race', []);
    await appendScoreEvent({ ...event, sequence: 2, at: 3 }, d.owner);
    await assert.rejects(
      commitScoreRestore(d.owner, 'race', undefined, {
        current: final.envelope.scoreJournal!.digest,
        staged: (await buildScoreAttachment(d.owner, [])).digest,
      }),
      /score_changed/,
    );
    assert.equal((await snapshotScoreForBackup(d.owner)).length, 2);
    assert.equal(
      (await loadRepertoireSnapshot(d.db)).files[0].pgnText,
      '1. e4 {note 1} c5 (1... e5) *',
    );
  } finally {
    await d.db.close();
    await scoreDb.close();
  }
});
test('kill without token after copy and after publication, resume using only durable files', async () => {
  const { d, target, safety } = await setup();
  try {
    const original = await d.kv.getItem(sourceKey);
    const id = await prepareWorkspaceRestore(d, target.fileText, safety);
    await d.db.close();
    const kvFile = d.path + '.synthetic.json';
    writeFileSync(
      kvFile,
      JSON.stringify(
        Object.fromEntries(
          await Promise.all(
            (await d.kv.getAllKeys()).map(async (key) => [key, await d.kv.getItem(key)]),
          ),
        ),
      ),
    );
    for (const stage of ['after_commit', 'published', 'kv_written', 'finalized']) {
      const worker = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--import',
          './scripts/register-tsx-loader.mjs',
          '--input-type=module',
          '-e',
          `
 import {lab} from './lib/gameLibrary/sqlite/__tests__/lab02c.ts';
 import {resumeWorkspaceRestore} from './lib/gameLibrary/sqlite/workspaceRecovery.ts';
 const d=await lab(0,{path:${JSON.stringify(d.path)},text:null});
 const {readFileSync,writeFileSync}=await import('node:fs');
 const path=${JSON.stringify(kvFile)};
 for(const [key,value] of Object.entries(JSON.parse(readFileSync(path,'utf8'))))await d.kv.inject(key,value);
 d.kv.unreadable=true;
 d.kv.locked=false;
 const update=d.kv.updateItem.bind(d.kv);
 d.kv.updateItem=async(key,fn)=>{
   await update(key,fn);
   const file=JSON.parse(readFileSync(path,'utf8'));
   file[key]=await d.kv.getItem(key);
   writeFileSync(path,JSON.stringify(file));
   if ('${stage}'==='kv_written') process.kill(process.pid,'SIGKILL');
 };
 await resumeWorkspaceRestore({...d,point:async s=>{if(s==='${stage}')process.kill(process.pid,'SIGKILL')}});
 `,
        ],
        { timeout: 20000 },
      );
      assert.equal(worker.signal, 'SIGKILL', String(worker.stderr));
      await d.reopen();
      const status = await workspaceRestoreStatus(d);
      if (stage === 'finalized') assert.deepEqual(status, { pending: false });
      else {
        assert.ok(status.pending);
        assert.equal(status.id, id);
        assert.equal(status.source, 1);
        assert.equal(status.target, 2);
        if (stage === 'after_commit') assert.equal(status.cursor, 100);
        else assert.equal(status.phase, 'documents_pending');
      }
      await d.db.close();
    }
    await d.reopen();
    await d.kv.inject(prefs, JSON.parse(readFileSync(kvFile, 'utf8'))[prefs]);
    assert.equal(await control(d.db, d.owner, 'restore_intent'), '');
    assert.deepEqual((await workspaceBackup(d)).envelope.docs, target.envelope.docs);
    assert.ok(await control(d.db, d.owner, 'completed.' + id));
    assert.equal(await d.kv.getItem(sourceKey), original);
  } finally {
    await d.db.close();
  }
});
test('refuse concurrent changes before staging or between documents; preserve late value', async () => {
  const { d, target, safety } = await setup(2);
  try {
    await d.kv.inject(prefs, '{}');
    await assert.rejects(prepareWorkspaceRestore(d, target.fileText, safety), /document_changed/);
    await d.kv.inject(prefs, safety.envelope.docs[prefs]!);
    await prepareWorkspaceRestore(d, target.fileText, safety);
    await assert.rejects(workspaceRestoreStatus({ ...d, owner: 'B' }), /owner_changed/);
    const status = await workspaceRestoreStatus(d);
    assert.ok(status.pending && status.phase === 'sealed' && status.cursor === 0);
    await d.kv.inject(prefs, '{}');
    await assert.rejects(resumeWorkspaceRestore(d), /document_changed/);
    assert.equal(await d.kv.getItem(prefs), '{}');
    await assert.rejects(open(d), /restore_pending/);
  } finally {
    await d.db.close();
  }
});
for (const field of ['safety', 'target'] as const)
  test('damaged private ' + field + ' or disk full suspends recovery', async () => {
    const { d, target, safety } = await setup(2);
    try {
      const id = await prepareWorkspaceRestore(d, target.fileText, safety);
      await assert.rejects(resumeWorkspaceRestore({ ...d, freeBytes: 0 }), /disk_full/);
      const plan = JSON.parse(await recover(d.db, d.owner, id));
      const key = 'recovery.' + plan[field];
      if (field === 'safety') {
        await d.db.run(
          "UPDATE game_library_meta SET key='disconnected' WHERE workspace_id=? AND generation=0 AND key=?",
          [d.owner, key],
        );
        await assert.rejects(resumeWorkspaceRestore(d), /archive_unavailable/);
      } else {
        await d.db.run(
          'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=?',
          ['bad', d.owner, key + '.0'],
        );
        await assert.rejects(resumeWorkspaceRestore(d), /digest_mismatch/);
      }
      assert.equal(await control(d.db, d.owner, 'active_generation'), '1');
      assert.equal(await control(d.db, d.owner, 'restore_intent'), id);
    } finally {
      await d.db.close();
    }
  });

test('CloudSyncEngine offline published paths, per-owner parked corpus, stale caches and rollback', async (t) => {
  const { CloudSyncEngine } = await import('../../../cloud/CloudSyncEngine.ts');
  const { MemoryCloudAuth } = await import('../../../cloud/MemoryCloud.ts');
  const { recordWorkspace, readControl } =
    await import('../../../openingsSqlite/workspaceControl.ts');
  const { CLOUD_SESSION_KEY } = await import('../../../cloud/syncableKeys.ts');
  const a = await lab(3, { owner: 'A' });
  await a.run();
  await a.db.close();
  const b = await lab(5, { owner: 'B', path: a.path });
  await recordWorkspace(b.db, await readControl(b.db), 'B', null);
  await b.run();
  await b.db.close();
  const guest = await lab(2, { owner: 'guest', path: a.path });
  await recordWorkspace(guest.db, await readControl(guest.db), 'guest', null);
  await guest.run();
  const auth = new MemoryCloudAuth();
  t.mock.method(auth, 'getUser', async () => {
    throw Error('offline');
  });
  for (const space of [a, b]) {
    const user = auth.seed(space.owner.toLowerCase() + '@example.invalid', 'sample', space.owner);
    await space.kv.inject(
      CLOUD_SESSION_KEY,
      JSON.stringify({ user, accessToken: 'expired', expiresAt: 1 }),
    );
  }
  const factory = () =>
    CloudSyncEngine.forPublishedRehearsal(async () => guest.db, [a, b, guest], auth);
  let engine = await factory();
  try {
    const prior = engine.publishedRehearsalStore();
    assert.equal((await prior.browse('child', null)).games.length, 2);
    for (const [email, count] of [
      ['a', 3],
      ['b', 5],
      ['a', 3],
    ] as const) {
      assert.equal((await engine.signIn(email + '@example.invalid', 'sample')).ok, true);
      assert.equal(
        (await engine.publishedRehearsalStore().browse('child', null)).games.length,
        count,
      );
      const live = engine.publishedRehearsalStore();
      const expected = JSON.parse((await (email === 'a' ? a : b).kv.getItem(sourceKey))!);
      // The portable archive is lossless. The reader has a typed projection.
      const backup = await workspaceBackup({ ...(email === 'a' ? a : b), db: guest.db });
      assert.deepEqual(JSON.parse(backup.envelope.docs[sourceKey]!), expected);
      for (const { extra, ...game } of expected.games) {
        assert.deepEqual(await live.getGame(game.id), {
          ...game,
          externalId: null,
          unknownFields: undefined,
          updatedAt: game.source.importedAt,
        });
      }
      assert.equal((await engine.sync()).syncAudit?.pushes, 0);
    }
    await seed({ ...a, db: guest.db }, 1);
    assert.equal((await engine.signOut()).ok, true);
    await assert.rejects(prior.getGame('g1'), /stale_library/);
    assert.equal((await loadRepertoireSnapshot(guest.db)).files.length, 0);
    await seed(guest, 2);
    assert.equal((await engine.signIn('a@example.invalid', 'sample')).ok, true);
    assert.equal((await loadRepertoireSnapshot(guest.db)).folders[0].name, 'Folder1');
    engine.dispose();
    await guest.reopen();
    engine = await factory();
    assert.equal(engine.getState().user?.id, 'A');
    assert.equal((await engine.signOut()).ok, true);
    assert.equal((await loadRepertoireSnapshot(guest.db)).folders[0].name, 'Folder2');
    assert.equal(engine.getState().verifiedGuest, true);
  } finally {
    engine.dispose();
    await guest.db.close();
  }
});

test('explicit store edits preserve extensions and tombstones with targeted mutations without legacy writes', async () => {
  const d = await lab(2);
  try {
    const source = await d.kv.getItem(sourceKey);
    await d.run();
    const store = await GameLibraryStore.forWorkspaceRehearsal(d);
    const folder = await store.createFolder('Parent');
    await store.renameFolder(folder.id, 'Edited');
    const child = await store.createFolder('Nested', folder.id);
    const original = await store.getGame('g0');
    assert.ok(original);
    await store.moveGame('g0', child.id);
    const unfiled = await store.getUnfiledFolderId();
    await store.addGames([{ ...original, id: 'fresh', folderId: unfiled }]);
    await store.deleteFolder(folder.id, { deleteContents: false });
    assert.equal((await store.getGame('g0'))?.folderId, unfiled);
    await store.deleteGame('fresh');
    await d.reopen();
    const after = JSON.parse((await workspaceBackup(d)).envelope.docs[sourceKey]!);
    assert.deepEqual(
      [...after.syncDeletedIds].sort(),
      ['old', 'removed', folder.id, child.id, 'fresh'].sort(),
    );
    assert.equal(after.games[0].source.rawPgn, original.source.rawPgn);
    assert.deepEqual(after.games[0].extra, { future: [1, 2] });
    assert.equal(after.games[0].annotations[0].payload.comment, 'é♞0');
    assert.equal(after.future, null);
    assert.equal(await d.kv.getItem(sourceKey), source);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});

test('killed during account transition: SQL epoch, owner and corpus remain together', async () => {
  const { readControl, recordWorkspace } =
    await import('../../../openingsSqlite/workspaceControl.ts');
  const a = await lab(1, { owner: 'A' });
  await a.run();
  await a.db.close();
  const g = await lab(3, { owner: 'guest', path: a.path });
  await recordWorkspace(g.db, await readControl(g.db), 'guest', null);
  await g.run();
  const before = await readControl(g.db);
  await g.db.close();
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
 import {CloudSyncEngine} from './lib/cloud/CloudSyncEngine.ts';
 import {MemoryCloudAuth} from './lib/cloud/MemoryCloud.ts';
 const path=${JSON.stringify(g.path)};
 const a=await lab(0,{path,owner:'A',text:null});
 await a.db.close();
 const g=await lab(0,{path,owner:'guest',text:null});
 const auth=new MemoryCloudAuth();
 auth.seed('fixture@example.invalid','sample','A');
 const engine=await CloudSyncEngine.forPublishedRehearsal(async()=>g.db,[g,a],auth);
 const read=a.kv.getItem.bind(a.kv);
 a.kv.getItem=async key=>{
   if(key==='anychess.cloud.activeUser.v1')process.kill(process.pid,'SIGKILL');
   return read(key);
 };
 await engine.signIn('fixture@example.invalid','sample');
 `,
    ],
    { timeout: 20000 },
  );
  assert.equal(child.signal, 'SIGKILL', String(child.stderr));
  await g.reopen();
  try {
    assert.deepEqual(await readControl(g.db), before);
    assert.equal((await (await open(g)).browse('child', null)).games.length, 3);
  } finally {
    await g.db.close();
  }
});
