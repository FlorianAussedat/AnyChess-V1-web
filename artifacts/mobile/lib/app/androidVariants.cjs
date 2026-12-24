/**
 * AnyChess 0.1.0 ships two Android variants only:
 * Preview (`com.anychess.next.preview`) and Dev (`com.anychess.next.dev`).
 * Historical packages stay exported so tests can refuse them.
 */
const fs = require('fs');
const path = require('path');
const { expo: base } = require('../../app.json');
const {
  APP_VERSION,
  HISTORICAL,
  DEV_CLIENT_MODULES,
  PREVIEW,
  DEV,
  SQLITE,
  identityForVariant,
} = require('./androidIdentity.cjs');

const STABLE_PACKAGE = HISTORICAL.stablePackage;
const DEV_PACKAGE = DEV.package;
const PREVIEW_PACKAGE = PREVIEW.package;
const STORAGE_LAB_PACKAGE = HISTORICAL.storageLabPackage;
const REHEARSAL_PACKAGE = HISTORICAL.rehearsalPackage;
const SQLITE_PREVIEW_PACKAGE = HISTORICAL.sqlitePreviewPackage;
const STANDALONE_PACKAGE = HISTORICAL.standalonePackage;
const PREVIEW_EAS_OWNER = 'anychess';
const PREVIEW_EAS_PROJECT_ID = 'f42b44f4-73ce-4752-82d9-38d12f094d55';
/** Included in the EAS project archive (NOT gitignored). Written by Preview GHA. */
const PREVIEW_APP_GIT_SHA_FILE = path.join(__dirname, '../../ci/preview-app-git-sha.txt');
/** Legacy path — was gitignored, so EAS local dropped it and the worker fell back to GITHUB_SHA. */
const LEGACY_CI_GIT_SHA_FILE = path.join(__dirname, 'ci-git-sha.txt');
const FULL_GIT_SHA = /^[0-9a-f]{40}$/i;

function pluginName(plugin) {
  return Array.isArray(plugin) ? plugin[0] : plugin;
}

function withoutDevClient(plugins) {
  return plugins.filter((plugin) => pluginName(plugin) !== 'expo-dev-client');
}

function readGitShaFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const value = fs.readFileSync(filePath, 'utf8').trim();
    if (FULL_GIT_SHA.test(value) || value === 'local') return value;
  } catch {
    // ignore unreadable override file
  }
  return null;
}

/**
 * Full SHA for Preview provenance. Prefer archive-included file + dedicated env
 * (reach the real EAS worker). Do not rely on mutating GITHUB_SHA in the outer shell.
 * A committed placeholder of "local" must not override real CI/EAS env SHAs.
 */
function resolveGitSha(env = process.env) {
  const fromArchiveFile = readGitShaFile(PREVIEW_APP_GIT_SHA_FILE);
  if (fromArchiveFile && FULL_GIT_SHA.test(fromArchiveFile)) return fromArchiveFile;
  const dedicated = String(env.ANYCHESS_PREVIEW_APP_GIT_SHA || '').trim();
  if (FULL_GIT_SHA.test(dedicated)) return dedicated;
  const easHash = String(env.EAS_BUILD_GIT_COMMIT_HASH || '').trim();
  if (FULL_GIT_SHA.test(easHash)) return easHash;
  const github = String(env.GITHUB_SHA || '').trim();
  if (FULL_GIT_SHA.test(github)) return github;
  if (fromArchiveFile === 'local' || dedicated === 'local' || easHash === 'local') return 'local';
  return 'local';
}

function resolveAndroidVariant(variant, env = process.env) {
  const identity = identityForVariant(variant);
  const development = variant === 'development';
  const preview = variant === 'preview';
  const projectId = preview ? (env.ANYCHESS_PREVIEW_EAS_PROJECT_ID?.trim() || PREVIEW_EAS_PROJECT_ID) : undefined;
  const owner = preview ? (env.ANYCHESS_PREVIEW_EAS_OWNER?.trim() || PREVIEW_EAS_OWNER) : undefined;
  if (preview && projectId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new Error('Invalid ANYCHESS_PREVIEW_EAS_PROJECT_ID');
  }
  const plugins = development ? base.plugins : withoutDevClient(base.plugins);
  const gitSha = resolveGitSha(env);
  const sqlitePlugins = [
    './plugins/withSqlitePreviewGitSha.js',
    './plugins/withSqlitePreviewBundleIdentity.js',
    './plugins/withSqlitePreviewEntry.js',
    './plugins/withSqlitePreviewBackup.js',
  ];
  return {
    expo: {
      ...base,
      version: APP_VERSION,
      name: identity.name,
      ...(preview && owner ? { owner } : {}),
      slug: identity.slug,
      scheme: identity.scheme,
      icon: development ? './assets/icon/android-dev-icon.png' : './assets/icon/android-sqlitepreview-icon.png',
      splash: base.splash,
      updates: { enabled: false },
      android: {
        ...base.android,
        package: identity.package,
        versionCode: identity.versionCode,
        allowBackup: false,
        adaptiveIcon: {
          ...base.android.adaptiveIcon,
          foregroundImage: development
            ? './assets/icon/android-dev-foreground.png'
            : './assets/icon/android-sqlitepreview-foreground.png',
        },
      },
      plugins: development
        ? [...plugins, ...sqlitePlugins, './plugins/withNextDevSigning.js']
        : [
            ...plugins,
            ...sqlitePlugins,
            './plugins/withStandaloneAutolinking.js',
            './plugins/withPreviewSigning.js',
            './plugins/withStandaloneSchemes.js',
          ],
      // Dev must keep the development client. Preview excludes it only here,
      // never through the shared package.json.
      autolinking: development ? { exclude: [] } : { exclude: [...DEV_CLIENT_MODULES] },
      extra: {
        ...(base.extra || {}),
        ...(preview && projectId ? { eas: { projectId } } : {}),
        anychessVariant: variant,
        gitSha,
        sqlitePreview: true,
        supabaseDisabled: false,
        cloudSyncDisabled: true,
        asyncStorageDisabled: true,
        openingsDbName: SQLITE.openingsDbName,
        dataSpace: identity.dataSpace,
        router: { root: SQLITE.routerRoot },
        authScheme: identity.scheme,
        metroScheme: development ? DEV.metroScheme : identity.scheme,
      },
    },
  };
}

module.exports = {
  APP_VERSION,
  STABLE_PACKAGE,
  DEV_PACKAGE,
  PREVIEW_PACKAGE,
  STORAGE_LAB_PACKAGE,
  REHEARSAL_PACKAGE,
  SQLITE_PREVIEW_PACKAGE,
  STANDALONE_PACKAGE,
  DEV_CLIENT_MODULES,
  PREVIEW_APP_GIT_SHA_FILE,
  LEGACY_CI_GIT_SHA_FILE,
  CI_GIT_SHA_FILE: PREVIEW_APP_GIT_SHA_FILE,
  resolveGitSha,
  resolveAndroidVariant,
};
