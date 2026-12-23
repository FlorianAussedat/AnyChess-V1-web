/**
 * Android adapter failures with simulated Expo interfaces.
 * Nominal opens are not enough: incomplete deletes and every failed connection must close.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  openNativeSqlitePreviewCoordinatorDatabase,
  removeIncompleteAccountDatabase,
} from '../nativeRuntime.ts';
import {
  admitNativeSqlitePreviewOwnerForTests,
  copyNativeGuestFileToAccount,
} from '../nativeAccountSession.ts';
import {
  createNativeGenerationBackupRuntime,
  readNativeGuestBackupInventory,
} from '../nativeBackupRuntime.ts';
import { setNativeSqlitePreviewExpoForTests, type NativeExpoFs, type NativeExpoSqlite, type NativeExpoSqliteDb } from '../nativeExpo.ts';
import { ExpoSqlDatabase } from '../../openingsSqlite/ExpoSqlDatabase.ts';

type Handle = NativeExpoSqliteDb & { name: string; closed: boolean };

function createExpo(options?: {
  directory?: string;
  failJournal?: boolean;
  failForeignKeys?: boolean;
  failDestOpen?: boolean;
  failIdentity?: boolean;
}) {
  const directory = options?.directory ?? '/data/user/0/app/SQLite';
  const files = new Map<string, string>();
  const deletes: string[] = [];
  const opens: string[] = [];
  const closes: string[] = [];

  const fs: NativeExpoFs = {
    documentDirectory: 'file:///data/user/0/app/files/',
    async getInfoAsync(uri) {
      return { exists: files.has(uri), size: files.has(uri) ? 8 : undefined };
    },
    async readAsStringAsync() {
      return '';
    },
    async writeAsStringAsync() {},
    async deleteAsync(uri) {
      deletes.push(uri);
      if (!uri.startsWith('file:')) throw new Error('URI is not absolute');
      files.delete(uri);
    },
    async makeDirectoryAsync() {},
  };

  const sqlite: NativeExpoSqlite = {
    defaultDatabaseDirectory: directory,
    async openDatabaseAsync(name) {
      opens.push(name);
      if (options?.failDestOpen && name.includes('account')) throw new Error('sqlite_open_failed');
      const handle: Handle = {
        name,
        databasePath: `${directory}/${name}`,
        closed: false,
        async execAsync(sql) {
          if (options?.failForeignKeys && sql.includes('foreign_keys')) throw new Error('sqlite_init_failed');
          if (options?.failJournal && sql.includes('journal_mode')) throw new Error('sqlite_pragma_failed');
        },
        async runAsync() {},
        async getFirstAsync(sql) {
          if (sql.includes('foreign_keys')) return { foreign_keys: 1 } as never;
          if (options?.failIdentity) return null;
          return null;
        },
        async getAllAsync() {
          return [];
        },
        async closeAsync() {
          handle.closed = true;
          closes.push(name);
        },
      };
      return handle;
    },
    async backupDatabaseAsync() {},
  };

  return { fs, sqlite, files, deletes, opens, closes, directory };
}

describe('SQLite preview Android adapters', { concurrency: false }, () => {
  it('normalizes Android URIs before deleting an incomplete account database and its sidecars', async () => {
    const expo = createExpo();
    const name = 'sqlitepreview-account-acct-bbbbbbbbbbbb.db';
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      expo.files.set(`file://${expo.directory}/${name}${suffix}`, 'bytes');
    }
    setNativeSqlitePreviewExpoForTests({ fs: expo.fs, sqlite: expo.sqlite });
    try {
      await removeIncompleteAccountDatabase(name);
      assert.deepEqual(expo.deletes, [
        `file://${expo.directory}/${name}`,
        `file://${expo.directory}/${name}-wal`,
        `file://${expo.directory}/${name}-shm`,
        `file://${expo.directory}/${name}-journal`,
      ]);
      assert.equal(expo.files.size, 0);
      await assert.rejects(() => removeIncompleteAccountDatabase('sqlitepreview-guest.db'), /sqlitepreview_refuse_guest_delete/);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }
  });

  it('closes the SQLite connection after open, initialization, and pragma failures', async () => {
    const init = createExpo({ failForeignKeys: true });
    setNativeSqlitePreviewExpoForTests({ fs: init.fs, sqlite: init.sqlite });
    try {
      await assert.rejects(() => ExpoSqlDatabase.openExplicit('sqlitepreview-guest.db'), /sqlite_init_failed/);
      assert.deepEqual(init.closes, ['sqlitepreview-guest.db']);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }

    const pragma = createExpo({ failJournal: true });
    setNativeSqlitePreviewExpoForTests({ fs: pragma.fs, sqlite: pragma.sqlite });
    try {
      await assert.rejects(
        () => openNativeSqlitePreviewCoordinatorDatabase('sqlitepreview-guest.db'),
        /sqlite_pragma_failed/,
      );
      assert.deepEqual(pragma.closes, ['sqlitepreview-guest.db']);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }
  });

  it('closes the guest connection when the account copy cannot open, and closes admission after identity failure', async () => {
    const copy = createExpo({ failDestOpen: true });
    setNativeSqlitePreviewExpoForTests({ fs: copy.fs, sqlite: copy.sqlite });
    try {
      await assert.rejects(() => copyNativeGuestFileToAccount('acct-cccccccccccc'), /sqlite_open_failed/);
      assert.equal(copy.opens.includes('sqlitepreview-guest.db'), true);
      assert.equal(copy.closes.includes('sqlitepreview-guest.db'), true);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }

    const admit = createExpo({ failIdentity: true });
    setNativeSqlitePreviewExpoForTests({ fs: admit.fs, sqlite: admit.sqlite });
    try {
      await assert.rejects(() => admitNativeSqlitePreviewOwnerForTests('guest'));
      assert.equal(admit.closes.includes('sqlitepreview-guest.db'), true);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }
  });

  it('closes a snapshot connection once after inventory and validation failures', async () => {
    const inventory = createExpo({ failForeignKeys: true });
    setNativeSqlitePreviewExpoForTests({ fs: inventory.fs, sqlite: inventory.sqlite });
    try {
      await assert.rejects(() => readNativeGuestBackupInventory('/tmp/backups/gen.db'), /sqlite_init_failed/);
      assert.deepEqual(inventory.closes, ['gen.db']);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }

    const validation = createExpo({ failForeignKeys: true });
    setNativeSqlitePreviewExpoForTests({ fs: validation.fs, sqlite: validation.sqlite });
    try {
      const runtime = createNativeGenerationBackupRuntime();
      await assert.rejects(
        () => runtime.validateSnapshot('/tmp/backups/gen.db', 'guest-space', '1', 'guest'),
        /sqlite_init_failed/,
      );
      assert.deepEqual(validation.closes, ['gen.db']);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }

    const opened = createExpo();
    setNativeSqlitePreviewExpoForTests({ fs: opened.fs, sqlite: opened.sqlite });
    try {
      await readNativeGuestBackupInventory('/tmp/backups/gen.db').catch(() => undefined);
      assert.deepEqual(opened.closes, ['gen.db']);
    } finally {
      setNativeSqlitePreviewExpoForTests(null);
    }
  });
});
