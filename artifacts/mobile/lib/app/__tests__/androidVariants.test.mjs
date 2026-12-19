import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const {
  STABLE_PACKAGE,
  DEV_PACKAGE,
  STANDALONE_PACKAGE,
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
  const stable = resolveAndroidVariant('stable');
  const standalone = resolveAndroidVariant('standalone');

  it('gives Dev, Stable, and the historical standalone distinct ids', () => {
    assert.equal(dev.expo.android.package, DEV_PACKAGE);
    assert.equal(dev.expo.android.package, 'com.anychess.dev');
    assert.equal(stable.expo.android.package, STABLE_PACKAGE);
    assert.equal(stable.expo.android.package, 'com.anychess.app');
    assert.equal(standalone.expo.android.package, STANDALONE_PACKAGE);
    assert.equal(new Set([dev.expo.android.package, stable.expo.android.package, standalone.expo.android.package]).size, 3);
  });

  it('names the development client AnyChess Dev and Stable AnyChess', () => {
    assert.equal(dev.expo.name, 'AnyChess Dev');
    assert.equal(stable.expo.name, 'AnyChess');
    assert.equal(standalone.expo.name, 'AnyChess');
    assert.equal(dev.expo.android.versionCode, 1);
    assert.equal(stable.expo.android.versionCode, 8);
    assert.equal(standalone.expo.android.versionCode, 2);
    assert.equal(stable.expo.version, '0.0.8');
    assert.equal(stable.expo.scheme, 'mobile');
    assert.equal(dev.expo.slug, 'anychessdev');
    assert.equal(dev.expo.scheme, 'anychessdev');
    assert.equal(pluginNames(stable).includes('expo-dev-client'), false);
    assert.ok(pluginNames(stable).includes('./plugins/withReleaseSigning.js'));
    assert.ok(pluginNames(stable).includes('./plugins/withStandaloneAutolinking.js'));
    assert.equal(dev.expo.version, '0.0.8');
    assert.equal(standalone.expo.version, '0.0.8');
  });

  it('uses a discreet dev launcher and the final icon plus splash for the release', () => {
    assert.equal(dev.expo.icon, './assets/icon/android-dev-icon.png');
    assert.equal(
      dev.expo.android.adaptiveIcon.foregroundImage,
      './assets/icon/android-dev-foreground.png',
    );
    assert.equal(standalone.expo.icon, './assets/images/icon.png');
    assert.equal(standalone.expo.splash.image, './assets/images/icon.png');
    assert.equal(standalone.expo.splash.backgroundColor, '#0B1728');
    assert.equal(
      standalone.expo.android.adaptiveIcon.foregroundImage,
      './assets/icon/android-adaptive-foreground.png',
    );
  });

  it('keeps separate link schemes and does not put account confirmation on either scheme', () => {
    assert.equal(dev.expo.scheme, 'anychessdev');
    assert.equal(stable.expo.scheme, 'mobile');
    assert.equal(standalone.expo.scheme, 'anychess');
    const eas = JSON.parse(readFileSync(join(root, 'eas.json'), 'utf8'));
    assert.equal(eas.build.development.developmentClient, true);
    assert.equal(eas.build.development.distribution, 'internal');
    assert.equal(eas.build.development.android.buildType, 'apk');
    assert.equal(eas.build.standalone.developmentClient, false);
    assert.equal(eas.build.standalone.distribution, 'internal');
    assert.equal(eas.build.standalone.android.buildType, 'apk');
    assert.equal(eas.build.development.channel, 'development');
    assert.equal(eas.build.standalone.channel, 'standalone');
    assert.equal(eas.build.stable.developmentClient, false);
    assert.equal(eas.build.stable.android.buildType, 'apk');
    assert.equal(eas.build.stable.android.gradleCommand, ':app:assembleRelease');
    assert.equal(eas.build.stable.env.ANYCHESS_VARIANT, 'stable');
    assert.equal(eas.build.stable.env.EXPO_PUBLIC_APP_CLIENT, 'app');
    assert.equal(eas.build.development.env.EXPO_PUBLIC_APP_CLIENT, 'dev');
    assert.equal(dev.expo.extra.easUpdateChannel, 'development');
    assert.equal(stable.expo.extra.easUpdateChannel, 'stable');
    assert.equal(standalone.expo.extra.easUpdateChannel, 'standalone');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.dependencies['expo-updates'], undefined);
  });

  it('ships the dev client only in the development binary', () => {
    const devPlugins = pluginNames(dev);
    const releasePlugins = pluginNames(standalone);
    assert.ok(devPlugins.includes('expo-dev-client'));
    assert.equal(releasePlugins.includes('expo-dev-client'), false);
    assert.equal(standalone.expo.autolinking.exclude.includes('expo-dev-client'), true);
    for (const name of DEV_CLIENT_MODULES) {
      assert.ok(standalone.expo.autolinking.exclude.includes(name));
    }
    assert.equal(dev.expo.autolinking, undefined);
    for (const native of [
      './modules/stockfish-uci/app.plugin.js',
      'expo-speech-recognition',
    ]) {
      assert.ok(devPlugins.includes(native));
      assert.ok(releasePlugins.includes(native));
    }
    assert.ok(releasePlugins.includes('./plugins/withReleaseSigning.js'));
    assert.ok(releasePlugins.includes('./plugins/withStandaloneAutolinking.js'));
    assert.ok(releasePlugins.includes('./plugins/withStandaloneSchemes.js'));
    assert.equal(devPlugins.includes('./plugins/withStandaloneSchemes.js'), false);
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
    assert.equal(signed.includes('signingConfig signingConfigs.debug\n'), true);
    const releaseAt = signed.indexOf('buildTypes {');
    assert.equal(
      signed.indexOf('signingConfig signingConfigs.release', releaseAt) >
        signed.indexOf('release {', releaseAt),
      true,
    );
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
    assert.equal(pkg.dependencies['expo-speech'], '1');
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
    assert.equal(
      manifest.queries[0].intent[0].data[0].$['android:scheme'],
      'https',
    );
  });

  it('adds Storage Lab as an isolated offline package beside Preview and Dev', () => {
    const lab = resolveAndroidVariant('storagelab');
    const preview = resolveAndroidVariant('preview');
    assert.equal(lab.expo.android.package, 'com.anychess.storagelab');
    assert.equal(lab.expo.scheme, 'anychessstoragelab');
    assert.equal(lab.expo.android.versionCode, 13);
    assert.equal(preview.expo.android.versionCode, 32);
    assert.equal(preview.expo.version, '0.0.9');
    assert.equal(lab.expo.extra.storageLab, true);
    assert.equal(lab.expo.extra.supabaseDisabled, true);
    assert.ok(pluginNames(lab).includes('./plugins/withStandaloneAutolinking.js'));
    assert.ok(pluginNames(lab).includes('./plugins/withStorageLabSigning.js'));
    assert.ok(pluginNames(lab).includes('./plugins/withStorageLabGitSha.js'));
    assert.ok(pluginNames(lab).includes('./plugins/withStorageLabEntry.js'));
    assert.equal(pluginNames(lab).includes('./plugins/withReleaseSigning.js'), false);
    assert.equal(pluginNames(lab).includes('./plugins/withPreviewSigning.js'), false);
    assert.equal(pluginNames(preview).includes('./plugins/withStorageLabEntry.js'), false);
    assert.equal(pluginNames(stable).includes('./plugins/withStorageLabEntry.js'), false);
    assert.throws(() => resolveAndroidVariant('unknown'), /Unknown Android variant/);
  });

  it('adds product Storage Rehearsal as an isolated package using product entry', () => {
    const rehearsal = resolveAndroidVariant('rehearsal');
    assert.equal(rehearsal.expo.android.package, 'com.anychess.storage.rehearsal');
    assert.equal(rehearsal.expo.name, 'AnyChess Storage Rehearsal');
    assert.equal(rehearsal.expo.version, '0.0.9');
    assert.equal(rehearsal.expo.scheme, 'anychessstoragerehearsal');
    assert.equal(rehearsal.expo.android.versionCode, 11);
    assert.equal(rehearsal.expo.android.allowBackup, false);
    assert.equal(rehearsal.expo.extra.productRehearsal, true);
    assert.equal(rehearsal.expo.extra.supabaseDisabled, true);
    assert.equal(rehearsal.expo.extra.cloudSyncDisabled, true);
    assert.equal(rehearsal.expo.extra.openingsDbName, 'rehearsal-openings.db');
    assert.equal(rehearsal.expo.extra.storageLab, undefined);
    assert.equal(rehearsal.expo.updates?.enabled, false);
    assert.equal(pluginNames(rehearsal).includes('./plugins/withStorageLabEntry.js'), false);
    assert.equal(pluginNames(rehearsal).includes('./plugins/withReleaseSigning.js'), false);
    assert.ok(pluginNames(rehearsal).includes('./plugins/withStandaloneAutolinking.js'));
    assert.ok(pluginNames(rehearsal).includes('./plugins/withRehearsalSigning.js'));
    assert.ok(pluginNames(rehearsal).includes('./plugins/withRehearsalGitSha.js'));
    assert.ok(pluginNames(rehearsal).includes('./plugins/withRehearsalBundleIdentity.js'));
    // Must not perturb distributed versionCodes
    assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 32);
    assert.equal(resolveAndroidVariant('storagelab').expo.android.versionCode, 13);
  });

  it('adds SQLite Essai as an isolated blank-probe package', () => {
    const probe = resolveAndroidVariant('sqlitepreview');
    assert.equal(probe.expo.android.package, 'com.anychess.sqlitepreview');
    assert.equal(probe.expo.name, 'AnyChess SQLite Essai');
    assert.equal(probe.expo.scheme, 'anychesssqlitepreview');
    assert.equal(probe.expo.android.versionCode, 2);
    assert.equal(probe.expo.android.allowBackup, false);
    assert.equal(probe.expo.extra.sqlitePreview, true);
    assert.equal(probe.expo.extra.supabaseDisabled, true);
    assert.equal(pluginNames(probe).includes('./plugins/withSqlitePreviewEntry.js'), true);
    assert.equal(pluginNames(probe).includes('./plugins/withSqlitePreviewSigning.js'), true);
    assert.equal(pluginNames(probe).includes('./plugins/withSqlitePreviewBundleIdentity.js'), true);
    assert.equal(pluginNames(probe).includes('./plugins/withReleaseSigning.js'), false);
    assert.equal(pluginNames(probe).includes('./plugins/withPreviewSigning.js'), false);
    assert.equal(pluginNames(probe).includes('./plugins/withRehearsalSigning.js'), false);
    assert.equal(pluginNames(probe).includes('./plugins/withAsyncStorageCapacity.js'), false);
    assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 32);
    assert.equal(resolveAndroidVariant('rehearsal').expo.android.package, 'com.anychess.storage.rehearsal');
  });
});
