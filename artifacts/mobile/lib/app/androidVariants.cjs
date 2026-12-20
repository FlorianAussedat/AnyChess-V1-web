/**
 * Dev, Preview and Stable, plus the historical standalone package.
 *
 * Stable is com.anychess.app. It embeds the JavaScript bundle and is signed
 * with the private release keystore outside the generated android/ tree.
 * A debug certificate is refused for this variant.
 *
 * AnyChess Dev is com.anychess.dev. It keeps the Expo development client and
 * its own scheme, so it can be installed beside Stable without sharing storage.
 *
 * com.anychess.standalone stays in the source so a build cannot retarget it by
 * accident. Its original keystore is still required and is not replaced here.
 */
const fs = require('fs');
const path = require('path');
const { expo: base } = require('../../app.json');

const STABLE_PACKAGE = 'com.anychess.app';
const DEV_PACKAGE = 'com.anychess.dev';
const PREVIEW_PACKAGE = 'com.anychess.preview';
const STORAGE_LAB_PACKAGE = 'com.anychess.storagelab';
/** Isolated product-path recipe — never shares storage with Stable/Preview/Lab. */
const REHEARSAL_PACKAGE = 'com.anychess.storage.rehearsal';
/** Isolated blank SQLite probe — never Preview, Lab, or Rehearsal. */
const SQLITE_PREVIEW_PACKAGE = 'com.anychess.sqlitepreview';
const PREVIEW_EAS_OWNER = 'anychess';
const PREVIEW_EAS_PROJECT_ID = 'f42b44f4-73ce-4752-82d9-38d12f094d55';
const STANDALONE_PACKAGE = 'com.anychess.standalone';
const DEV_CLIENT_MODULES = [
  'expo-dev-client',
  'expo-dev-launcher',
  'expo-dev-menu',
  'expo-dev-menu-interface',
];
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
  // Last resort only — GHA workflow tip must not win when an app override exists.
  const github = String(env.GITHUB_SHA || '').trim();
  if (FULL_GIT_SHA.test(github)) return github;
  if (fromArchiveFile === 'local' || dedicated === 'local' || easHash === 'local') return 'local';
  return 'local';
}

function resolveAndroidVariant(variant, env = process.env) {
  if (
    variant !== 'development' &&
    variant !== 'stable' &&
    variant !== 'standalone' &&
    variant !== 'preview' &&
    variant !== 'storagelab' &&
    variant !== 'rehearsal' &&
    variant !== 'sqlitepreview'
  ) {
    throw new Error(`Unknown Android variant: ${variant}`);
  }
  const development = variant === 'development';
  const stable = variant === 'stable';
  const preview = variant === 'preview';
  const storagelab = variant === 'storagelab';
  const rehearsal = variant === 'rehearsal';
  const sqlitepreview = variant === 'sqlitepreview';
  const projectId = preview ? (env.ANYCHESS_PREVIEW_EAS_PROJECT_ID?.trim() || PREVIEW_EAS_PROJECT_ID) : undefined;
  const owner = preview ? (env.ANYCHESS_PREVIEW_EAS_OWNER?.trim() || PREVIEW_EAS_OWNER) : undefined;
  if (preview && projectId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new Error('Invalid ANYCHESS_PREVIEW_EAS_PROJECT_ID');
  }
  const plugins = development ? base.plugins : withoutDevClient(base.plugins);
  const gitSha = resolveGitSha(env);
  const packageName = development
    ? DEV_PACKAGE
    : preview
      ? PREVIEW_PACKAGE
      : storagelab
        ? STORAGE_LAB_PACKAGE
        : rehearsal
          ? REHEARSAL_PACKAGE
          : sqlitepreview
            ? SQLITE_PREVIEW_PACKAGE
            : stable
              ? STABLE_PACKAGE
              : STANDALONE_PACKAGE;
  // Storage Lab: vc1=1 … vc13=13 — same package/signature, monotonic versionCode.
  // Rehearsal is an independent package; versionCode starts at 1 and never bumps Stable/Preview/Lab.
  // vc11: recover vc10 restore_pending, honest restore copy, identity independent of storage.
  const versionCode = development
    ? 1
    : preview
      ? 32
      : storagelab
        ? 13
        : rehearsal
          ? 11
          : sqlitepreview
            ? 6
            : stable
              ? 8
              : 2;
  const isolatedIcon = development || storagelab || rehearsal;
  return {
    expo: {
      ...base,
      // Rehearsal and Preview candidate ship as 0.0.9; Stable / Dev / Lab keep base.version.
      version: rehearsal || preview || sqlitepreview ? '0.0.9' : base.version,
      name: development
        ? 'AnyChess Dev'
        : preview
          ? 'AnyChess Preview'
          : storagelab
            ? 'AnyChess Storage Lab'
            : rehearsal
              ? 'AnyChess Storage Rehearsal'
              : sqlitepreview
                ? 'AnyChess SQLite Essai'
                : 'AnyChess',
      ...(preview && owner ? { owner } : {}),
      slug: development
        ? 'anychessdev'
        : preview
          ? 'anychess'
          : storagelab
            ? 'anychessstoragelab'
            : rehearsal
              ? 'anychessstoragerehearsal'
              : sqlitepreview
                ? 'anychesssqlitepreview'
                : base.slug,
      scheme: development
        ? 'anychessdev'
        : preview
          ? 'anychesspreview'
          : storagelab
            ? 'anychessstoragelab'
            : rehearsal
              ? 'anychessstoragerehearsal'
              : sqlitepreview
                ? 'anychesssqlitepreview'
                : stable
                  ? 'mobile'
                  : 'anychess',
      icon: sqlitepreview
        ? './assets/icon/android-sqlitepreview-icon.png'
        : isolatedIcon
          ? './assets/icon/android-dev-icon.png'
          : base.icon,
      splash: base.splash,
      ...((preview || storagelab || rehearsal || sqlitepreview) ? { updates: { enabled: false } } : {}),
      android: {
        ...base.android,
        package: packageName,
        // Preview candidate is versionCode 32 so it can overlay the installed vc31.
        // Storage Lab / rehearsal are independent packages; their versionCodes never touch app/preview/dev.
        versionCode,
        ...(rehearsal || sqlitepreview
          ? {
              // No cloud/auto backup of the isolated sandbox onto Google/device transfer.
              allowBackup: false,
            }
          : {}),
        adaptiveIcon: {
          ...base.android.adaptiveIcon,
          foregroundImage: sqlitepreview
            ? './assets/icon/android-sqlitepreview-foreground.png'
            : isolatedIcon
              ? './assets/icon/android-dev-foreground.png'
              : base.android.adaptiveIcon.foregroundImage,
        },
      },
      plugins: development
        ? [...plugins, './plugins/withAsyncStorageCapacity.js']
        : storagelab
          ? [
              ...plugins,
              './plugins/withAsyncStorageCapacity.js',
              './plugins/withStorageLabGitSha.js',
              './plugins/withStorageLabEntry.js',
              './plugins/withStandaloneAutolinking.js',
              './plugins/withStorageLabSigning.js',
              './plugins/withStandaloneSchemes.js',
            ]
          : rehearsal
            ? [
                // Product entry (not Storage Lab). Dedicated rehearsal signing for in-place vc bumps.
                ...plugins,
                './plugins/withAsyncStorageCapacity.js',
                './plugins/withRehearsalGitSha.js',
                './plugins/withRehearsalBundleIdentity.js',
                './plugins/withStandaloneAutolinking.js',
                './plugins/withRehearsalSigning.js',
                './plugins/withStandaloneSchemes.js',
              ]
            : sqlitepreview
              ? [
                  ...plugins,
                  './plugins/withSqlitePreviewGitSha.js',
                  './plugins/withSqlitePreviewBundleIdentity.js',
                  './plugins/withSqlitePreviewEntry.js',
                  './plugins/withSqlitePreviewBackup.js',
                  './plugins/withStandaloneAutolinking.js',
                  './plugins/withSqlitePreviewSigning.js',
                  './plugins/withStandaloneSchemes.js',
                ]
              : [
                ...plugins,
                ...(preview
                  ? [
                      './plugins/withAsyncStorageCapacity.js',
                      './plugins/withPreviewGitSha.js',
                    ]
                  : []),
                './plugins/withStandaloneAutolinking.js',
                preview ? './plugins/withPreviewSigning.js' : './plugins/withReleaseSigning.js',
                './plugins/withStandaloneSchemes.js',
              ],
      autolinking: development ? undefined : { exclude: [...DEV_CLIENT_MODULES] },
      extra: {
        ...(base.extra || {}),
        ...(preview && projectId ? { eas: { projectId } } : {}),
        anychessVariant: variant,
        gitSha,
        ...(preview || storagelab || rehearsal || sqlitepreview ? {} : { easUpdateChannel: variant }),
        ...(storagelab
          ? {
              storageLab: true,
              supabaseDisabled: true,
              cloudSyncDisabled: true,
            }
          : {}),
        ...(rehearsal
          ? {
              productRehearsal: true,
              supabaseDisabled: true,
              cloudSyncDisabled: true,
              openingsDbName: 'rehearsal-openings.db',
              scoreDbPrefix: 'rehearsal-score-',
              rehearsalDataDir: 'anychess-rehearsal',
              rehearsalKvPrefix: 'anychess.rehearsal.',
            }
          : {}),
        ...(sqlitepreview
          ? {
              sqlitePreview: true,
              supabaseDisabled: true,
              cloudSyncDisabled: true,
              asyncStorageDisabled: true,
              openingsDbName: 'sqlitepreview-guest.db',
              router: { root: 'sqlitePreview/app' },
            }
          : {}),
      },
    },
  };
}

module.exports = {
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
  /** @deprecated Use PREVIEW_APP_GIT_SHA_FILE — kept for older test imports. */
  CI_GIT_SHA_FILE: PREVIEW_APP_GIT_SHA_FILE,
  resolveGitSha,
  resolveAndroidVariant,
};
