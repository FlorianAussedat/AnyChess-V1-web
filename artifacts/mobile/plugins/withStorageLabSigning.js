const path = require('node:path');
const fs = require('node:fs');
const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { injectReleaseSigning } = require('./releaseSigning.cjs');

/**
 * Independent Storage Lab release signing — never Preview/Stable keystores.
 * Loads credentials from env or gitignored `.signing/storagelab-release.env`.
 */
function loadStorageLabSigningEnv(env = process.env) {
  const file = path.join(__dirname, '..', '.signing', 'storagelab-release.env');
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

function withStorageLabSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'storagelab') return config;
  loadStorageLabSigningEnv();
  const storeFile = process.env.ANYCHESS_STORAGELAB_STORE_FILE;
  const storePassword = process.env.ANYCHESS_STORAGELAB_STORE_PASSWORD;
  const keyAlias = process.env.ANYCHESS_STORAGELAB_KEY_ALIAS;
  const keyPassword = process.env.ANYCHESS_STORAGELAB_KEY_PASSWORD;
  if (!storeFile || !storePassword || !keyAlias || !keyPassword) {
    throw new Error(
      'Storage Lab release signing requires ANYCHESS_STORAGELAB_STORE_FILE/PASSWORD/KEY_ALIAS/KEY_PASSWORD',
    );
  }
  const absolute = path.isAbsolute(storeFile)
    ? storeFile
    : path.join(__dirname, '..', storeFile);
  if (!fs.existsSync(absolute)) {
    throw new Error(`Storage Lab keystore missing: ${absolute}`);
  }
  const signing = {
    storeFile: absolute,
    storePassword,
    keyAlias,
    keyPassword,
  };
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = injectReleaseSigning(cfg.modResults.contents, signing);
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withStorageLabSigning,
  'anychess-storage-lab-signing',
  '1.0.0',
);
