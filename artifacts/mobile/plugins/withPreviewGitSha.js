const { withDangerousMod, createRunOncePlugin } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Bake Preview provenance gitSha into a plain Android asset during prebuild.
 * Survives expo-constants createExpoConfig / Gradle build-cache quirks that can
 * leave a stale or env-filtered assets/app.config in the APK.
 */
function withPreviewGitSha(config) {
  if (process.env.ANYCHESS_VARIANT !== 'preview' && config?.extra?.anychessVariant !== 'preview') {
    return config;
  }
  const gitSha = String(config.extra?.gitSha || 'local');
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const assetsDir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.writeFileSync(path.join(assetsDir, 'anychess-git-sha.txt'), `${gitSha}\n`, 'utf8');
      return cfg;
    },
  ]);
}

module.exports = createRunOncePlugin(withPreviewGitSha, 'anychess-preview-git-sha', '1.0.0');
