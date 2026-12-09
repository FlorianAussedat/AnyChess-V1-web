/**
 * Remember last public username used per platform (no passwords / OAuth).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { serializedUpdate } from '../storage/serializedUpdate.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';

const KEY = StorageKeys.platformUsernames.key;

export type PlatformUsernamePrefs = {
  lichess?: string;
  chesscom?: string;
};

export async function loadPlatformUsernamePrefs(): Promise<PlatformUsernamePrefs> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PlatformUsernamePrefs;
    return {
      lichess:
        typeof parsed.lichess === 'string' ? parsed.lichess : undefined,
      chesscom:
        typeof parsed.chesscom === 'string' ? parsed.chesscom : undefined,
    };
  } catch {
    return {};
  }
}

export async function savePlatformUsername(
  platform: 'lichess' | 'chesscom',
  username: string,
): Promise<PlatformUsernamePrefs> {
  return serializedUpdate(AsyncStorage, KEY, async () => {
    const current = await loadPlatformUsernamePrefs();
    const next = { ...current, [platform]: username.trim() };
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });
}
