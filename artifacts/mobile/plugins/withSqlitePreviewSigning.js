const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');

const FOREIGN_KEYSTORES = [
  'ANYCHESS_PREVIEW_STORE_FILE',
  'ANYCHESS_REHEARSAL_STORE_FILE',
  'ANYCHESS_STORAGELAB_STORE_FILE',
  'ANYCHESS_RELEASE_STORE_FILE',
];

/**
 * SQLite Essai must never reuse Preview, Stable, Lab, or Rehearsal signing material.
 * A dedicated keystore is optional until a later authorized compile. Debug signing
 * remains available for that future experimental APK; this plugin only refuses
 * foreign credentials when the Android Gradle mod runs.
 */
function withSqlitePreviewSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'sqlitepreview') return config;
  return withAppBuildGradle(config, (cfg) => {
    for (const key of FOREIGN_KEYSTORES) {
      if (process.env[key]) {
        throw new Error(`SQLite preview refuses foreign signing variable ${key}`);
      }
    }
    const storeFile = process.env.ANYCHESS_SQLITEPREVIEW_STORE_FILE;
    if (!storeFile) return cfg;
    if (/preview|rehearsal|storagelab|standalone|release/i.test(storeFile)) {
      throw new Error('SQLite preview refuses a historical keystore path');
    }
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withSqlitePreviewSigning,
  'anychess-sqlite-preview-signing',
  '1.0.0',
);
