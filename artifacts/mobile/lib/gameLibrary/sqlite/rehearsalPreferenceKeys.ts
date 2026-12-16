/**
 * Product preference keys that rehearsal may recover when a marker is missing.
 *
 * Exact allow-list only — never `anychess.preferences.*` by prefix.
 * Format validation is mandatory before treating a key as recoverable.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { DEVICE_PREFERENCES_KEY } from '../../cloud/syncableKeys.ts';
import { DEVICE_PREFERENCE_FIELDS } from '../../cloud/devicePreferences.ts';
import {
  DEFAULT_VOICE_SPEED,
  VOICE_SPEED_MAX,
  VOICE_SPEED_MIN,
} from '../../continueLine/voiceSpeed.ts';
import {
  defaultUserPreferences,
  mergePreferencesDocument,
} from '../../preferences/PreferencesStore.ts';

export const REHEARSAL_PRODUCT_PREFERENCE_KEYS = [
  StorageKeys.voiceEnabled.key,
  StorageKeys.boardCoordinatesVisible.key,
  DEVICE_PREFERENCES_KEY,
  StorageKeys.defaultVoiceSpeed.key,
  StorageKeys.userPreferences.key,
] as const;

export type RehearsalPreferenceKey = (typeof REHEARSAL_PRODUCT_PREFERENCE_KEYS)[number];

export type PreferenceKeyAssessment = {
  key: string;
  accepted: boolean;
  reason: string;
};

const PREFERENCE_KEY_SET = new Set<string>(REHEARSAL_PRODUCT_PREFERENCE_KEYS);

export function isRehearsalProductPreferenceKey(key: string): boolean {
  return PREFERENCE_KEY_SET.has(key);
}

function parseBoolFlag(raw: string | null): boolean | null {
  if (raw === '0' || raw === 'false') return false;
  if (raw === '1' || raw === 'true') return true;
  return null;
}

function assessVoiceOrCoords(raw: string | null): string | null {
  if (raw == null) return 'missing_value';
  if (parseBoolFlag(raw) == null) return 'invalid_bool_flag';
  return null;
}

function assessVoiceSpeed(raw: string | null): string | null {
  if (raw == null) return 'missing_value';
  const n = Number(raw);
  if (!Number.isInteger(n) || n < VOICE_SPEED_MIN || n > VOICE_SPEED_MAX) {
    return 'invalid_voice_speed';
  }
  return null;
}

function assessDevicePreferences(raw: string | null): string | null {
  if (raw == null) return 'missing_value';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'invalid_json';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'invalid_device_preferences_shape';
  }
  const obj = parsed as Record<string, unknown>;
  const allowed = new Set<string>(DEVICE_PREFERENCE_FIELDS);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return `unexpected_device_field:${key}`;
  }
  if ('syncOnWifiOnly' in obj && typeof obj.syncOnWifiOnly !== 'boolean') {
    return 'invalid_syncOnWifiOnly';
  }
  return null;
}

function assessUserPreferences(raw: string | null): string | null {
  if (raw == null) return 'missing_value';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'invalid_json';
  }
  if (!mergePreferencesDocument(parsed)) return 'invalid_user_preferences_shape';
  return null;
}

export function assessPreferenceKeyValue(
  key: string,
  raw: string | null,
): PreferenceKeyAssessment {
  if (!isRehearsalProductPreferenceKey(key)) {
    return { key, accepted: false, reason: 'not_product_preference_key' };
  }
  let failure: string | null = null;
  if (key === StorageKeys.voiceEnabled.key || key === StorageKeys.boardCoordinatesVisible.key) {
    failure = assessVoiceOrCoords(raw);
  } else if (key === StorageKeys.defaultVoiceSpeed.key) {
    failure = assessVoiceSpeed(raw);
  } else if (key === DEVICE_PREFERENCES_KEY) {
    failure = assessDevicePreferences(raw);
  } else if (key === StorageKeys.userPreferences.key) {
    failure = assessUserPreferences(raw);
  } else {
    failure = 'unhandled_preference_key';
  }
  if (failure) return { key, accepted: false, reason: failure };
  return { key, accepted: true, reason: 'valid_product_preference' };
}

export async function assessPreferenceKeys(
  storage: KeyValueStorage,
  keys: readonly string[],
): Promise<PreferenceKeyAssessment[]> {
  const out: PreferenceKeyAssessment[] = [];
  for (const key of keys) {
    if (!isRehearsalProductPreferenceKey(key)) continue;
    let raw: string | null = null;
    try {
      raw = await storage.getItem(key);
    } catch {
      out.push({ key, accepted: false, reason: 'unreadable' });
      continue;
    }
    out.push(assessPreferenceKeyValue(key, raw));
  }
  return out;
}

/** Realistic first-launch mirrors produced by PreferencesStore.writeDocument + writeLegacyMirrors. */
export function pixelVc2PreferenceFixtures(): Record<RehearsalPreferenceKey, string> {
  const prefs = defaultUserPreferences();
  return {
    [StorageKeys.voiceEnabled.key]: prefs.voiceEnabled ? '1' : '0',
    [StorageKeys.boardCoordinatesVisible.key]: prefs.coordinatesEnabled ? '1' : '0',
    [DEVICE_PREFERENCES_KEY]: JSON.stringify({ syncOnWifiOnly: prefs.syncOnWifiOnly }),
    [StorageKeys.defaultVoiceSpeed.key]: String(prefs.voiceSpeed ?? DEFAULT_VOICE_SPEED),
    [StorageKeys.userPreferences.key]: JSON.stringify(prefs),
  };
}
