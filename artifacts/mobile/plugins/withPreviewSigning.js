const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { injectPreviewSigningGuard } = require('./previewSigning.cjs');
const { injectDedicatedSigning, readDedicatedSigning } = require('./nextVariantSigning.cjs');

/** Preview uses its dedicated 0.1.0 keystore. Historical EAS Preview credentials are refused. */
function withPreviewSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'preview') return config;
  return withAppBuildGradle(config, (cfg) => {
    const signing = readDedicatedSigning('preview');
    if (signing) {
      cfg.modResults.contents = injectDedicatedSigning(cfg.modResults.contents, signing, { signDebug: false });
    }
    cfg.modResults.contents = injectPreviewSigningGuard(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = createRunOncePlugin(withPreviewSigning, 'anychess-preview-signing', '2.0.0');
