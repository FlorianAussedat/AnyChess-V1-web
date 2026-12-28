/** 05D.2A bis correction B10: block reconciliation journal and sliced reconciliation. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { publishGenerationBackup } from '../generationBackupProtocol.ts';
import { admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { restoreGuestGenerationBackup, setGuestBackupRebindForTests, setGuestBackupRuntimeForTests } from '../guestBackupSession.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { createSqliteCloudBackup, restoreSqliteCloudBackup, setSqliteCloudBackupContextForTests } from '../sqliteCloudBackupSession.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';
import { readSyncMeta, writeSyncMeta } from '../sync/migrate.ts';
import { syncPayloadDigest, type SyncOutboxRow } from '../sync/outbox.ts';
import { SyncTransportError } from '../sync/remote/contract.ts';
import {
  beginSyncReconcile, captureSyncStateBeforeRestore, readSyncReconcileJournal, reconcileSyncStateAfterRestore, resumeSyncReconcileJournal,
  setSyncReconcileFaultsForTests, SYNC_META_RESTORE_PROGRESS, syncReconcileJournalPath, syncReconcileObligationPath, type SyncReconcileJournal,
} from '../sync/restore.ts';
import { blocksDir, blocksRoot, compareKeys, JOURNAL_BLOCK_CHARS, scanTable } from '../sync/restoreJournal.ts';
import { ARCHIVED_PAYLOAD, META } from '../sync/technical.ts';
import { Device, replaceLine, USER_A, world } from './lot05d1Fixture.ts';
import { backupOf, blind, converged, largeRivals, pair, raw, spy } from './lot05d2aBisFixture.ts';
import { seedConflicts, treeSize } from './restoreJournalFixture.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { bindCloud, bindLocal, bootRecovery, OWNER, paths } from './syncRestoreFixture.ts';

const probe = fileURLToPath(new URL('./restoreJournalCrash.probe.ts', import.meta.url));
const loader = fileURLToPath(new URL('../../../scripts/register-tsx-loader.mjs', import.meta.url));
const dirs: string[] = [];
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

afterEach(async () => {
  setSyncReconcileFaultsForTests(null);
  setSqliteCloudBackupContextForTests(null);
  setGuestBackupRuntimeForTests(null);
  setGuestBackupRebindForTests(null);
  setGuestDatabaseOpenerForTests(null);
  admitGuestAccessForTests(null);
  await closeGuestDatabaseForTests();
  while (dirs.length) await removeSqlitePreviewTempRoot(dirs.pop()!);
});

async function library(n = 6, chars = 200_000) {
  const dir = await mkdtemp(join(tmpdir(), 'b10-'));
  dirs.push(dir);
  await seedConflicts(dir, n, chars);
  return { dir, ...paths(dir), backup: join(dir, 'backup.db') };
}

async function use<T>(path: string, work: (db: NodeOpeningsSqlDatabase) => Promise<T>): Promise<T> {
  const db = NodeOpeningsSqlDatabase.open(path);
  try { return await work(db); } finally { await db.close(); }
}

function child(dir: string, stage: string, heap?: number) {
  const r = spawnSync(process.execPath, ['--no-warnings', ...(heap ? [`--max-old-space-size=${heap}`] : []), '--experimental-strip-types', '--import', loader, probe, dir, stage], { encoding: 'utf8', timeout: 120_000 });
  return { status: r.status, outcome: /outcome:(\w+)/.exec(r.stdout)?.[1], stderr: r.stderr };
}

const begin = (l: { root: string; activeDb: string; backup: string }, runtime = createNodeGenerationBackupRuntime()) =>
  beginSyncReconcile(runtime, { root: l.root, activeDb: l.activeDb, owner: OWNER, kind: 'local', targetSha256: sha(l.backup) });
const resume = (l: { root: string; activeDb: string }, runtime = createNodeGenerationBackupRuntime()) => resumeSyncReconcileJournal(runtime, l.root, l.activeDb, OWNER);

async function state(path: string) {
  return use(path, async (db) => ({
    ops: (await db.getAll<SyncOutboxRow>('SELECT op_id, seq, status, digest, ack_proof, last_error, attempt_count FROM sync_outbox ORDER BY seq')).map((r) => ({ ...r })),
    conflicts: (await db.getAll<{ version_id: string; digest: string }>('SELECT version_id, digest FROM sync_conflicts ORDER BY version_id')).map((r) => ({ ...r })),
    entities: (await db.getAll('SELECT entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, revision_counter FROM sync_entity_state ORDER BY entity_kind, entity_id')).map((r) => ({ ...r })),
    tombstones: (await db.getAll('SELECT * FROM sync_tombstones ORDER BY entity_kind, entity_id')).map((r) => ({ ...r })),
    epoch: await readSyncMeta(db, 'restore_epoch'),
    next: await readSyncMeta(db, 'next_seq'),
    install: await readSyncMeta(db, 'install_id'),
  }));
}

function assertClean(l: { root: string; activeDb: string }) {
  assert.equal(existsSync(syncReconcileJournalPath(l.root)), false);
  assert.equal(existsSync(syncReconcileObligationPath(l.activeDb)), false);
  assert.equal(existsSync(blocksRoot(l.root)), false);
}

/** Writes a journal in the historical monolithic format. */
async function legacyJournal(l: { root: string; activeDb: string; backup: string }, id = 'legacy01') {
  const runtime = createNodeGenerationBackupRuntime();
  const { preserved, fingerprint } = await use(l.activeDb, async (db) => {
    const preserved = await captureSyncStateBeforeRestore(db);
    const fingerprint = await syncPayloadDigest(JSON.stringify([await sqliteCloudLogicalDigest(db), await readSyncMeta(db, 'restore_reconciled'), preserved]));
    return { preserved, fingerprint };
  });
  const record = { version: 1, id, kind: 'local', activeDb: l.activeDb, owner: OWNER, hadActive: true, sourceFingerprint: fingerprint, sourceSha256: 'other', targetSha256: sha(l.backup), at: Date.now() };
  const seal = async (v: object) => { const body = JSON.stringify(v); return `${await syncPayloadDigest(body)}\n${body}`; };
  await runtime.fs.mkdir(l.root);
  writeFileSync(syncReconcileJournalPath(l.root), await seal({ ...record, preserved }));
  writeFileSync(syncReconcileObligationPath(l.activeDb), await seal(record));
  return preserved;
}

/** Restores through the block journal on a Device. */
async function journalRestore(d: Device, backup: string, root: string) {
  await d.db.close();
  const runtime = createNodeGenerationBackupRuntime();
  await beginSyncReconcile(runtime, { root, activeDb: d.path, owner: d.owner, kind: 'local', targetSha256: sha(backup) });
  copyFileSync(backup, d.path);
  assert.equal(await resumeSyncReconcileJournal(runtime, root, d.path, d.owner), 'reconciled');
  d.db = NodeOpeningsSqlDatabase.open(d.path);
  await d.restart();
}

describe('B10 block reconciliation journal', () => {
  it('orders keys like SQLite', async () => {
    const db = NodeOpeningsSqlDatabase.open();
    const keys = ['a', 'B', 'é', '\ue000', '😀', '\uffff', 'ab', '', 'z😀'];
    await db.exec('CREATE TABLE k (v TEXT)');
    for (const k of keys) await db.run('INSERT INTO k VALUES (?)', [k]);
    assert.deepEqual((await db.getAll<{ v: string }>('SELECT v FROM k ORDER BY v')).map((r) => r.v), [...keys].sort(compareKeys));
    await db.close();
  });

  it('reads mixed small and large rows in bounded pages', async () => {
    const db = NodeOpeningsSqlDatabase.open();
    await db.exec('CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT)');
    for (let i = 0; i < 40; i++) await db.run('INSERT INTO sync_meta VALUES (?, ?)', [String(i).padStart(3, '0'), i % 4 === 3 ? 'x'.repeat(600_000) : 's']);
    const all = db.getAll.bind(db);
    let largest = 0;
    db.getAll = (async (q: string, p?: any) => {
      const rows = await all(q, p);
      largest = Math.max(largest, rows.reduce((n: number, r: any) => n + (typeof r.value === 'string' ? r.value.length : 0), 0));
      return rows;
    }) as typeof db.getAll;
    let n = 0;
    for await (const _ of scanTable(db, 'sync_meta', ['key'])) n++;
    assert.equal(n, 40);
    assert.ok(largest <= JOURNAL_BLOCK_CHARS, String(largest));
    await db.close();
  });

  it('stores payloads without nested escaping and matches the in-memory reconciliation', async () => {
    const l = await library();
    const preserved = await use(l.activeDb, captureSyncStateBeforeRestore);
    const reference = join(l.dir, 'reference.db');
    copyFileSync(l.backup, reference);
    await use(reference, (db) => reconcileSyncStateAfterRestore(db, preserved));
    const journal = await begin(l);
    assert.equal(journal.version, 2);
    assert.ok(treeSize(syncReconcileJournalPath(l.root)) < 8192);
    assert.ok(journal.index.conflicts.blocks > 1);
    assert.ok(treeSize(blocksRoot(l.root)) < JSON.stringify(preserved).length * 0.7);
    copyFileSync(l.backup, l.activeDb);
    assert.equal(await resume(l), 'reconciled');
    assert.deepEqual(await state(l.activeDb), await state(reference));
    assert.equal(await use(l.activeDb, (db) => readSyncMeta(db, SYNC_META_RESTORE_PROGRESS)), null);
    assertClean(l);
  });

  it('commits progress with each slice and resumes after an interruption', async () => {
    const l = await library(8);
    const before = await state(l.activeDb);
    await begin(l);
    copyFileSync(l.backup, l.activeDb);
    const phases: string[] = [];
    setSyncReconcileFaultsForTests({ afterSlice: (p) => { phases.push(p); if (phases.length === 2) throw new Error('cut'); } });
    await assert.rejects(resume(l), /cut/);
    setSyncReconcileFaultsForTests(null);
    const saved = JSON.parse((await use(l.activeDb, (db) => readSyncMeta(db, SYNC_META_RESTORE_PROGRESS)))!);
    assert.equal(saved.phase, phases[1]);
    assert.ok(existsSync(syncReconcileObligationPath(l.activeDb)));
    assert.equal(await resume(l), 'reconciled');
    const after = await state(l.activeDb);
    assert.equal(after.epoch, String(Number(before.epoch) + 1));
    for (const c of before.conflicts) assert.ok(after.conflicts.some((x) => x.version_id === c.version_id));
    assertClean(l);
  });

  it('recognises an unswapped database from its file digest', async () => {
    const l = await library(2);
    await begin(l);
    const runtime = createNodeGenerationBackupRuntime();
    const open = runtime.openDatabase!;
    let scanned = 0;
    runtime.openDatabase = async (p) => {
      const db = await open(p);
      const all = db.getAll.bind(db);
      db.getAll = (async (q: string, a?: any) => { if (/sync_conflicts|sync_outbox/.test(q)) scanned++; return all(q, a); }) as typeof db.getAll;
      return db;
    };
    const read = runtime.fs.readText;
    runtime.fs.readText = async (p) => { assert.ok(!p.endsWith('.blk')); return read(p); };
    assert.equal(await resume(l, runtime), 'discarded');
    assert.equal(scanned, 0);
    assertClean(l);
  });

  it('falls back to the streaming fingerprint when the bytes changed', async () => {
    const l = await library(2);
    await begin(l);
    await use(l.activeDb, (db) => db.exec('VACUUM'));
    assert.equal(await resume(l), 'discarded');
    assertClean(l);
  });

  const stages: Array<[string, 'discarded' | 'reconciled' | 'idle']> = [
    ['during-capture', 'idle'], ['before-publication', 'idle'], ['after-manifest', 'discarded'], ['before-swap', 'discarded'],
    ['after-swap', 'reconciled'], ['during-reconcile', 'reconciled'], ['after-slice', 'reconciled'],
    ['after-reconcile', 'reconciled'], ['before-marker-removal', 'reconciled'], ['after-finalization', 'idle'],
  ];
  for (const [stage, expected] of stages) {
    it(`recovers from a process death ${stage}`, async () => {
      const l = await library(6);
      const before = await state(l.activeDb);
      const crashed = child(l.dir, stage);
      assert.equal(crashed.status, 77, crashed.stderr);
      const first = child(l.dir, 'resume');
      assert.equal(first.outcome, expected, first.stderr);
      const once = await state(l.activeDb);
      assert.equal(child(l.dir, 'resume').outcome, 'idle');
      assert.deepEqual(await state(l.activeDb), once);
      assertClean(l);
      if (expected === 'reconciled' || stage === 'after-finalization') {
        assert.equal(once.epoch, String(Number(before.epoch) + 1));
        for (const c of before.conflicts) assert.ok(once.conflicts.some((x) => x.version_id === c.version_id));
        assert.equal(new Set(once.ops.map((o) => o.op_id)).size, once.ops.length);
      } else assert.deepEqual(once, before);
    });
  }

  it('keeps the original when the disk fills during capture', async () => {
    const l = await library(4);
    const before = sha(l.activeDb);
    const runtime = createNodeGenerationBackupRuntime();
    const write = runtime.fs.writeExclusive;
    let n = 0;
    runtime.fs.writeExclusive = async (p, d) => { if (p.endsWith('.blk') && ++n === 2) throw new Error('ENOSPC: no space left on device'); await write(p, d); };
    await assert.rejects(begin(l, runtime), /sqlitepreview_storage_full/);
    assert.equal(sha(l.activeDb), before);
    assertClean(l);
  });

  for (const damage of ['missing', 'truncated', 'inconsistent', 'swapped', 'index'] as const) {
    it(`refuses a ${damage} block without touching the database`, async () => {
      const l = await library(4);
      const j = await begin(l);
      copyFileSync(l.backup, l.activeDb);
      const dir = blocksDir(l.root, j.id);
      const block = join(dir, 'conflicts-0.blk');
      const original = readFileSync(block, 'utf8');
      const index = join(dir, 'conflicts-index-0.json');
      const savedIndex = readFileSync(index, 'utf8');
      if (damage === 'missing') rmSync(block);
      if (damage === 'truncated') writeFileSync(block, original.slice(0, -10));
      if (damage === 'inconsistent') writeFileSync(block, original.slice(0, -1) + (original.endsWith('x') ? 'y' : 'x'));
      if (damage === 'swapped') copyFileSync(join(dir, 'conflicts-1.blk'), block);
      if (damage === 'index') writeFileSync(index, '[]');
      const before = sha(l.activeDb);
      for (let i = 0; i < 2; i++) await assert.rejects(resume(l), /block_(missing|corrupt)/);
      assert.equal(sha(l.activeDb), before);
      assert.ok(existsSync(syncReconcileObligationPath(l.activeDb)));
      writeFileSync(block, original);
      writeFileSync(index, savedIndex);
      assert.equal(await resume(l), 'reconciled');
      assertClean(l);
    });
  }

  it('refuses an incomplete manifest', async () => {
    const l = await library(1);
    const j = await begin(l);
    copyFileSync(l.backup, l.activeDb);
    const path = syncReconcileJournalPath(l.root);
    const saved = readFileSync(path, 'utf8');
    for (const broken of [{ ...j, index: { ...j.index, conflicts: undefined } }, { ...j, index: { ...j.index, conflicts: { ...j.index.conflicts, pages: [] } } }, { ...j, state: undefined }]) {
      const body = JSON.stringify(broken);
      writeFileSync(path, `${await syncPayloadDigest(body)}\n${body}`);
      await assert.rejects(resume(l), /journal_unreadable/);
    }
    writeFileSync(path, saved.slice(0, saved.length / 2));
    await assert.rejects(resume(l), /journal_unreadable/);
    writeFileSync(path, saved);
    assert.equal(await resume(l), 'reconciled');
  });

  it('recovers a historical monolithic journal, even when its migration is interrupted', async () => {
    const l = await library(6);
    const preserved = await legacyJournal(l);
    const reference = join(l.dir, 'reference.db');
    copyFileSync(l.backup, reference);
    await use(reference, (db) => reconcileSyncStateAfterRestore(db, preserved));
    copyFileSync(l.backup, l.activeDb);
    const crashed = child(l.dir, 'during-migration');
    assert.equal(crashed.status, 77, crashed.stderr);
    assert.equal((await readSyncReconcileJournal(createNodeGenerationBackupRuntime(), l.root))!.version, 1);
    setSyncReconcileFaultsForTests({ afterSlice: () => { throw new Error('cut'); } });
    await assert.rejects(resume(l), /cut/);
    setSyncReconcileFaultsForTests(null);
    const migrated = (await readSyncReconcileJournal(createNodeGenerationBackupRuntime(), l.root)) as SyncReconcileJournal;
    assert.deepEqual([migrated.version, migrated.id, migrated.fingerprint], [2, 'legacy01', 1]);
    assert.equal(child(l.dir, 'resume').outcome, 'reconciled');
    assert.equal(child(l.dir, 'resume').outcome, 'idle');
    assert.deepEqual(await state(l.activeDb), await state(reference));
    assertClean(l);
  });

  it('discards a historical journal whose source survived', async () => {
    const l = await library(2);
    await legacyJournal(l);
    assert.equal(await resume(l), 'discarded');
    assertClean(l);
  });

  for (const kind of ['local', 'cloud'] as const) {
    it(`runs successive ${kind} restores with conflicts already in the backup`, async () => {
      const l = await library(3, 50_000);
      const runtime = createNodeGenerationBackupRuntime();
      let id: string;
      if (kind === 'local') id = (await publishGenerationBackup(runtime, { root: l.root, sourceDb: l.activeDb, spaceId: 'space-a', generation: '1', owner: OWNER, id: 'gen-1' })).id;
      else { bindCloud(l.dir, runtime, 'space-a'); id = (await createSqliteCloudBackup()).meta.id; }
      const before = await state(l.activeDb);
      for (let round = 1; round <= 2; round++) {
        if (kind === 'local') { bindLocal(l.dir, runtime, OWNER, 'space-a'); await restoreGuestGenerationBackup(id); await closeGuestDatabaseForTests(); }
        else await restoreSqliteCloudBackup(id);
        const after = await state(l.activeDb);
        assert.equal(after.epoch, String(Number(before.epoch) + round));
        assert.equal(after.install, before.install);
        for (const c of before.conflicts) assert.ok(after.conflicts.some((x) => x.version_id === c.version_id));
        assert.equal(await bootRecovery(l.dir, OWNER, 'space-a'), 'idle');
        assertClean(l);
      }
    });
  }

  it('keeps compacted acknowledgements and the installation of the restoring device', async () => world(async (w) => {
    const { a, b } = await pair(w);
    for (let i = 0; i < 5; i++) await a.store.createFolder(`f${i}`);
    await converged(a, b);
    const backup = await backupOf(b, w.dir);
    await use(backup, (db) => writeSyncMeta(db, 'install_id', 'install-other'));
    const install = await readSyncMeta(b.db, 'install_id');
    const acks = (await b.ops()).filter((o) => o.status === 'acked');
    await b.store.createFolder('mine');
    await b.sync({});
    const mine = (await b.ops()).find((o) => o.payload === ARCHIVED_PAYLOAD)!;
    assert.ok(mine);
    await journalRestore(b, backup, join(w.dir, 'root'));
    assert.equal(await readSyncMeta(b.db, 'install_id'), install);
    const kept = (await b.ops()).find((o) => o.op_id === mine.op_id)!;
    assert.deepEqual([kept.status, kept.ack_proof, kept.payload], ['acked', mine.ack_proof, ARCHIVED_PAYLOAD]);
    assert.equal(acks.length, 0);
    const s = spy(b.transport);
    b.use(s.transport);
    await b.sync({});
    assert.equal(s.of('push').length, 0);
    assert.equal((await b.store.listFolders()).filter((f) => f.name === 'mine').length, 1);
  }));

  it('keeps an unresolved conflict descriptor and rebuilds waiting dependencies', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const { id } = await a.import('1. d4 d5 2. c4 {old} *');
    await converged(a, b);
    const backup = await backupOf(b, w.dir);
    await replaceLine(a, id, '1. d4 Nf6 2. Nc3 {new} *');
    const baseA = a.transport;
    let pushes = 0;
    a.use(spy(baseA, (m) => { if (m === 'push' && ++pushes === 2) throw new SyncTransportError('unavailable'); }).transport);
    await assert.rejects(a.sync({}));
    assert.equal((await b.sync({})).status!.state, 'dependencies');
    await b.store.createFolder('x');
    const r = await raw(w.server.transport(USER_A));
    const [rival] = await largeRivals(b, 'rival');
    await r.push(rival!);
    const base = b.transport;
    b.use(blind(spy(base, (m) => { if (m === 'content') throw new SyncTransportError('unavailable'); }).transport));
    await assert.rejects(b.sync({}));
    await journalRestore(b, backup, join(w.dir, 'root'));
    assert.ok(await b.db.getFirst(`SELECT 1 AS n FROM sync_meta WHERE key LIKE '${META.pendingConflict}%'`));
    b.use(base);
    await b.sync({});
    assert.ok((await b.conflicts()).some((c) => c.payload === rival!.payload));
    assert.equal((await b.client.dependencies()).length, 1);
  }));

  it('reconciles many small operations across index pages', async () => {
    const l = await library(0);
    await use(l.activeDb, async (db) => {
      await db.exec(`WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 3100)
        INSERT INTO sync_outbox (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision, digest, payload, status, created_at, updated_at, attempt_count, ack_proof, origin_install_id)
        SELECT 'bulk-' || i, '${OWNER}', 'preview', i, 'folder', 'e' || i, 'create', 1, 0, 'd' || i, '${ARCHIVED_PAYLOAD}', 'acked', 1, 1, 1, 'ack:bulk-' || i || ':d' || i, 'i' FROM n`);
    });
    const j = await begin(l);
    assert.ok(j.index.acked.blocks > 1 && j.index.ids.blocks > 1);
    copyFileSync(l.backup, l.activeDb);
    assert.equal(await resume(l), 'reconciled');
    const after = await state(l.activeDb);
    assert.equal(after.ops.filter((o) => String(o.op_id).startsWith('bulk-')).length, 3001);
    assert.ok(Number(after.next) > 3100);
    assert.deepEqual(readdirSync(l.root).filter((f) => f.startsWith('sync-reconcile')), []);
  });
});
