const path = require('node:path');
const fs = require('node:fs');
const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { injectReleaseSigning } = require('./releaseSigning.cjs');

/**
 * Independent product-rehearsal release signing — never Preview/Stable/Lab keystores.
 * Loads credentials from env or gitignored `.signing/rehearsal-release.env`.
 * Credential errors throw only when the Android Gradle mod runs (not during JS export).
 */
function loadRehearsalSigningEnv(env = process.env) {
  const file = path.join(__dirname, '..', '.signing', 'rehearsal-release.env');
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match || env[match[1]]) continue;
    env[match[1]] = match[2];
  }
  return env;
}

function withRehearsalSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'rehearsal') return config;
  return withAppBuildGradle(config, (cfg) => {
    loadRehearsalSigningEnv();
    const storeFile = process.env.ANYCHESS_REHEARSAL_STORE_FILE;
    const storePassword = process.env.ANYCHESS_REHEARSAL_STORE_PASSWORD;
    const keyAlias = process.env.ANYCHESS_REHEARSAL_KEY_ALIAS;
    const keyPassword = process.env.ANYCHESS_REHEARSAL_KEY_PASSWORD;
    if (!storeFile || !storePassword || !keyAlias || !keyPassword) {
      throw new Error(
        'Rehearsal release signing requires ANYCHESS_REHEARSAL_STORE_FILE/PASSWORD/KEY_ALIAS/KEY_PASSWORD',
      );
    }
    const absolute = path.isAbsolute(storeFile)
      ? storeFile
      : path.join(__dirname, '..', storeFile);
    if (!fs.existsSync(absolute)) {
      throw new Error(`Rehearsal keystore missing: ${absolute}`);
    }
    let gradle = injectReleaseSigning(cfg.modResults.contents, {
      storeFile: absolute,
      storePassword,
      keyAlias,
      keyPassword,
    });
    // Emulator CI only: debuggable release so adb run-as can pull create-phase
    // .anychess evidence. Pixel delivery builds must omit REHEARSAL_CI_DEBUGGABLE.
    if (process.env.REHEARSAL_CI_DEBUGGABLE === '1') {
      const marker = 'signingConfig signingConfigs.release';
      const at = gradle.indexOf(marker);
      if (at < 0) {
        throw new Error('rehearsal CI debuggable: release signingConfig marker missing');
      }
      if (!gradle.includes('debuggable true')) {
        gradle =
          gradle.slice(0, at + marker.length) +
          '\n            debuggable true' +
          gradle.slice(at + marker.length);
      }
      console.log('[anychess] rehearsal CI debuggable release (run-as evidence)');
    }
    cfg.modResults.contents = gradle;
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withRehearsalSigning,
  'anychess-product-rehearsal-signing',
  '1.0.0',
);
