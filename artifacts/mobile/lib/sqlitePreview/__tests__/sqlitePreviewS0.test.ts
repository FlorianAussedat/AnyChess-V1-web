import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../app/androidVariants.cjs');

function read(rel: string) {
  return readFileSync(join(root, rel), 'utf8');
}

const FORBIDDEN_IMPORTS = [
  'app/_layout',
  'AsyncStorage',
  '@react-native-async-storage/async-storage',
  'lib/cloud',
  'cloudStore',
  'MemoryCloudRemote',
  'runStorageMigrations',
  'bindPreviewPublishedLibrary',
  'productRehearsal',
  'fixture.02c',
  'storageLab',
];

describe('SQLite preview S0 isolation', () => {
  it('gives Preview and Dev the same SQLite extras and distinct packages', () => {
    const preview = resolveAndroidVariant('preview');
    const dev = resolveAndroidVariant('development');
    assert.equal(preview.expo.android.package, 'com.anychess.next.preview');
    assert.equal(dev.expo.android.package, 'com.anychess.next.dev');
    assert.equal(preview.expo.name, 'AnyChess Preview');
    assert.equal(dev.expo.name, 'AnyChess Dev');
    assert.equal(preview.expo.version, '0.1.0');
    assert.equal(dev.expo.version, '0.1.0');
    assert.equal(preview.expo.android.versionCode, 3);
    assert.equal(dev.expo.android.versionCode, 1);
    assert.equal(preview.expo.android.allowBackup, false);
    assert.equal(dev.expo.android.allowBackup, false);
    for (const config of [preview, dev]) {
      assert.equal(config.expo.extra.sqlitePreview, true);
      assert.equal(config.expo.extra.supabaseDisabled, false);
      assert.equal(config.expo.extra.cloudSyncDisabled, true);
      assert.equal(config.expo.extra.asyncStorageDisabled, true);
      assert.equal(config.expo.extra.openingsDbName, 'sqlitepreview-guest.db');
      assert.equal(config.expo.extra.router.root, 'sqlitePreview/app');
    }
    assert.equal(preview.expo.extra.dataSpace, 'preview');
    assert.equal(dev.expo.extra.dataSpace, 'dev');
    assert.throws(() => resolveAndroidVariant('sqlitepreview'), /Unknown Android variant/);
    assert.throws(() => resolveAndroidVariant('storagelab'), /Unknown Android variant/);
    assert.throws(() => resolveAndroidVariant('rehearsal'), /Unknown Android variant/);
    assert.throws(() => resolveAndroidVariant('stable'), /Unknown Android variant/);
  });

  it('keeps the dedicated entry free of historical bootstrap imports', () => {
    const entry = read('sqlitePreview/entry.js');
    const rootCmp = read('lib/sqlitePreview/SqlitePreviewRoot.tsx');
    const boot = read('lib/sqlitePreview/boot.ts');
    const guest = read('lib/sqlitePreview/guestSpace.ts');
    const schemaGuard = read('lib/sqlitePreview/schemaGuard.ts');
    const index = read('index.js');
    for (const source of [entry, rootCmp, boot, guest]) {
      const imports = source
        .split('\n')
        .filter((line) => /^\s*import\s/.test(line) || /require\(/.test(line))
        .join('\n');
      for (const needle of FORBIDDEN_IMPORTS) {
        assert.equal(imports.includes(needle), false, `${needle} leaked into sqlite preview startup`);
      }
    }
    assert.match(schemaGuard, /fixture\.02c/);
    assert.match(index, /sqlitePreview\/entry/);
    assert.match(entry, /expo-router\/entry/);
    assert.doesNotMatch(read('app/_layout.tsx'), /sqlitePreview/);
  });

  it('keeps public auth settings available to the Preview and Dev Metro bundle', () => {
    const metro = read('metro.config.js');
    assert.match(metro, /assertSqlitePreviewEnv/);
    assert.match(metro, /EXPO_ROUTER_APP_ROOT/);
    assert.match(metro, /sqlitePreview\/app/);
    assert.match(metro, /EXPO_PUBLIC_SUPABASE_URL/);
    assert.match(metro, /EXPO_PUBLIC_AUTH_CONFIRM_URL/);
    assert.match(metro, /guestAsyncStorage/);
    assert.doesNotMatch(metro, /delete process\.env\.EXPO_PUBLIC_SUPABASE_URL/);
    assert.doesNotMatch(metro, /service_role/);
  });

  it('refuses incoherent variant flags before choosing a package', () => {
    const { assertSqlitePreviewEnv } = require('../../app/sqlitePreviewEnv.cjs');
    assert.throws(
      () =>
        assertSqlitePreviewEnv(
          { ANYCHESS_VARIANT: 'preview', EXPO_PUBLIC_APP_CLIENT: 'dev' },
          root,
        ),
      /sqlitepreview_variant_mismatch/,
    );
    const env: { ANYCHESS_VARIANT: string; EXPO_PUBLIC_APP_CLIENT?: string } = { ANYCHESS_VARIANT: 'preview' };
    assert.equal(assertSqlitePreviewEnv(env, root), true);
    assert.equal(env.EXPO_PUBLIC_APP_CLIENT, 'preview');
    const dev: { ANYCHESS_VARIANT?: string; EXPO_PUBLIC_APP_CLIENT?: string } = {};
    assert.equal(assertSqlitePreviewEnv(dev, root), true);
    assert.equal(dev.ANYCHESS_VARIANT, 'development');
    assert.equal(dev.EXPO_PUBLIC_APP_CLIENT, 'dev');
  });

  it('treats the baked SQLite extra as the product runtime, not the historical Preview client name', async () => {
    const { isSqlitePreviewRuntime } = await import('../runtime.ts');
    const previousClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    const previousVariant = process.env.ANYCHESS_VARIANT;
    const previousPublicVariant = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
    const previousRouter = process.env.EXPO_ROUTER_APP_ROOT;
    try {
      delete process.env.ANYCHESS_VARIANT;
      delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      delete process.env.EXPO_ROUTER_APP_ROOT;
      process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
      assert.equal(isSqlitePreviewRuntime(), false);
      process.env.EXPO_ROUTER_APP_ROOT = 'sqlitePreview/app';
      assert.equal(isSqlitePreviewRuntime(), true);
      delete process.env.EXPO_ROUTER_APP_ROOT;
      process.env.ANYCHESS_VARIANT = 'preview';
      assert.equal(isSqlitePreviewRuntime(), false);
      process.env.ANYCHESS_VARIANT = 'sqlitepreview';
      assert.equal(isSqlitePreviewRuntime(), true);
    } finally {
      if (previousClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
      else process.env.EXPO_PUBLIC_APP_CLIENT = previousClient;
      if (previousVariant === undefined) delete process.env.ANYCHESS_VARIANT;
      else process.env.ANYCHESS_VARIANT = previousVariant;
      if (previousPublicVariant === undefined) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previousPublicVariant;
      if (previousRouter === undefined) delete process.env.EXPO_ROUTER_APP_ROOT;
      else process.env.EXPO_ROUTER_APP_ROOT = previousRouter;
    }
  });

  it('fails closed if sqlite preview startup is pointed at historical storage', async () => {
    const { assertSqlitePreviewDatabaseName } = await import('../historicalGuard.ts');
    assert.throws(() => assertSqlitePreviewDatabaseName('anychess_openings_v1.db'), /historical_path_refused/);
    assert.throws(() => assertSqlitePreviewDatabaseName('rehearsal-openings.db'), /historical_path_refused/);
    assert.doesNotThrow(() => assertSqlitePreviewDatabaseName('sqlitepreview-guest.db'));
    assert.doesNotThrow(() => assertSqlitePreviewDatabaseName('sqlitepreview-session.db'));
    assert.doesNotThrow(() => assertSqlitePreviewDatabaseName('sqlitepreview-account-acct-aabbccdd.db'));
  });
});
