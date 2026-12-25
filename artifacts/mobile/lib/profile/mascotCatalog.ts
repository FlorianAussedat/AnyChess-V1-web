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

type MascotCanvas = {
  width: number;
  height: number;
  x: number;
  y: number;
  contentWidth: number;
  contentHeight: number;
};

/**
 * Opaque bounds of the existing illustrations, measured on the source PNG.
 * The drawings themselves are unchanged. Layout uses these bounds so each
 * mascot is centered and fills the avatar square without stretching.
 */
export const MASCOT_AVATAR_BOUNDS: Record<MascotId, MascotCanvas> = {
  'classic-knight-soundwave': { width: 864, height: 1296, x: 266, y: 340, contentWidth: 416, contentHeight: 438 },
  'openings-knight-reading': { width: 864, height: 1296, x: 173, y: 257, contentWidth: 494, contentHeight: 525 },
  'blind-knight-blindfold': { width: 864, height: 1296, x: 252, y: 295, contentWidth: 418, contentHeight: 510 },
  'tactics-knight-calculator': { width: 864, height: 1296, x: 185, y: 346, contentWidth: 550, contentHeight: 472 },
  'visualisation-knight-binoculars': { width: 864, height: 1296, x: 225, y: 310, contentWidth: 398, contentHeight: 449 },
  'quiz-knight-detective': { width: 864, height: 1296, x: 240, y: 295, contentWidth: 453, contentHeight: 594 },
  'player-knight-dj': { width: 1254, height: 1254, x: 174, y: 52, contentWidth: 930, contentHeight: 1133 },
  'difficulty-debutant': { width: 1254, height: 1254, x: 250, y: 28, contentWidth: 807, contentHeight: 1183 },
  'difficulty-confirme': { width: 1254, height: 1254, x: 233, y: 13, contentWidth: 841, contentHeight: 1187 },
  'difficulty-expert': { width: 1254, height: 1254, x: 240, y: 11, contentWidth: 812, contentHeight: 1201 },
  'difficulty-gm': { width: 1254, height: 1254, x: 258, y: 9, contentWidth: 786, contentHeight: 1178 },
};

const MASCOT_AVATAR_FILL = 0.9;

export type MascotAvatarLayout = {
  width: number;
  height: number;
  left: number;
  top: number;
};

/** Place the opaque drawing in the square. Transparent margins may be clipped. */
export function mascotAvatarLayout(id: string | null | undefined, size: number): MascotAvatarLayout | null {
  if (!isMascotId(id) || !(size > 0)) return null;
  const canvas = MASCOT_AVATAR_BOUNDS[id];
  const contentMax = Math.max(canvas.contentWidth, canvas.contentHeight);
  const scale = (size * MASCOT_AVATAR_FILL) / contentMax;
  const width = canvas.width * scale;
  const height = canvas.height * scale;
  const contentCenterX = (canvas.x + canvas.contentWidth / 2) * scale;
  const contentCenterY = (canvas.y + canvas.contentHeight / 2) * scale;
  return {
    width,
    height,
    left: size / 2 - contentCenterX,
    top: size / 2 - contentCenterY,
  };
}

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
