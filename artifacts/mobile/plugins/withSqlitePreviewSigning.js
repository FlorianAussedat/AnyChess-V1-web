const path = require('node:path');
const fs = require('node:fs');
const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { injectReleaseSigning } = require('./releaseSigning.cjs');

const FOREIGN_KEYSTORES = [
  'ANYCHESS_PREVIEW_STORE_FILE',
  'ANYCHESS_REHEARSAL_STORE_FILE',
  'ANYCHESS_STORAGELAB_STORE_FILE',
  'ANYCHESS_RELEASE_STORE_FILE',
];

const EXPECTED_STORE_BASENAME = 'sqlitepreview-release.keystore';
const EXPECTED_ALIAS = 'anychess-sqlitepreview';

/**
 * SQLite Essai release signing. Never Preview, Stable, Lab, or Rehearsal.
 * Loads credentials from env or gitignored `.signing/sqlitepreview-release.env`.
 * A debug certificate is refused for the experimental APK.
 */
function loadSqlitePreviewSigningEnv(env = process.env) {
  const file = path.join(__dirname, '..', '.signing', 'sqlitepreview-release.env');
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

function assertDedicatedStoreFile(storeFile) {
  const base = path.basename(String(storeFile || ''));
  if (base !== EXPECTED_STORE_BASENAME) {
    throw new Error('SQLite preview requires sqlitepreview-release.keystore');
  }
  if (/(^|[\\/])(preview|rehearsal|storagelab|standalone)([\\/.-]|$)/i.test(storeFile)) {
    throw new Error('SQLite preview refuses a historical keystore path');
  }
}

function withSqlitePreviewSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'sqlitepreview') return config;
  return withAppBuildGradle(config, (cfg) => {
    for (const key of FOREIGN_KEYSTORES) {
      if (process.env[key]) {
        throw new Error(`SQLite preview refuses foreign signing variable ${key}`);
      }
    }
    loadSqlitePreviewSigningEnv();
    const storeFile = process.env.ANYCHESS_SQLITEPREVIEW_STORE_FILE;
    const storePassword = process.env.ANYCHESS_SQLITEPREVIEW_STORE_PASSWORD;
    const keyAlias = process.env.ANYCHESS_SQLITEPREVIEW_KEY_ALIAS;
    const keyPassword = process.env.ANYCHESS_SQLITEPREVIEW_KEY_PASSWORD;
    if (!storeFile || !storePassword || !keyAlias || !keyPassword) {
      throw new Error(
        'SQLite preview release signing requires ANYCHESS_SQLITEPREVIEW_STORE_FILE/PASSWORD/KEY_ALIAS/KEY_PASSWORD',
      );
    }
    if (keyAlias !== EXPECTED_ALIAS) {
      throw new Error('SQLite preview refuses a foreign signing alias');
    }
    assertDedicatedStoreFile(storeFile);
    const absolute = path.isAbsolute(storeFile)
      ? storeFile
      : path.join(__dirname, '..', storeFile);
    if (!fs.existsSync(absolute)) {
      throw new Error(`SQLite preview keystore missing: ${absolute}`);
    }
    cfg.modResults.contents = injectReleaseSigning(cfg.modResults.contents, {
      storeFile: absolute,
      storePassword,
      keyAlias,
      keyPassword,
    });
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withSqlitePreviewSigning,
  'anychess-sqlite-preview-signing',
  '1.1.0',
);
