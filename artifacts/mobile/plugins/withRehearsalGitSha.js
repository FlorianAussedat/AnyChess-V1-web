const { withDangerousMod, createRunOncePlugin } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Bake product-rehearsal gitSha into Android assets (same pattern as Storage Lab).
 */
function withRehearsalGitSha(config) {
  if (
    process.env.ANYCHESS_VARIANT !== 'rehearsal' &&
    config?.extra?.anychessVariant !== 'rehearsal'
  ) {
    return config;
  }
  const gitSha = String(config.extra?.gitSha || process.env.EAS_BUILD_GIT_COMMIT_HASH || 'local');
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

module.exports = createRunOncePlugin(
  withRehearsalGitSha,
  'anychess-product-rehearsal-git-sha',
  '1.0.0',
);
