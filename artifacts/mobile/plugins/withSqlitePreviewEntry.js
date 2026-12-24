const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');

const PREVIEW_ENTRY =
  'entryFile = file("../../sqlitePreview/entry.js") // AnyChess SQLite Essai exclusive entry';

/**
 * Pin the Hermes bundle to sqlitePreview/entry.js so the probe never loads
 * expo-router/entry or the historical product bootstrap.
 */
function withSqlitePreviewEntry(config) {
  const { isSqliteProductVariant } = require('./sqliteProductVariant.cjs');
  if (!isSqliteProductVariant()) return config;
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    contents = contents.replace(
      /^\s*entryFile\s*=\s*file\("\.\.\/\.\.\/sqlitePreview\/entry\.js"\)[^\n]*\n/gm,
      '',
    );
    const resolvePattern =
      /entryFile\s*=\s*file\(\["node",\s*"-e",\s*"require\('expo\/scripts\/resolveAppEntry'\)"[^\]]*\]\.execute\([^)]*\)\.text\.trim\(\)\)/;
    if (!resolvePattern.test(contents)) {
      throw new Error(
        'withSqlitePreviewEntry: Expo resolveAppEntry entryFile assignment not found in app/build.gradle',
      );
    }
    contents = contents.replace(resolvePattern, PREVIEW_ENTRY);
    const reactBlock = contents.includes('react {')
      ? contents.slice(contents.indexOf('react {'), contents.indexOf('autolinkLibrariesWithApp'))
      : contents;
    const entryLines = reactBlock.split('\n').filter((l) => /^\s*entryFile\s*=/.test(l));
    if (entryLines.length !== 1 || !entryLines[0].includes('sqlitePreview/entry.js')) {
      throw new Error(
        `withSqlitePreviewEntry: expected a single sqlite preview entryFile, got: ${entryLines.join(' | ')}`,
      );
    }
    if (/resolveAppEntry/.test(reactBlock)) {
      throw new Error('withSqlitePreviewEntry: resolveAppEntry still referenced in react block');
    }
    cfg.modResults.contents = contents;
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withSqlitePreviewEntry,
  'anychess-sqlite-preview-entry',
  '1.0.0',
);
