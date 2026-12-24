const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');
const { DEV } = require('../lib/app/androidIdentity.cjs');
const {
  injectDedicatedSigning,
  readDedicatedSigning,
  signingGuardSnippet,
  expectedCertSha256,
} = require('./nextVariantSigning.cjs');

/**
 * AnyChess Dev uses a dedicated keystore. The historical Expo debug certificate
 * is not required and is refused once native signing is evaluated.
 */
function withNextDevSigning(config) {
  if (process.env.ANYCHESS_VARIANT !== 'development') return config;
  return withAppBuildGradle(config, (cfg) => {
    const signing = readDedicatedSigning('development');
    if (signing) {
      cfg.modResults.contents = injectDedicatedSigning(cfg.modResults.contents, signing, { signDebug: true });
    }
    if (!cfg.modResults.contents.includes("tasks.register('verifyNextDevSigning')")) {
      cfg.modResults.contents += `\n${signingGuardSnippet(DEV, expectedCertSha256('development'))}`;
    }
    return cfg;
  });
}

module.exports = createRunOncePlugin(withNextDevSigning, 'anychess-next-dev-signing', '1.0.0');
