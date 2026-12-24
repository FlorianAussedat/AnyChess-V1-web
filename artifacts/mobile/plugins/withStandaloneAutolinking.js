const { withSettingsGradle, createRunOncePlugin } = require('expo/config-plugins');
const { patchSettingsGradle } = require('./standaloneAutolinking.cjs');

/**
 * Preview must not link the Metro development client.
 * Exclusion stays in the generated Gradle settings and in the Preview Expo
 * config. The shared package.json is left untouched so Dev can autolink.
 */
function withStandaloneAutolinking(config) {
  if (process.env.ANYCHESS_VARIANT !== 'preview') {
    return config;
  }
  return withSettingsGradle(config, (cfg) => {
    cfg.modResults.contents = patchSettingsGradle(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withStandaloneAutolinking,
  'anychess-standalone-autolinking',
  '1.1.0',
);
