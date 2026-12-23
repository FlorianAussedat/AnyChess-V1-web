import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SessionAuthority } from '../sessionAuthority.ts';
import {
  catalogState,
  publishGenerationBackup,
  resumeInterruptedPublication,
  restoreGenerationToActive,
  restoreGenerationToQuarantine,
} from '../generationBackup.ts';
import { openSessionCatalog, readSessionCatalog, writeSessionCatalog } from '../sessionCatalog.ts';

const artifact = (id: string) => ({
  artifactId: id,
  channel: 'saf',
  bytes: 12,
  sha256: createHash('sha256').update(id).digest('hex'),
});

async function guestDb(spaceId: string) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-c2-'));
  const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const deps = {
    fs: createNodeSqlitePreviewFs(join(root, 'markers')),
    databasePresence: async () => {
      try {
        await stat(dbPath);
        return 'present' as const;
      } catch {
        return 'absent' as const;
      }
    },
    openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
    createSpaceId: () => spaceId,
  };
  assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
  const db = NodeOpeningsSqlDatabase.open(dbPath);
  await writeSyntheticGuestBusiness(db, spaceId);
  await db.close();
  return { root, dbPath };
}

describe('SQLite preview C2 and backup counterexamples', () => {
  it('refuses a second handoff while the first lease is still held', async () => {
    const authority = new SessionAuthority();
    const base = { installationId: 'install', launchId: 'launch-1', generation: '1' };
    await authority.open({ ...base, owner: 'A', spaceId: 'space-a' });
    const first = await authority.issueTicket(artifact('one'));
    const second = await authority.issueTicket(artifact('two'));
    await authority.beginHandoff(first.id);
    await assert.rejects(() => authority.beginHandoff(second.id), /sqlitepreview_handoff_busy/);
    const pending = await authority.requestTransition({ ...base, owner: 'B', spaceId: 'space-b' });
    assert.equal(pending, null);
    await authority.releaseHandoff(first.id);
    assert.equal(authority.snapshot().identity?.owner, 'B');
    await assert.rejects(() => authority.releaseHandoff(second.id), /sqlitepreview_handoff_mismatch/);
  });

  it('refuses open while a handoff lease is held', async () => {
    const authority = new SessionAuthority();
    const base = { installationId: 'install', launchId: 'launch-1', generation: '1' };
    await authority.open({ ...base, owner: 'A', spaceId: 'space-a' });
    const ticket = await authority.issueTicket(artifact('one'));
    await authority.beginHandoff(ticket.id);
    await assert.rejects(
      () => authority.open({ ...base, owner: 'B', spaceId: 'space-b' }),
      /sqlitepreview_session_barrier/,
    );
    assert.equal(authority.snapshot().identity?.owner, 'A');
  });

  it('does not let a caller mutate the stored ticket', async () => {
    const authority = new SessionAuthority();
    await authority.open({
      installationId: 'install',
      launchId: 'launch-1',
      owner: 'A',
      spaceId: 'space-a',
      generation: '1',
    });
    const ticket = await authority.issueTicket(artifact('one'));
    assert.throws(() => {
      (ticket as { consumed: boolean }).consumed = false;
    });
    const begun = await authority.beginHandoff(ticket.id);
    assert.equal(begun.consumed, true);
    await authority.releaseHandoff(ticket.id);
    await assert.rejects(() => authority.beginHandoff(ticket.id), /sqlitepreview_ticket_refused/);
  });

  it('does not reuse ticket ids across launches', async () => {
    const first = new SessionAuthority();
    const second = new SessionAuthority();
    const identity = {
      installationId: 'install',
      launchId: 'launch-1',
      owner: 'A',
      spaceId: 'space-a',
      generation: '1',
    };
    await first.open(identity);
    await second.open({ ...identity, launchId: 'launch-2' });
    const ticketA = await first.issueTicket(artifact('one'));
    const ticketB = await second.issueTicket(artifact('one'));
    assert.notEqual(ticketA.id, ticketB.id);
    await assert.rejects(() => second.beginHandoff(ticketA.id), /sqlitepreview_ticket_refused/);
  });

  it('refuses a decreasing catalog epoch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-epoch-'));
    try {
      const db = openSessionCatalog(join(root, 'session.db'));
      writeSessionCatalog(db, {
        installationId: 'install',
        owner: 'A',
        spaceId: 'space-a',
        generation: '1',
        epoch: 12,
        state: 'open',
      });
      assert.throws(
        () =>
          writeSessionCatalog(db, {
            installationId: 'install',
            owner: 'B',
            spaceId: 'space-b',
            generation: '1',
            epoch: 1,
            state: 'open',
          }),
        /sqlitepreview_epoch_decreased/,
      );
      assert.equal(readSessionCatalog(db)?.epoch, 12);
      db.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a missing backup source without creating it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-missing-'));
    const missing = join(root, 'absent.db');
    try {
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: join(root, 'backups'),
            sourceDb: missing,
            spaceId: 'guest',
            generation: '1',
        owner: 'guest',
            id: 'gen-1',
          }),
        /sqlitepreview_backup_source_missing/,
      );
      await assert.rejects(() => stat(missing), /ENOENT/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps the last valid generation when the published catalog object is empty', async () => {
    const { root, dbPath } = await guestDb('guest-empty-catalog');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-empty-catalog',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await writeFile(join(backupRoot, 'catalog.json'), '{}\n');
      const discovered = await catalogState(backupRoot);
      assert.equal(discovered.currentId, 'gen-1');
      assert.equal((await stat(join(backupRoot, 'gen-1', 'snapshot.db'))).isFile(), true);
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-empty-catalog',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      const catalog = await catalogState(backupRoot);
      assert.equal(catalog.currentId, 'gen-2');
      assert.equal(catalog.previousId, 'gen-1');
      assert.equal((await stat(join(backupRoot, 'gen-1', 'snapshot.db'))).isFile(), true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a claimed space that does not match the database', async () => {
    const { root, dbPath } = await guestDb('guest-real');
    try {
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: join(root, 'backups'),
            sourceDb: dbPath,
            spaceId: 'guest-other',
            generation: '1',
        owner: 'guest',
            id: 'gen-1',
          }),
        /sqlitepreview_backup_identity_mismatch/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to publish a snapshot with a foreign-key violation', async () => {
    const { root, dbPath } = await guestDb('guest-fk');
    const raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec(
      `INSERT INTO games (
        workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
        annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black,
        game_date, imported_at, updated_at, revision
      ) VALUES ('guest-fk', 1, 'orphan', 'missing-folder', 'x', 'x', 'x', 'x', '{}', 'start', '[]', 0, '1-0', 'A', 'B', '', 1, 1, 1)`,
    );
    raw.close();
    try {
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: join(root, 'backups'),
            sourceDb: dbPath,
            spaceId: 'guest-fk',
            generation: '1',
        owner: 'guest',
            id: 'gen-fk',
          }),
        /sqlitepreview_backup_foreign_keys/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('includes a WAL commit in the published snapshot', async () => {
    const { root, dbPath } = await guestDb('guest-wal');
    const raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA journal_mode = WAL');
    raw.exec("UPDATE game_folders SET name = 'Dossier WAL' WHERE id = 'folder-essai'");
    raw.close();
    try {
      const manifest = await publishGenerationBackup({
        root: join(root, 'backups'),
        sourceDb: dbPath,
        spaceId: 'guest-wal',
        generation: '1',
        owner: 'guest',
        id: 'gen-wal',
      });
      const snap = new DatabaseSync(join(root, 'backups', manifest.id, 'snapshot.db'), { readOnly: true });
      const row = snap.prepare("SELECT name FROM game_folders WHERE id = 'folder-essai'").get() as {
        name: string;
      };
      snap.close();
      assert.equal(row.name, 'Dossier WAL');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite an existing quarantine file', async () => {
    const { root, dbPath } = await guestDb('guest-quar');
    const quarantine = join(root, 'quarantine.db');
    try {
      await publishGenerationBackup({
        root: join(root, 'backups'),
        sourceDb: dbPath,
        spaceId: 'guest-quar',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await writeFile(quarantine, 'keep-me');
      await assert.rejects(
        () =>
          restoreGenerationToQuarantine({
            root: join(root, 'backups'),
            backupId: 'gen-1',
            quarantineDb: quarantine,
            expectedSpaceId: 'guest-quar',
            expectedGeneration: '1',
            expectedOwner: 'guest',
          }),
        /sqlitepreview_restore_quarantine_exists/,
      );
      assert.equal(await readFile(quarantine, 'utf8'), 'keep-me');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps the last valid generation after two failed publications', async () => {
    const { root, dbPath } = await guestDb('guest-keep');
    const backupRoot = join(root, 'backups');
    try {
      const first = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-keep',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: backupRoot,
            sourceDb: join(root, 'missing.db'),
            spaceId: 'guest-keep',
            generation: '1',
        owner: 'guest',
            id: 'gen-fail-1',
          }),
        /sqlitepreview_backup_source_missing/,
      );
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: backupRoot,
            sourceDb: dbPath,
            spaceId: 'wrong',
            generation: '1',
            owner: 'guest',
            id: 'gen-fail-2',
          }),
        /sqlitepreview_backup_identity_mismatch/,
      );
      const catalog = await catalogState(backupRoot);
      assert.equal(catalog.currentId, 'gen-1');
      assert.equal(catalog.previousId, null);
      assert.equal((await readFile(join(backupRoot, 'gen-1', 'snapshot.db'))).length > 0, true);
      assert.equal(first.spaceId, 'guest-keep');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('restores into the active database only after quarantine validation', async () => {
    const { root, dbPath } = await guestDb('guest-active');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-active',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const live = new DatabaseSync(dbPath);
      live.exec("UPDATE game_folders SET name = 'Dossier vivant' WHERE id = 'folder-essai'");
      live.close();
      const restored = await restoreGenerationToActive({
        root: backupRoot,
        backupId: 'gen-1',
        activeDb: dbPath,
        expectedSpaceId: 'guest-active',
        expectedGeneration: '1',
            expectedOwner: 'guest',
      });
      assert.equal(restored.spaceId, 'guest-active');
      const check = new DatabaseSync(dbPath, { readOnly: true });
      const row = check.prepare("SELECT name FROM game_folders WHERE id = 'folder-essai'").get() as {
        name: string;
      };
      check.close();
      assert.equal(row.name, 'Dossier Essai');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('serializes concurrent publishers and keeps a verified catalog', async () => {
    const { root, dbPath } = await guestDb('guest-conc');
    const backupRoot = join(root, 'backups');
    try {
      const results = await Promise.allSettled([
        publishGenerationBackup({
          root: backupRoot,
          sourceDb: dbPath,
          spaceId: 'guest-conc',
          generation: '1',
        owner: 'guest',
          id: 'gen-a',
        }),
        publishGenerationBackup({
          root: backupRoot,
          sourceDb: dbPath,
          spaceId: 'guest-conc',
          generation: '1',
          owner: 'guest',
          id: 'gen-b',
        }),
      ]);
      assert.equal(results.some((result) => result.status === 'fulfilled'), true);
      const catalog = await catalogState(backupRoot);
      assert.ok(catalog.currentId === 'gen-a' || catalog.currentId === 'gen-b');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('replays two resumes after a cut between publication and catalog commit', async () => {
    const { root, dbPath } = await guestDb('guest-cut');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-cut',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await assert.rejects(
        () =>
          publishGenerationBackup({
            root: backupRoot,
            sourceDb: dbPath,
            spaceId: 'guest-cut',
            generation: '1',
        owner: 'guest',
            id: 'gen-2',
            faults: {
              afterPublish: () => {
                throw new Error('cut_after_publish');
              },
            },
          }),
        /cut_after_publish/,
      );
      assert.equal((await catalogState(backupRoot)).currentId, 'gen-1');
      const first = await resumeInterruptedPublication(backupRoot);
      const second = await resumeInterruptedPublication(backupRoot);
      assert.equal(first.currentId, 'gen-2');
      assert.equal(second.currentId, 'gen-2');
      assert.equal(second.previousId, 'gen-1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a truncated published snapshot', async () => {
    const { root, dbPath } = await guestDb('guest-trunc');
    const backupRoot = join(root, 'backups');
    try {
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-trunc',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      await writeFile(join(backupRoot, 'gen-1', 'snapshot.db'), 'truncated');
      await assert.rejects(
        () =>
          restoreGenerationToQuarantine({
            root: backupRoot,
            backupId: 'gen-1',
            quarantineDb: join(root, 'q.db'),
            expectedSpaceId: 'guest-trunc',
            expectedGeneration: '1',
            expectedOwner: 'guest',
          }),
        /sqlitepreview_backup_digest_mismatch/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
