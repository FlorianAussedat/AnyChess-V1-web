const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');

/**
 * Pin the Android release/debug JS entry to storageLab/entry.js so the Hermes
 * bundle never loads expo-router/entry → app/_layout product bootstrap.
 * Does not mutate package.json (Stable/Preview keep expo-router/entry).
 */
function withStorageLabEntry(config) {
  if (process.env.ANYCHESS_VARIANT !== 'storagelab') return config;
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (contents.includes('storageLab/entry.js')) {
      return cfg;
    }
    // Expo RN gradle template includes a react { } block.
    if (!/react\s*\{/.test(contents)) {
      throw new Error('withStorageLabEntry: react { } block not found in app/build.gradle');
    }
    contents = contents.replace(
      /react\s*\{/,
      `react {
        // AnyChess Storage Lab — exclusive entry (no product _layout / migrations).
        entryFile = file("../../storageLab/entry.js")`,
    );
    if (!contents.includes('storageLab/entry.js')) {
      throw new Error('withStorageLabEntry: failed to inject entryFile');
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
