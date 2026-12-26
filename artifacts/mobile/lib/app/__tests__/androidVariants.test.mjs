import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const {
  DEV_PACKAGE,
  PREVIEW_PACKAGE,
  DEV_CLIENT_MODULES,
  resolveAndroidVariant,
} = require('../androidVariants.cjs');
const { injectReleaseSigning } = require('../../../plugins/releaseSigning.cjs');
const { patchSettingsGradle, applyDevClientExclude } = require('../../../plugins/standaloneAutolinking.cjs');
const { stripDevClientSchemes } = require('../../../plugins/standaloneSchemes.cjs');

function pluginNames(config) {
  return config.expo.plugins.map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
}

describe('Android install variants', () => {
  const dev = resolveAndroidVariant('development');
  const preview = resolveAndroidVariant('preview');

  it('keeps Dev and Preview on distinct packages and the shared SQLite stack', () => {
    assert.equal(dev.expo.android.package, DEV_PACKAGE);
    assert.equal(dev.expo.android.package, 'com.anychess.next.dev');
    assert.equal(preview.expo.android.package, PREVIEW_PACKAGE);
    assert.equal(preview.expo.android.package, 'com.anychess.next.preview');
    assert.equal(dev.expo.name, 'AnyChess Dev');
    assert.equal(preview.expo.name, 'AnyChess Preview');
    assert.equal(dev.expo.version, '0.1.0');
    assert.equal(preview.expo.version, '0.1.0');
    assert.equal(dev.expo.android.versionCode, 1);
    assert.equal(preview.expo.android.versionCode, 3);
    assert.equal(dev.expo.scheme, 'anychessnextdev');
    assert.equal(preview.expo.scheme, 'anychessnextpreview');
    assert.equal(dev.expo.slug, 'anychessnextdev');
    assert.equal(preview.expo.slug, 'anychess');
    assert.equal(dev.expo.extra.metroScheme, 'exp+anychessnextdev');
    assert.equal(preview.expo.extra.authScheme, 'anychessnextpreview');
    assert.equal(dev.expo.extra.dataSpace, 'dev');
    assert.equal(preview.expo.extra.dataSpace, 'preview');
    assert.equal(dev.expo.extra.sqlitePreview, true);
    assert.equal(preview.expo.extra.sqlitePreview, true);
    assert.equal(dev.expo.extra.openingsDbName, preview.expo.extra.openingsDbName);
    assert.equal(dev.expo.extra.router.root, 'sqlitePreview/app');
  });

  it('ships the dev client only in AnyChess Dev', () => {
    const devPlugins = pluginNames(dev);
    const previewPlugins = pluginNames(preview);
    assert.ok(devPlugins.includes('expo-dev-client'));
    assert.equal(previewPlugins.includes('expo-dev-client'), false);
    assert.equal(preview.expo.autolinking.exclude.includes('expo-dev-client'), true);
    for (const name of DEV_CLIENT_MODULES) {
      assert.ok(preview.expo.autolinking.exclude.includes(name));
    }
    assert.deepEqual(dev.expo.autolinking.exclude, []);
    assert.ok(devPlugins.includes('./plugins/withNextDevSigning.js'));
    const pkgManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    assert.equal(pkgManifest.expo?.autolinking, undefined);
    for (const native of ['./modules/stockfish-uci/app.plugin.js', 'expo-speech-recognition']) {
      assert.ok(devPlugins.includes(native));
      assert.ok(previewPlugins.includes(native));
    }
    assert.ok(previewPlugins.includes('./plugins/withPreviewSigning.js'));
    assert.ok(previewPlugins.includes('./plugins/withSqlitePreviewEntry.js'));
    assert.ok(devPlugins.includes('./plugins/withSqlitePreviewEntry.js'));
    assert.ok(previewPlugins.includes('./plugins/withStandaloneAutolinking.js'));
    assert.ok(previewPlugins.includes('./plugins/withStandaloneSchemes.js'));
    assert.equal(devPlugins.includes('./plugins/withStandaloneSchemes.js'), false);
    assert.equal(pluginNames(preview).includes('./plugins/withAsyncStorageCapacity.js'), false);
  });

  it('keeps only the development and preview EAS profiles', () => {
    const eas = JSON.parse(readFileSync(join(root, 'eas.json'), 'utf8'));
    assert.deepEqual(Object.keys(eas.build).sort(), ['development', 'preview']);
    assert.equal(eas.build.development.developmentClient, true);
    assert.equal(eas.build.development.env.ANYCHESS_VARIANT, 'development');
    assert.equal(eas.build.development.env.EXPO_PUBLIC_APP_CLIENT, 'dev');
    assert.equal(eas.build.preview.developmentClient, false);
    assert.equal(eas.build.preview.env.ANYCHESS_VARIANT, 'preview');
    assert.equal(eas.build.preview.env.EXPO_PUBLIC_APP_CLIENT, 'preview');
    assert.equal(eas.build.preview.env.EXPO_PUBLIC_SUPABASE_URL, 'https://zqfxnzwtptepulmgpxhb.supabase.co');
    assert.equal(eas.build.preview.env.EXPO_PUBLIC_AUTH_CONFIRM_URL, 'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm');
    assert.equal(eas.build.development.env.EXPO_PUBLIC_SUPABASE_URL, eas.build.preview.env.EXPO_PUBLIC_SUPABASE_URL);
    assert.equal(eas.build.preview.credentialsSource, 'local');
    assert.equal(eas.build.development.credentialsSource, 'local');
    assert.equal(eas.build.development.developmentClient, true);
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.dependencies['expo-updates'], undefined);
    assert.equal(pkg.version, '0.1.0');
  });

  it('attaches a release keystore without replacing the debug key', () => {
    const template = `
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
`;
    const signed = injectReleaseSigning(template, {
      storeFile: '/keys/standalone.jks',
      storePassword: 'store-secret',
      keyAlias: 'anychess-standalone',
      keyPassword: 'key-secret',
    });
    assert.match(signed, /storeFile file\("\/keys\/standalone\.jks"\)/);
    assert.match(signed, /signingConfig signingConfigs\.release/);
    assert.match(signed, /signingConfig signingConfigs\.debug/);
  });

  it('excludes the development client from the standalone Gradle settings', () => {
    const settings = `
extensions.configure(com.facebook.react.ReactSettingsExtension) { ex ->
  ex.autolinkLibrariesFromCommand(expoAutolinking.rnConfigCommand)
}
expoAutolinking.useExpoModules()
`;
    const patched = patchSettingsGradle(settings);
    assert.ok(patched.indexOf('expoAutolinking.exclude') < patched.indexOf('rnConfigCommand'));
    for (const name of DEV_CLIENT_MODULES) {
      assert.match(patched, new RegExp(name));
    }
    const pkg = applyDevClientExclude({ name: 'app', dependencies: { 'expo-speech': '1' } });
    for (const name of DEV_CLIENT_MODULES) {
      assert.ok(pkg.expo.autolinking.exclude.includes(name));
    }
  });

  it('drops the development client schemes from the standalone manifest', () => {
    const manifest = {
      application: [
        {
          activity: [
            {
              'intent-filter': [
                {
                  data: [
                    { $: { 'android:scheme': 'anychess' } },
                    { $: { 'android:scheme': 'exp+mobile' } },
                    { $: { 'android:scheme': 'expo-dev-launcher' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
      queries: [
        {
          intent: [
            {
              data: [{ $: { 'android:scheme': 'https' } }],
            },
          ],
        },
      ],
    };
    stripDevClientSchemes(manifest);
    const schemes = manifest.application[0].activity[0]['intent-filter'][0].data.map(
      (entry) => entry.$['android:scheme'],
    );
    assert.deepEqual(schemes, ['anychess']);
  });

  it('refuses retired Android variants', () => {
    for (const variant of ['stable', 'standalone', 'storagelab', 'rehearsal', 'sqlitepreview', 'unknown']) {
      assert.throws(() => resolveAndroidVariant(variant), /Unknown Android variant/);
    }
  });

  it('locks Metro to Dev and keeps distinct lot 03 remote slots', () => {
    const { lockDevMetroEnv } = require('../devMetroLock.cjs');
    const { remoteForVariant } = require('../remoteVariants.cjs');
    const env = { ANYCHESS_VARIANT: 'development' };
    const locked = lockDevMetroEnv(env, root);
    assert.equal(env.ANYCHESS_VARIANT, 'development');
    assert.equal(env.EXPO_PUBLIC_APP_CLIENT, 'dev');
    assert.equal(locked.metroScheme, 'exp+anychessnextdev');
    assert.throws(() => lockDevMetroEnv({ ANYCHESS_VARIANT: 'preview' }, root), /locked to AnyChess Dev/);
    const devRemote = remoteForVariant('development');
    const previewRemote = remoteForVariant('preview');
    assert.equal(devRemote.package, 'com.anychess.next.dev');
    assert.equal(previewRemote.package, 'com.anychess.next.preview');
    assert.notEqual(devRemote.redirectScheme, previewRemote.redirectScheme);
    assert.notEqual(devRemote.envFile, previewRemote.envFile);
    assert.equal(devRemote.redirectScheme, 'exp+anychessnextdev');
    assert.equal(previewRemote.redirectScheme, 'anychessnextpreview');
  });
});
