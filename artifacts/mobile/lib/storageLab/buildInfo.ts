import Constants from 'expo-constants';

/**
 * Git SHA baked into the build via androidVariants / withStorageLabGitSha.
 * Never invent a SHA — return null when unavailable.
 */
export function readStorageLabGitSha(): string | null {
  const extra = Constants.expoConfig?.extra as { gitSha?: string } | undefined;
  const fromExtra = typeof extra?.gitSha === 'string' ? extra.gitSha.trim() : '';
  if (fromExtra && fromExtra !== 'local') return fromExtra;
  const fromEnv = String(process.env.EAS_BUILD_GIT_COMMIT_HASH ?? '').trim();
  if (fromEnv) return fromEnv;
  if (fromExtra === 'local') return 'local';
  return null;
}

export function readStorageLabPackage(): string {
  return Constants.expoConfig?.android?.package ?? 'com.anychess.storagelab';
}

export function readStorageLabVersionCode(): number | null {
  const vc = Constants.expoConfig?.android?.versionCode;
  return typeof vc === 'number' ? vc : null;
}
