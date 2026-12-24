/**
 * First guest boot must not insert a sample game.
 * Existing rows stay in place: this check never deletes a stored game.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { ensureGuestLibrary, listGuestGames } from '../guestLibrary.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('SQLite preview first boot library', () => {
  it('does not seed a sample game from the product admission paths', async () => {
    const guestAccess = await readFile(join(mobileRoot, 'lib/sqlitePreview/guestAccess.ts'), 'utf8');
    const root = await readFile(join(mobileRoot, 'lib/sqlitePreview/SqlitePreviewRoot.tsx'), 'utf8');
    assert.doesNotMatch(guestAccess, /writeSyntheticGuestBusiness/);
    assert.doesNotMatch(root, /writeSyntheticGuestBusiness/);
  });

  it('leaves a new guest library without games, and keeps a game that was already stored', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-first-boot-'));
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
      createSpaceId: () => 'guest-first-boot',
    };
    try {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.status, 'created');
      assert.equal(created.empty, true);
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await ensureGuestLibrary(db, created.spaceId!);
      assert.equal((await listGuestGames(db, created.spaceId!, null)).length, 0);
      assert.equal((await listGuestGames(db, created.spaceId!, 'folder-essai')).length, 0);

      await writeSyntheticGuestBusiness(db, created.spaceId!);
      await ensureGuestLibrary(db, created.spaceId!);
      const kept = await listGuestGames(db, created.spaceId!, 'folder-essai');
      assert.equal(kept.length, 1);
      assert.equal(kept[0]?.id, 'game-essai');
      await db.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
