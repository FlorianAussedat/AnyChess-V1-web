import type { MessageKey } from '../i18n/messages.ts';

/**
 * All bundled mascot ids that may still appear on a saved profile.
 * Difficulty mascots stay resolvable so existing avatars keep working,
 * but they are no longer offered in the avatar picker.
 */
export const ANYCHESS_MASCOTS = [
  { id: 'classic-knight-soundwave', labelKey: 'modes.classic.title' },
  { id: 'openings-knight-reading', labelKey: 'modes.openings.title' },
  { id: 'blind-knight-blindfold', labelKey: 'modes.blind.title' },
  { id: 'tactics-knight-calculator', labelKey: 'modes.puzzles.title' },
  { id: 'visualisation-knight-binoculars', labelKey: 'modes.visualisation.title' },
  { id: 'quiz-knight-detective', labelKey: 'modes.quiz-ouverture.title' },
  { id: 'player-knight-dj', labelKey: 'modes.parties.title' },
  { id: 'difficulty-debutant', labelKey: 'difficulty.debutant' },
  { id: 'difficulty-confirme', labelKey: 'difficulty.confirme' },
  { id: 'difficulty-expert', labelKey: 'difficulty.expert' },
  { id: 'difficulty-gm', labelKey: 'difficulty.grandMaitre' },
] as const satisfies ReadonlyArray<{ id: string; labelKey: MessageKey }>;

export type MascotId = (typeof ANYCHESS_MASCOTS)[number]['id'];

/** The seven mode mascots shown in Utilisateur → Choisir un avatar. */
export const SELECTABLE_AVATAR_MASCOTS = [
  {
    id: 'classic-knight-soundwave',
    labelKey: 'account.mascotPicker.classic',
  },
  {
    id: 'openings-knight-reading',
    labelKey: 'account.mascotPicker.openings',
  },
  {
    id: 'blind-knight-blindfold',
    labelKey: 'account.mascotPicker.blind',
  },
  {
    id: 'tactics-knight-calculator',
    labelKey: 'account.mascotPicker.puzzles',
  },
  {
    id: 'visualisation-knight-binoculars',
    labelKey: 'account.mascotPicker.visualisation',
  },
  {
    id: 'quiz-knight-detective',
    labelKey: 'account.mascotPicker.quiz',
  },
  {
    id: 'player-knight-dj',
    labelKey: 'account.mascotPicker.parties',
  },
] as const satisfies ReadonlyArray<{ id: MascotId; labelKey: MessageKey }>;

export type SelectableAvatarMascotId = (typeof SELECTABLE_AVATAR_MASCOTS)[number]['id'];

/**
 * Content-aware scales for contain-in-square rendering.
 * Compensates transparent PNG margins so characters look the same size
 * without cropping or stretching (applied as Image transform scale).
 */
export const AVATAR_MASCOT_DISPLAY_SCALE: Record<SelectableAvatarMascotId, number> = {
  'classic-knight-soundwave': 1.19,
  'openings-knight-reading': 1.0,
  'blind-knight-blindfold': 1.03,
  'tactics-knight-calculator': 0.95,
  'visualisation-knight-binoculars': 1.17,
  'quiz-knight-detective': 0.88,
  'player-knight-dj': 0.55,
};

export function isMascotId(value: unknown): value is MascotId {
  return typeof value === 'string' && ANYCHESS_MASCOTS.some((row) => row.id === value);
}

export function isSelectableAvatarMascotId(value: unknown): value is SelectableAvatarMascotId {
  return (
    typeof value === 'string' && SELECTABLE_AVATAR_MASCOTS.some((row) => row.id === value)
  );
}

export function listMascotIds(): MascotId[] {
  return ANYCHESS_MASCOTS.map((row) => row.id);
}

export function listSelectableAvatarMascotIds(): SelectableAvatarMascotId[] {
  return SELECTABLE_AVATAR_MASCOTS.map((row) => row.id);
}
