/**
 * Device-local display sort mode for the openings library.
 * Manual `sortIndex` values stay in the synced repertoire document.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureProductAsyncStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import {
  DEFAULT_OPENING_LIBRARY_SORT_MODE,
  isOpeningLibrarySortMode,
  type OpeningLibrarySortMode,
} from './openingSort.ts';

const KEY = StorageKeys.openingsLibrarySortMode.key;

export async function loadOpeningLibrarySortMode(): Promise<OpeningLibrarySortMode> {
  try {
    const raw = await captureProductAsyncStorage(AsyncStorage).getItem(KEY);
    if (isOpeningLibrarySortMode(raw)) return raw;
  } catch {
    /* keep default */
  }
  return DEFAULT_OPENING_LIBRARY_SORT_MODE;
}

export async function saveOpeningLibrarySortMode(
  mode: OpeningLibrarySortMode,
): Promise<void> {
  await captureProductAsyncStorage(AsyncStorage).setItem(KEY, mode);
}
