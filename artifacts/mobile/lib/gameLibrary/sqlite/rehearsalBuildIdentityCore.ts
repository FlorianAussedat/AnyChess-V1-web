/**
 * Pure provenance helpers. No Expo / React Native imports so Node tests can
 * load this module without the native runtime.
 */

export type RehearsalBundleOrigin =
  | 'apk-embedded'
  | 'expo-update'
  | 'metro'
  | 'unavailable';

export function normalizeIdentityToken(value: string | null | undefined): string | null {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  return text ? text : null;
}

export function parseNativeVersionCode(value: string | number | null | undefined): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  const text = String(value ?? '').trim();
  if (!/^[0-9]+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function classifyBundleOrigin(input: {
  dev?: boolean;
  updatesPresent: boolean;
  isEmbeddedLaunch: boolean | null;
  updateId: string | null;
}): { origin: RehearsalBundleOrigin; detail: string } {
  if (input.dev) {
    return { origin: 'metro', detail: 'metro (__DEV__)' };
  }
  if (!input.updatesPresent) {
    return {
      origin: 'apk-embedded',
      detail: 'apk-embedded (module ExpoUpdates absent)',
    };
  }
  if (input.isEmbeddedLaunch === true) {
    return { origin: 'apk-embedded', detail: 'apk-embedded (ExpoUpdates.isEmbeddedLaunch)' };
  }
  if (input.isEmbeddedLaunch === false) {
    const id = input.updateId ? `:${input.updateId}` : '';
    return { origin: 'expo-update', detail: `expo-update${id}` };
  }
  return {
    origin: 'unavailable',
    detail: 'ExpoUpdates présent, isEmbeddedLaunch indisponible',
  };
}

export function identityHasMismatch(identity: {
  nativeGitSha: string | null;
  jsGitSha: string | null;
  nativeVersionCode: number | null;
  configVersionCode: number | null;
  bundleOrigin: RehearsalBundleOrigin;
}): boolean {
  if (
    identity.nativeGitSha &&
    identity.jsGitSha &&
    identity.nativeGitSha !== identity.jsGitSha
  ) {
    return true;
  }
  if (
    identity.nativeVersionCode != null &&
    identity.configVersionCode != null &&
    identity.nativeVersionCode !== identity.configVersionCode
  ) {
    return true;
  }
  return identity.bundleOrigin === 'expo-update';
}

export function formatIdentityValue(value: string | number | null | undefined): string {
  if (value == null || value === '') return 'indisponible';
  return String(value);
}
