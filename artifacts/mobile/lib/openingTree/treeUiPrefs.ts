/**
 * Device-local UI prefs for the interactive openings tree.
 * Persists the last chosen camp so White/Black are never mixed by accident.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { serializedUpdate } from '../storage/serializedUpdate.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import type { OpeningTrainingSide } from '../openingStats/types.ts';
import type { OpeningTreeViewMode } from './types.ts';
import type { OpeningTreeReadingMode } from './readingMode.ts';

export type OpeningTreeUiPrefs = {
  side: OpeningTrainingSide;
  view: OpeningTreeViewMode;
  /** Lot 07 — independent of List/Graphic representation. */
  readingMode: OpeningTreeReadingMode;
};

export const DEFAULT_OPENING_TREE_UI_PREFS: OpeningTreeUiPrefs = {
  side: 'white',
  view: 'graphic',
  readingMode: 'standard',
};

const KEY = StorageKeys.openingsTreeUiPrefs.key;

function parsePrefs(raw: string | null): OpeningTreeUiPrefs {
  if (!raw) return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<OpeningTreeUiPrefs>;
    const side = parsed.side === 'black' ? 'black' : 'white';
    const view = parsed.view === 'vertical' ? 'vertical' : 'graphic';
    const readingMode =
      parsed.readingMode === 'knowledge' || parsed.readingMode === 'difficulty'
        ? parsed.readingMode
        : 'standard';
    return { side, view, readingMode };
  } catch {
    return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  }
}

export async function loadOpeningTreeUiPrefs(): Promise<OpeningTreeUiPrefs> {
  try {
    return parsePrefs(await AsyncStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  }
}

export async function saveOpeningTreeUiPrefs(
  prefs: Partial<OpeningTreeUiPrefs>,
): Promise<OpeningTreeUiPrefs> {
  return serializedUpdate(AsyncStorage, KEY, async () => {
    const current = await loadOpeningTreeUiPrefs();
    const next: OpeningTreeUiPrefs = { ...current, ...prefs };
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });
}
