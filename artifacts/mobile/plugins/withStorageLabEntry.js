const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');

const LAB_ENTRY =
  'entryFile = file("../../storageLab/entry.js") // AnyChess Storage Lab exclusive entry';

/**
 * Replace Expo's resolveAppEntry entryFile with storageLab/entry.js so the
 * Hermes bundle never loads expo-router/entry → app/_layout product bootstrap.
 * Must REPLACE the existing assignment (injecting above it is overwritten).
 */
function withStorageLabEntry(config) {
  if (process.env.ANYCHESS_VARIANT !== 'storagelab') return config;
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    // Drop any previous lab pin so replace is idempotent across prebuilds.
    contents = contents.replace(
      /^\s*entryFile\s*=\s*file\("\.\.\/\.\.\/storageLab\/entry\.js"\)[^\n]*\n/gm,
      '',
    );
    const resolvePattern =
      /entryFile\s*=\s*file\(\["node",\s*"-e",\s*"require\('expo\/scripts\/resolveAppEntry'\)"[^\]]*\]\.execute\([^)]*\)\.text\.trim\(\)\)/;
    if (!resolvePattern.test(contents)) {
      throw new Error(
        'withStorageLabEntry: Expo resolveAppEntry entryFile assignment not found in app/build.gradle',
      );
    }
    contents = contents.replace(resolvePattern, LAB_ENTRY);
    const reactBlock = contents.includes('react {')
      ? contents.slice(contents.indexOf('react {'), contents.indexOf('autolinkLibrariesWithApp'))
      : contents;
    const entryLines = reactBlock.split('\n').filter((l) => /^\s*entryFile\s*=/.test(l));
    if (entryLines.length !== 1 || !entryLines[0].includes('storageLab/entry.js')) {
      throw new Error(
        `withStorageLabEntry: expected a single lab entryFile, got: ${entryLines.join(' | ')}`,
      );
    }
    if (/resolveAppEntry/.test(reactBlock)) {
      throw new Error('withStorageLabEntry: resolveAppEntry still referenced in react block');
    }
    cfg.modResults.contents = contents;
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withStorageLabEntry,
  'anychess-storage-lab-entry',
  '1.0.0',
);
