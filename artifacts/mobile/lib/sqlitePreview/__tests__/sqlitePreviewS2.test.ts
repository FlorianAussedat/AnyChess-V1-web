import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import {
  readGuestBusiness,
  sameGuestBusiness,
  SQLITE_PREVIEW_SYNTHETIC_PGN,
  writeSyntheticGuestBusiness,
} from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { SessionAuthority } from '../sessionAuthority.ts';
import {
  catalogState,
  publishGenerationBackup,
  readPublishedBackup,
  restoreGenerationToQuarantine,
} from '../generationBackup.ts';
import { openSessionCatalog, readSessionCatalog, writeSessionCatalog } from '../sessionCatalog.ts';

describe('SQLite preview S2 C2 and generation backup', () => {
  it('writes a folder, a PGN, and a game, then reopens the same business snapshot', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-s2-'));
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
      createSpaceId: () => 'guest-s2',
    };
    try {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      const written = await writeSyntheticGuestBusiness(db, 'guest-s2');
      await db.close();
      assert.equal(written.folderName, 'Dossier Essai');
      assert.deepEqual(written.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
      assert.equal(written.pgn, SQLITE_PREVIEW_SYNTHETIC_PGN);

      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.empty, false);
      const again = NodeOpeningsSqlDatabase.open(dbPath);
      const read = await readGuestBusiness(again, 'guest-s2');
      await again.close();
      assert.equal(sameGuestBusiness(written, read), true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a stale handoff across A to B and A to B to A', async () => {
    const authority = new SessionAuthority();
    const base = {
      installationId: 'install',
      launchId: 'launch-1',
      generation: '1',
    };
    await authority.open({ ...base, owner: 'A', spaceId: 'space-a' });
    const artifact = (id: string) => ({
      artifactId: id,
      channel: 'saf',
      bytes: 8,
      sha256: 'a'.repeat(64),
    });
    const ticketA = await authority.issueTicket(artifact('artifact-a'));
    const switched = await authority.requestTransition({
      ...base,
      owner: 'B',
      spaceId: 'space-b',
    });
    assert.equal(switched?.owner, 'B');
    await assert.rejects(() => authority.beginHandoff(ticketA.id), /sqlitepreview_ticket_refused/);

    const ticketB = await authority.issueTicket(artifact('artifact-b'));
    await authority.beginHandoff(ticketB.id);
    const pending = await authority.requestTransition({
      ...base,
      owner: 'A',
      spaceId: 'space-a',
    });
    assert.equal(pending, null);
    assert.equal(authority.snapshot().identity?.owner, 'B');
    await authority.releaseHandoff(ticketB.id);
    assert.equal(authority.snapshot().identity?.owner, 'A');
    await assert.rejects(() => authority.beginHandoff(ticketB.id), /sqlitepreview_ticket_refused/);
  });

  it('keeps the previous validated generation when a later candidate is published', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-bak-'));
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
      createSpaceId: () => 'guest-bak',
    };
    try {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-bak');
      await db.close();
      const backupRoot = join(root, 'backups');
      const first = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-bak',
        generation: '1',
        owner: 'guest',
        id: 'gen-1',
      });
      const second = await publishGenerationBackup({
        root: backupRoot,
        sourceDb: dbPath,
        spaceId: 'guest-bak',
        generation: '1',
        owner: 'guest',
        id: 'gen-2',
      });
      assert.equal(second.previousId, 'gen-1');
      assert.equal((await catalogState(backupRoot)).previousId, 'gen-1');
      assert.equal((await readPublishedBackup(backupRoot, 'gen-1')).sha256, first.sha256);
      const restored = await restoreGenerationToQuarantine({
        root: backupRoot,
        backupId: 'gen-1',
        quarantineDb: join(root, 'quarantine.db'),
      });
      assert.equal(restored.sha256, first.sha256);

      const catalog = openSessionCatalog(join(root, 'session.db'));
      writeSessionCatalog(catalog, {
        installationId: 'install',
        owner: 'guest',
        spaceId: 'guest-bak',
        generation: '1',
        epoch: 4,
        state: 'open',
      });
      catalog.close();
      const reopenedCatalog = openSessionCatalog(join(root, 'session.db'));
      assert.equal(readSessionCatalog(reopenedCatalog)?.epoch, 4);
      reopenedCatalog.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
