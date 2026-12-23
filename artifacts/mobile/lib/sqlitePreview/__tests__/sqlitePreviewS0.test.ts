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
  it('defines an independent package, scheme, icon, and offline extras', () => {
    const probe = resolveAndroidVariant('sqlitepreview');
    const preview = resolveAndroidVariant('preview');
    const lab = resolveAndroidVariant('storagelab');
    const rehearsal = resolveAndroidVariant('rehearsal');
    assert.equal(probe.expo.android.package, 'com.anychess.sqlitepreview');
    assert.equal(probe.expo.name, 'AnyChess SQLite Essai');
    assert.equal(probe.expo.scheme, 'anychesssqlitepreview');
    assert.equal(probe.expo.slug, 'anychesssqlitepreview');
    assert.equal(probe.expo.android.versionCode, 8);
    assert.equal(probe.expo.version, '0.0.9');
    assert.equal(probe.expo.android.allowBackup, false);
    assert.equal(probe.expo.updates.enabled, false);
    assert.equal(probe.expo.extra.sqlitePreview, true);
    assert.equal(probe.expo.extra.supabaseDisabled, true);
    assert.equal(probe.expo.extra.cloudSyncDisabled, true);
    assert.equal(probe.expo.extra.asyncStorageDisabled, true);
    assert.equal(probe.expo.extra.openingsDbName, 'sqlitepreview-guest.db');
    assert.equal(probe.expo.extra.router.root, 'sqlitePreview/app');
    assert.equal(probe.expo.icon, './assets/icon/android-sqlitepreview-icon.png');
    assert.notEqual(probe.expo.android.package, preview.expo.android.package);
    assert.notEqual(probe.expo.android.package, lab.expo.android.package);
    assert.notEqual(probe.expo.android.package, rehearsal.expo.android.package);
    assert.equal(preview.expo.android.versionCode, 32);
    assert.equal(preview.expo.extra.sqlitePreview, undefined);
    assert.equal(lab.expo.android.versionCode, 13);
    assert.equal(rehearsal.expo.android.allowBackup, false);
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

  it('strips remote configuration for the sqlitepreview Metro bundle', () => {
    const metro = read('metro.config.js');
    assert.match(metro, /sqlitepreview/);
    assert.match(metro, /EXPO_ROUTER_APP_ROOT/);
    assert.match(metro, /sqlitePreview\/app/);
    assert.match(metro, /EXPO_PUBLIC_SUPABASE_URL/);
    const env = read('.env.sqlitepreview');
    assert.match(env, /EXPO_PUBLIC_APP_CLIENT=sqlitepreview/);
    assert.doesNotMatch(env, /zqfxnzwtptepulmgpxhb/);
    assert.match(env, /EXPO_PUBLIC_SUPABASE_URL=\s*$/m);
  });

  it('requires a dedicated sqlitepreview keystore and refuses historical signing', () => {
    const signing = read('plugins/withSqlitePreviewSigning.js');
    assert.match(signing, /sqlitepreview-release\.keystore/);
    assert.match(signing, /anychess-sqlitepreview/);
    assert.match(signing, /injectReleaseSigning/);
    assert.match(signing, /ANYCHESS_PREVIEW_STORE_FILE/);
    assert.match(signing, /ANYCHESS_REHEARSAL_STORE_FILE/);
    assert.doesNotMatch(signing, /Debug signing remains available/);
    const build = read('scripts/build-android-apk.mjs');
    assert.match(build, /sqlitepreview/);
    assert.match(build, /\.env\.sqlitepreview/);
    const verify = read('scripts/verify-sqlitepreview-apk.mjs');
    assert.match(verify, /com\.anychess\.sqlitepreview/);
    assert.match(verify, /allowBackup/);
  });

  it('does not change Preview SQLite flags, trust lists, or historical profiles', () => {
    const activation = read('lib/gameLibrary/sqlite/previewLibrarySqliteActivation.ts');
    assert.match(activation, /PREVIEW_LIBRARY_SQLITE_MIGRATE: boolean = false/);
    assert.match(activation, /PREVIEW_LIBRARY_SQLITE_SYNC: boolean = false/);
    const workflow = readFileSync(join(root, '../../.github/workflows/preview-apk.yml'), 'utf8');
    assert.match(workflow, /TRUSTED_BRANCHES: main major-update\/0\.0\.8/);
    assert.match(workflow, /TRUSTED_SHAS: fc27c5164753a7a400afc77c6fd062385726efd5/);
    assert.doesNotMatch(workflow, /sqlitepreview/);
    const confirm = readFileSync(join(root, '../../site/auth/confirm.html'), 'utf8');
    assert.doesNotMatch(confirm, /sqlitepreview/);
    const preview = resolveAndroidVariant('preview');
    assert.equal(preview.expo.android.package, 'com.anychess.preview');
    assert.equal(preview.expo.extra.supabaseDisabled, undefined);
  });

  it('refuses incoherent sqlitepreview variant flags before choosing a package', () => {
    const { assertSqlitePreviewEnv } = require('../../app/sqlitePreviewEnv.cjs');
    assert.throws(
      () =>
        assertSqlitePreviewEnv(
          { ANYCHESS_VARIANT: 'sqlitepreview', EXPO_PUBLIC_APP_CLIENT: 'rehearsal' },
          root,
        ),
      /sqlitepreview_variant_mismatch/,
    );
    const env = { ANYCHESS_VARIANT: 'sqlitepreview' };
    assert.equal(assertSqlitePreviewEnv(env, root), true);
    assert.equal(env.EXPO_PUBLIC_APP_CLIENT, 'sqlitepreview');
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
