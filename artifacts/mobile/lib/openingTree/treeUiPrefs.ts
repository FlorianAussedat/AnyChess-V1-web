/**
 * Device-local UI prefs for the interactive openings tree.
 * Persists the last chosen camp so White/Black are never mixed by accident.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureProductAsyncStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { serializedUpdate } from '../storage/serializedUpdate.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import type { OpeningTrainingSide } from '../openingStats/types.ts';
import type { OpeningTreeViewMode } from './types.ts';
import type { OpeningTreeReadingMode } from './readingMode.ts';
import {
  OPENING_TREE_PEDAGOGICAL_PERIMETERS,
  type OpeningTreePedagogicalPerimeterId,
} from './pedagogicalPerimeter.ts';

/** Branch = active-path expansion; global = full forest layout. */
export type OpeningTreeExplorationMode = 'branch' | 'global';

export type OpeningTreeUiPrefs = {
  side: OpeningTrainingSide;
  view: OpeningTreeViewMode;
  /** Lot 07 — independent of List/Graphic representation. */
  readingMode: OpeningTreeReadingMode;
  /** Lot 13C — graphic exploration mode (list view ignores this). */
  exploration: OpeningTreeExplorationMode;
  /** Lot 13C ter — pedagogical line perimeter (client-side filter). */
  pedagogicalPerimeter: OpeningTreePedagogicalPerimeterId;
};

export const DEFAULT_OPENING_TREE_UI_PREFS: OpeningTreeUiPrefs = {
  side: 'white',
  view: 'graphic',
  readingMode: 'standard',
  exploration: 'branch',
  pedagogicalPerimeter: 'all',
};

const KEY = StorageKeys.openingsTreeUiPrefs.key;

function parsePrefs(raw: string | null): OpeningTreeUiPrefs {
  if (!raw) return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<OpeningTreeUiPrefs>;
    const side = parsed.side === 'black' ? 'black' : 'white';
    // Lot 13C: every fresh entry opens the graphic tree; list is opt-in via icon.
    const view: OpeningTreeViewMode = 'graphic';
    const readingMode =
      parsed.readingMode === 'knowledge' || parsed.readingMode === 'difficulty'
        ? parsed.readingMode
        : 'standard';
    const exploration =
      parsed.exploration === 'global' ? 'global' : 'branch';
    const pedagogicalPerimeter =
      parsed.pedagogicalPerimeter &&
      (OPENING_TREE_PEDAGOGICAL_PERIMETERS as readonly string[]).includes(
        parsed.pedagogicalPerimeter,
      )
        ? (parsed.pedagogicalPerimeter as OpeningTreePedagogicalPerimeterId)
        : 'all';
    return { side, view, readingMode, exploration, pedagogicalPerimeter };
  } catch {
    return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  }
}

export async function loadOpeningTreeUiPrefs(): Promise<OpeningTreeUiPrefs> {
  try {
    return parsePrefs(await captureProductAsyncStorage(AsyncStorage).getItem(KEY));
  } catch {
    return { ...DEFAULT_OPENING_TREE_UI_PREFS };
  }
}

export async function saveOpeningTreeUiPrefs(
  prefs: Partial<OpeningTreeUiPrefs>,
): Promise<OpeningTreeUiPrefs> {
  return serializedUpdate(AsyncStorage, KEY, async (storage) => {
    const current = parsePrefs(await storage.getItem(KEY));
    const next: OpeningTreeUiPrefs = { ...current, ...prefs };
    await storage.setItem(KEY, JSON.stringify(next));
    return next;
  });
}
