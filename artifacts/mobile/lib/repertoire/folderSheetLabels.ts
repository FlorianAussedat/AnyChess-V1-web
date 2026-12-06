import type { MessageKey } from '../i18n/messages.ts';
import type { FolderSheetSectionKind, FolderSheetSourceKind } from './openingFolderSheet.ts';

export function folderSheetSectionMessageKey(
  kind: FolderSheetSectionKind,
): MessageKey {
  switch (kind) {
    case 'presentation':
      return 'openings.folderSheetSectionPresentation';
    case 'objectives':
      return 'openings.folderSheetSectionObjectives';
    case 'whitePlans':
      return 'openings.folderSheetSectionWhite';
    case 'blackPlans':
      return 'openings.folderSheetSectionBlack';
    case 'pawnStructures':
      return 'openings.folderSheetSectionPawnStructures';
    case 'piecePlacement':
      return 'openings.folderSheetSectionPiecePlacement';
    case 'pawnBreaks':
      return 'openings.folderSheetSectionPawnBreaks';
    case 'tacticalThemes':
      return 'openings.folderSheetSectionTactical';
    case 'vigilance':
      return 'openings.folderSheetSectionVigilance';
    case 'traps':
      return 'openings.folderSheetSectionTraps';
    case 'endgames':
      return 'openings.folderSheetSectionEndgames';
    case 'keyPositions':
      return 'openings.folderSheetSectionKeyPositions';
    case 'modelGames':
      return 'openings.folderSheetSectionModelGames';
    case 'freeNotes':
      return 'openings.folderSheetSectionFreeNotes';
    case 'custom':
    default:
      return 'openings.folderSheetSectionCustom';
  }
}

export function folderSheetSourceMessageKey(source: FolderSheetSourceKind): MessageKey {
  switch (source) {
    case 'textImport':
      return 'openings.folderSheetSourceText';
    case 'fileImport':
      return 'openings.folderSheetSourceFile';
    case 'pgnComment':
      return 'openings.folderSheetSourcePgn';
    case 'manual':
    default:
      return 'openings.folderSheetSourceManual';
  }
}

/** Preset kinds offered in the “Add section” picker (excludes custom). */
export const FOLDER_SHEET_ADDABLE_KINDS: readonly FolderSheetSectionKind[] = [
  'presentation',
  'objectives',
  'whitePlans',
  'blackPlans',
  'pawnStructures',
  'piecePlacement',
  'pawnBreaks',
  'tacticalThemes',
  'vigilance',
  'traps',
  'endgames',
  'keyPositions',
  'modelGames',
  'freeNotes',
  'custom',
];
