const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { injectPreviewSigningGuard } = require('./previewSigning.cjs');

/**
 * Preview release signing is injected only by EAS from credentials.json.
 * This plugin keeps the dedicated certificate guard and never writes passwords
 * into Gradle. Historical EAS Preview credentials remain refused by the guard.
 */
function withPreviewSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'preview') return config;
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = injectPreviewSigningGuard(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = createRunOncePlugin(withPreviewSigning, 'anychess-preview-signing', '3.0.0');
