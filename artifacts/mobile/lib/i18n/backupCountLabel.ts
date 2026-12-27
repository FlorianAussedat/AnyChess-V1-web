/**
 * Count labels for the backup screens.
 * French keeps the singular for 0 and 1. English uses the singular only for 1.
 */
import type { AppLanguage } from '../preferences/types.ts';

type CountKind = 'game' | 'libraryFolder' | 'repertoireFolder' | 'line' | 'folder' | 'sheet' | 'attempt';

const FR: Record<CountKind, [string, string]> = {
  game: ['partie', 'parties'],
  libraryFolder: ['dossier de parties', 'dossiers de parties'],
  repertoireFolder: ['dossier d’ouverture', 'dossiers d’ouverture'],
  line: ['ligne', 'lignes'],
  folder: ['dossier', 'dossiers'],
  sheet: ['fiche', 'fiches'],
  attempt: ['tentative', 'tentatives'],
};

const EN: Record<CountKind, [string, string]> = {
  game: ['game', 'games'],
  libraryFolder: ['game folder', 'game folders'],
  repertoireFolder: ['opening folder', 'opening folders'],
  line: ['line', 'lines'],
  folder: ['folder', 'folders'],
  sheet: ['sheet', 'sheets'],
  attempt: ['attempt', 'attempts'],
};

export function backupCountLabel(language: AppLanguage, kind: CountKind, count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const singular = language === 'fr' ? safe <= 1 : safe === 1;
  const words = (language === 'en' ? EN : FR)[kind];
  return `${safe} ${singular ? words[0] : words[1]}`;
}
