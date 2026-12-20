import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_INTENT_FILE,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_VALIDATED_FILE,
} from '../constants.ts';
import { readSqlitePreviewDiagnostic } from '../diagnostic.ts';
import { openOrCreateGuestSpace, type GuestSpaceDeps } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

async function withProbe(
  run: (ctx: {
    root: string;
    dbPath: string;
    deps: GuestSpaceDeps;
  }) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-'));
  const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const fs = createNodeSqlitePreviewFs(join(root, 'markers'));
  const deps: GuestSpaceDeps = {
    fs,
    databasePresence: async () => {
      try {
        await stat(dbPath);
        return 'present';
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
        return 'unknown';
      }
    },
    sidecarPresence: async (suffix) => {
      try {
        await stat(`${dbPath}${suffix}`);
        return 'present';
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
        return 'unknown';
      }
    },
    openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
    createSpaceId: () => 'guest-fixed-space',
  };
  try {
    await run({ root, dbPath, deps });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('SQLite preview blank guest space', () => {
  it('creates an empty native guest and keeps the same identity on a new instance', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.status, 'created');
      assert.equal(created.spaceId, 'guest-fixed-space');
      assert.equal(created.owner, SQLITE_PREVIEW_OWNER);
      assert.equal(created.origin, SQLITE_PREVIEW_ORIGIN);
      assert.equal(created.empty, true);

      const reopened = await openOrCreateGuestSpace({
        ...deps,
        openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
      });
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.spaceId, created.spaceId);

      const db = NodeOpeningsSqlDatabase.open(dbPath);
      const games = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM games');
      const folders = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM folders');
      const origin = await db.getFirst<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        ['sqlitepreview.origin'],
      );
      const fixture = await db.getFirst('SELECT value FROM meta WHERE key = ?', ['fixture.02c']);
      const version = await db.getFirst<{ user_version: number }>('PRAGMA user_version');
      await db.close();
      assert.equal(Number(games?.n), 0);
      assert.equal(Number(folders?.n), 0);
      assert.equal(origin?.value, SQLITE_PREVIEW_ORIGIN);
      assert.equal(fixture, null);
      assert.equal(version?.user_version, 0);
    });
  });

  it('enforces SQL foreign keys on the blank guest file', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await assert.rejects(
        () =>
          db.run(
            `INSERT INTO games (
              workspace_id, generation, id, folder_id, moves_fingerprint, content_fingerprint,
              annotation_fingerprint, headers_json, initial_fen, moves_json, imported_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ['guest-fixed-space', 1, 'g1', 'missing-folder', 'm', 'c', 'a', '{}', 'fen', '[]', 1, 1],
          ),
        /FOREIGN KEY|constraint/i,
      );
      await db.close();
    });
  });

  it('resumes an interrupted creation and does not recreate after a validated file disappears', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      const interrupted = await openOrCreateGuestSpace({
        ...deps,
        faults: {
          beforeValidatedMarker: () => {
            throw new Error('cut_before_validated_marker');
          },
        },
      });
      assert.equal(interrupted.status, 'protected');
      assert.equal(interrupted.reason, 'cut_before_validated_marker');
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_INTENT_FILE)).present, true);
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_VALIDATED_FILE)).present, false);

      const resumed = await openOrCreateGuestSpace(deps);
      assert.equal(resumed.status, 'resumed');
      assert.equal(resumed.spaceId, 'guest-fixed-space');

      await unlink(dbPath);
      const missing = await openOrCreateGuestSpace(deps);
      assert.equal(missing.status, 'protected');
      assert.equal(missing.reason, 'sqlitepreview_validated_database_missing');
      await assert.rejects(() => stat(dbPath), /ENOENT/);
    });
  });

  it('refuses an unknown schema, a future schema, and an unexpected owner without deleting the file', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const before = (await stat(dbPath)).size;

      const unknown = NodeOpeningsSqlDatabase.open(dbPath);
      await unknown.exec('PRAGMA user_version = 7');
      await unknown.close();
      const unknownResult = await openOrCreateGuestSpace(deps);
      assert.equal(unknownResult.status, 'protected');
      assert.equal(unknownResult.reason, 'sqlite_unknown_version');
      assert.equal((await stat(dbPath)).size, before);

      const restore = NodeOpeningsSqlDatabase.open(dbPath);
      await restore.exec('PRAGMA user_version = 0');
      await restore.run('UPDATE meta SET value = ? WHERE key = ?', ['99', 'library.schema']);
      await restore.close();
      const future = await openOrCreateGuestSpace(deps);
      assert.equal(future.status, 'protected');
      assert.equal(future.reason, 'library_schema_future');

      const ownerDb = NodeOpeningsSqlDatabase.open(dbPath);
      await ownerDb.run('UPDATE meta SET value = ? WHERE key = ?', ['1', 'library.schema']);
      await ownerDb.run('UPDATE meta SET value = ? WHERE key = ?', [
        'account:other',
        'sqlitepreview.owner',
      ]);
      await ownerDb.close();
      const owner = await openOrCreateGuestSpace(deps);
      assert.equal(owner.status, 'protected');
      assert.equal(owner.reason, 'sqlitepreview_unexpected_owner');
      assert.equal((await stat(dbPath)).isFile(), true);
    });
  });

  it('keeps the intent and does not validate when creation fails before commit or the volume is full', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      const failed = await openOrCreateGuestSpace({
        ...deps,
        faults: {
          beforeCommit: () => {
            throw new Error('SQLITE_FULL');
          },
        },
      });
      assert.equal(failed.status, 'protected');
      assert.equal(failed.reason, 'SQLITE_FULL');
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_VALIDATED_FILE)).present, false);
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_INTENT_FILE)).present, true);

      const db = NodeOpeningsSqlDatabase.open(dbPath);
      const tables = await db.getAll<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      );
      await db.close();
      assert.equal(tables.length, 0);

      const resumed = await openOrCreateGuestSpace(deps);
      assert.equal(resumed.status, 'resumed');
      assert.equal(resumed.spaceId, 'guest-fixed-space');
    });
  });

  it('does not create or delete files when opening fails unexpectedly', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const size = (await stat(dbPath)).size;
      const failed = await openOrCreateGuestSpace({
        ...deps,
        openDatabase: async () => {
          throw new Error('sqlite_open_failed');
        },
      });
      assert.equal(failed.status, 'protected');
      assert.equal(failed.reason, 'sqlite_open_failed');
      assert.equal((await stat(dbPath)).size, size);
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_VALIDATED_FILE)).present, true);
    });
  });

  it('refuses historical database names and reports file diagnostics without opening SQLite', async () => {
    await withProbe(async ({ deps, root }) => {
      await assert.rejects(
        () => openOrCreateGuestSpace({ ...deps, databaseName: 'anychess_openings_v1.db' }),
        /sqlitepreview_historical_path_refused/,
      );
      const report = await readSqlitePreviewDiagnostic({
        fs: deps.fs,
        statDatabaseFile: async (name) => {
          try {
            const info = await stat(join(root, name));
            return { present: true, bytes: info.size, readable: true, presence: 'present' as const };
          } catch {
            return { present: false, bytes: null, readable: true, presence: 'absent' as const };
          }
        },
      });
      assert.equal(report.openedBusinessConnection, false);
      assert.equal(report.database.present, false);
      await writeFile(join(root, 'note.txt'), 'unused');
    });
  });
});
