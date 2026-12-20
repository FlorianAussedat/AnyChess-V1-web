/**
 * Local progression documents for SQLite Essai.
 * Stored in kv_docs of the guest database.
 */
import { readGuestDocument, updateGuestDocument, writeGuestDocument } from './guestAccess.ts';

export const GUEST_PROGRESS_KEY = 'sqlitepreview.progress.v1';
export const GUEST_LANGUAGE_KEY = 'sqlitepreview.language.v1';

export type GuestProgress = {
  openingAttempts: number;
  openingSuccesses: number;
  classicGames: number;
};

const EMPTY: GuestProgress = { openingAttempts: 0, openingSuccesses: 0, classicGames: 0 };

export async function readGuestProgress(): Promise<GuestProgress> {
  return parseProgress(await readGuestDocument(GUEST_PROGRESS_KEY));
}

function parseProgress(raw: string | null): GuestProgress {
  if (!raw) return { ...EMPTY };
  try {
    const parsed = JSON.parse(raw) as Partial<GuestProgress>;
    return {
      openingAttempts: Number(parsed.openingAttempts ?? 0),
      openingSuccesses: Number(parsed.openingSuccesses ?? 0),
      classicGames: Number(parsed.classicGames ?? 0),
    };
  } catch {
    return { ...EMPTY };
  }
}

export const GUEST_PROGRESS_ADOPTED_KEY = 'sqlitepreview.progress.adopted.v1';

/**
 * Restitute counters already stored by an earlier SQLite Essai build.
 * Historical Records has no matching aggregate category, so the counters stay
 * on their own document. Line histories are not invented from the totals.
 */
export async function adoptRecordedGuestProgress(): Promise<GuestProgress> {
  const progress = await readGuestProgress();
  const marker = JSON.stringify(progress);
  const previous = await readGuestDocument(GUEST_PROGRESS_ADOPTED_KEY);
  if (previous !== marker) await writeGuestDocument(GUEST_PROGRESS_ADOPTED_KEY, marker);
  const reread = await readGuestProgress();
  if (JSON.stringify(reread) !== marker) throw new Error('sqlitepreview_progress_unreadable');
  const adopted = await readGuestDocument(GUEST_PROGRESS_ADOPTED_KEY);
  if (adopted !== marker) throw new Error('sqlitepreview_progress_unreadable');
  return reread;
}

export async function recordGuestProgress(patch: Partial<GuestProgress>): Promise<GuestProgress> {
  const raw = await updateGuestDocument(GUEST_PROGRESS_KEY, (current) => {
    const parsed = parseProgress(current);
    return JSON.stringify({
      openingAttempts: parsed.openingAttempts + (patch.openingAttempts ?? 0),
      openingSuccesses: parsed.openingSuccesses + (patch.openingSuccesses ?? 0),
      classicGames: parsed.classicGames + (patch.classicGames ?? 0),
    });
  });
  return parseProgress(raw);
}

export async function readGuestLanguage(): Promise<'fr' | 'en'> {
  const raw = await readGuestDocument(GUEST_LANGUAGE_KEY);
  return raw === 'en' ? 'en' : 'fr';
}

export async function writeGuestLanguage(language: 'fr' | 'en'): Promise<void> {
  await writeGuestDocument(GUEST_LANGUAGE_KEY, language);
}
