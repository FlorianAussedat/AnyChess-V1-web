import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_INTENT_FILE,
  SQLITE_PREVIEW_VALIDATED_FILE,
} from '../constants.ts';
import { openOrCreateGuestSpace, type GuestSpaceDeps } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

async function withProbe(
  run: (ctx: { root: string; dbPath: string; markerDir: string; deps: GuestSpaceDeps }) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-bis-'));
  const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const markerDir = join(root, 'markers');
  const fs = createNodeSqlitePreviewFs(markerDir);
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
    await run({ root, dbPath, markerDir, deps });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function mutate(dbPath: string, sql: string) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(sql);
  } finally {
    db.close();
  }
}

describe('SQLite preview S1 bis admission', () => {
  it('refuses an empty validated marker and an unknown database stat without creating', async () => {
    await withProbe(async ({ deps, dbPath, markerDir }) => {
      await mkdir(markerDir, { recursive: true });
      await writeFile(join(markerDir, SQLITE_PREVIEW_VALIDATED_FILE), '');
      const empty = await openOrCreateGuestSpace(deps);
      assert.equal(empty.status, 'protected');
      assert.equal(empty.reason, 'sqlitepreview_validated_marker_empty');
      await assert.rejects(() => stat(dbPath), /ENOENT/);

      const unknown = await openOrCreateGuestSpace({
        ...deps,
        databasePresence: async () => 'unknown',
      });
      assert.equal(unknown.status, 'protected');
      assert.equal(unknown.reason, 'sqlitepreview_database_unknown');
      await assert.rejects(() => stat(dbPath), /ENOENT/);
    });
  });

  it('refuses marker field drift, a renamed games.id, a foreign table, and B metadata', async () => {
    await withProbe(async ({ deps, dbPath, markerDir }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const original = await deps.fs.readText(SQLITE_PREVIEW_VALIDATED_FILE);
      assert.ok(original);
      for (const field of ['owner', 'generation', 'origin', 'schema'] as const) {
        const parsed = JSON.parse(original) as Record<string, string>;
        parsed[field] = field === 'schema' || field === 'generation' ? '9' : 'other';
        await writeFile(join(markerDir, SQLITE_PREVIEW_VALIDATED_FILE), `${JSON.stringify(parsed)}\n`);
        const drifted = await openOrCreateGuestSpace(deps);
        assert.equal(drifted.status, 'protected');
        assert.equal(await deps.fs.readText(SQLITE_PREVIEW_VALIDATED_FILE), `${JSON.stringify(parsed)}\n`);
      }
      await writeFile(join(markerDir, SQLITE_PREVIEW_VALIDATED_FILE), original);

      mutate(dbPath, 'ALTER TABLE games RENAME COLUMN id TO game_id');
      const renamed = await openOrCreateGuestSpace(deps);
      assert.equal(renamed.status, 'protected');
      assert.equal(renamed.reason, 'sqlitepreview_schema_column_missing');
    });

    await withProbe(async ({ deps, dbPath }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      mutate(dbPath, "CREATE TABLE foreign_notes (id INTEGER PRIMARY KEY); INSERT INTO foreign_notes VALUES (1);");
      const foreign = await openOrCreateGuestSpace(deps);
      assert.equal(foreign.status, 'protected');
      assert.equal(foreign.reason, 'sqlitepreview_unexpected_object');
    });

    await withProbe(async ({ deps, dbPath }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      mutate(
        dbPath,
        "INSERT INTO game_library_meta (workspace_id, generation, key, value) VALUES ('workspace-B', 0, 'k', 'v');",
      );
      const other = await openOrCreateGuestSpace(deps);
      assert.equal(other.status, 'protected');
      assert.equal(other.reason, 'sqlitepreview_foreign_space_rows');
    });
  });

  it('keeps a foreign intent and refuses async_v1 after native publication', async () => {
    await withProbe(async ({ deps, dbPath, markerDir }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const foreign = `${JSON.stringify({
        spaceId: 'foreign-space',
        origin: 'native_blank_v1',
        owner: 'guest',
        generation: '1',
        schema: '1',
      })}\n`;
      await writeFile(join(markerDir, SQLITE_PREVIEW_INTENT_FILE), foreign);
      const conflict = await openOrCreateGuestSpace(deps);
      assert.equal(conflict.status, 'protected');
      assert.equal(conflict.reason, 'sqlitepreview_marker_conflict');
      assert.equal(await deps.fs.readText(SQLITE_PREVIEW_INTENT_FILE), foreign);

      await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
      mutate(dbPath, "UPDATE meta SET value = 'async_v1' WHERE key = 'library.active_backend'");
      const backend = await openOrCreateGuestSpace(deps);
      assert.equal(backend.status, 'protected');
      assert.equal(backend.reason, 'sqlitepreview_backend_not_native');
    });
  });

  it('does not write an intent when UUID creation fails, and serializes a double start', async () => {
    await withProbe(async ({ deps, markerDir }) => {
      const failed = await openOrCreateGuestSpace({
        ...deps,
        createSpaceId: () => {
          throw new Error('uuid');
        },
      });
      assert.equal(failed.status, 'protected');
      assert.equal(failed.reason, 'sqlitepreview_uuid_unavailable');
      assert.equal((await deps.fs.stat(SQLITE_PREVIEW_INTENT_FILE)).presence, 'absent');

      const [first, second] = await Promise.all([
        openOrCreateGuestSpace(deps),
        openOrCreateGuestSpace({ ...deps, fs: createNodeSqlitePreviewFs(markerDir) }),
      ]);
      assert.equal(first.status, 'created');
      assert.equal(second.status, 'reopened');
      assert.equal(first.spaceId, second.spaceId);
    });
  });

  it('reopens a non-empty guest after publication without requiring an empty library', async () => {
    await withProbe(async ({ deps, dbPath }) => {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.empty, true);
      mutate(
        dbPath,
        `INSERT INTO game_folders (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES ('guest-fixed-space', 1, 'folder-1', 'Essai', NULL, NULL, 0, 1, 1, 1);`,
      );
      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.empty, false);
      assert.equal(reopened.spaceId, created.spaceId);
    });
  });
});
