/**
 * Pixel recette provenance. Distinguishes the installed native APK from the
 * JavaScript bundle actually loaded, including Expo Updates origin.
 *
 * Never invent a SHA. Missing native reads stay null / 'unavailable'.
 */
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import { requireOptionalNativeModule } from 'expo';
import {
  classifyBundleOrigin,
  identityHasMismatch,
  normalizeIdentityToken,
  parseNativeVersionCode,
  type RehearsalBundleOrigin,
} from './rehearsalBuildIdentityCore.ts';

export type { RehearsalBundleOrigin };
export {
  classifyBundleOrigin,
  formatIdentityValue,
  identityHasMismatch,
  parseNativeVersionCode,
} from './rehearsalBuildIdentityCore.ts';

export type RehearsalBuildIdentity = {
  nativeVersionCode: number | null;
  nativeGitSha: string | null;
  jsGitSha: string | null;
  jsBundleSha256Packed: string | null;
  jsBundleSha256Executed: string | null;
  bundleOrigin: RehearsalBundleOrigin;
  bundleOriginDetail: string;
  updatesEnabled: boolean | null;
  isEmbeddedLaunch: boolean | null;
  updateId: string | null;
  identityMismatch: boolean;
};

type ExpoUpdatesNative = {
  isEmbeddedLaunch?: boolean;
  isEnabled?: boolean;
  updateId?: string | null;
};

type AssetReader = (name: string) => Promise<string | null>;

const FULL_GIT_SHA = /^[0-9a-f]{40}$/i;
const FILE_SHA256 = /^[0-9a-f]{64}$/i;

async function defaultReadAndroidAsset(name: string): Promise<string | null> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const text = await FileSystem.readAsStringAsync(`file:///android_asset/${name}`);
    const trimmed = String(text ?? '').trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

export async function readRehearsalBuildIdentity(options?: {
  readAsset?: AssetReader;
  updates?: ExpoUpdatesNative | null;
  dev?: boolean;
}): Promise<RehearsalBuildIdentity> {
  const readAsset = options?.readAsset ?? defaultReadAndroidAsset;
  const extra = (Constants.expoConfig?.extra ?? {}) as { gitSha?: string };
  const jsGitSha = normalizeIdentityToken(extra.gitSha);

  const nativeGitRaw = normalizeIdentityToken(await readAsset('anychess-git-sha.txt'));
  const nativeGitSha =
    nativeGitRaw && (FULL_GIT_SHA.test(nativeGitRaw) || nativeGitRaw === 'local')
      ? nativeGitRaw
      : nativeGitRaw;

  const packedRaw = normalizeIdentityToken(await readAsset('anychess-js-bundle-sha256.txt'));
  const jsBundleSha256Packed = packedRaw && FILE_SHA256.test(packedRaw) ? packedRaw : packedRaw;

  const nativeVersionCode = parseNativeVersionCode(Application.nativeBuildVersion);
  const configVersionCode =
    typeof Constants.expoConfig?.android?.versionCode === 'number'
      ? Constants.expoConfig.android.versionCode
      : null;

  const updates =
    options && 'updates' in options
      ? options.updates ?? null
      : requireOptionalNativeModule<ExpoUpdatesNative>('ExpoUpdates');
  const updatesPresent = updates != null;
  const isEmbeddedLaunch =
    typeof updates?.isEmbeddedLaunch === 'boolean' ? updates.isEmbeddedLaunch : null;
  const updateId =
    typeof updates?.updateId === 'string' && updates.updateId.trim()
      ? updates.updateId.trim()
      : null;
  const classified = classifyBundleOrigin({
    dev: options?.dev ?? (typeof __DEV__ !== 'undefined' && __DEV__),
    updatesPresent,
    isEmbeddedLaunch,
    updateId,
  });

  const jsBundleSha256Executed =
    classified.origin === 'apk-embedded' ? jsBundleSha256Packed : null;

  const identity: RehearsalBuildIdentity = {
    nativeVersionCode,
    nativeGitSha,
    jsGitSha,
    jsBundleSha256Packed,
    jsBundleSha256Executed,
    bundleOrigin: classified.origin,
    bundleOriginDetail: classified.detail,
    updatesEnabled: typeof updates?.isEnabled === 'boolean' ? updates.isEnabled : null,
    isEmbeddedLaunch,
    updateId,
    identityMismatch: false,
  };
  identity.identityMismatch = identityHasMismatch({
    nativeGitSha: identity.nativeGitSha,
    jsGitSha: identity.jsGitSha,
    nativeVersionCode: identity.nativeVersionCode,
    configVersionCode,
    bundleOrigin: identity.bundleOrigin,
  });
  return identity;
}
