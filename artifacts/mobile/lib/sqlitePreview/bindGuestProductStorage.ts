/**
 * Bind historical AnyChess stores to the admitted guest SQLite space.
 * Library rows stay on game_folders / games. Documents stay on kv_docs.
 * No AsyncStorage fallback and no historical database name.
 */
import { bindOpeningsSqliteDatabase } from '../openingsSqlite/openingsDbSingleton.ts';
import { preferencesStore } from '../preferences/PreferencesStore.ts';
import { loadActivitySessions } from '../activitySessions/ActivitySessionsStore.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { getActiveCloudEngine, hydrateCloudSession } from '../cloud/cloudStore.ts';
import { isSupabaseConfigured } from '../cloud/supabaseConfig.ts';
import { acquireGuestDatabase, admitGuestAccess, admittedGuestSpace, readGuestDocument, writeGuestDocument } from './guestAccess.ts';
import { bindGuestAsyncStorageSession, waitForGuestAsyncStorageSession } from './guestAsyncStorage.ts';
import { installOwnerPrivateStores } from './ownerPrivateStores.ts';
import { requireActiveOwnerSession } from './ownerSessionContext.ts';
import { adoptRecordedGuestProgress, GUEST_LANGUAGE_KEY } from './guestProgress.ts';
import { GUEST_MASTERY_KEY } from './guestMastery.ts';
import type { GuestSpaceResult } from './guestSpace.ts';

let bound = false;

async function adoptGuestLanguage(): Promise<void> {
  const existing = await readGuestDocument(StorageKeys.userPreferences.key);
  if (existing) return;
  const language = await readGuestDocument(GUEST_LANGUAGE_KEY);
  if (language !== 'en' && language !== 'fr') return;
  await writeGuestDocument(
    StorageKeys.userPreferences.key,
    JSON.stringify({ language, preferencesOrigin: 'manual', manualFields: ['language'] }),
  );
}

async function adoptGuestMastery(): Promise<void> {
  const historical = await readGuestDocument(StorageKeys.openingLineMastery.key);
  if (historical) return;
  const guest = await readGuestDocument(GUEST_MASTERY_KEY);
  if (!guest) return;
  try {
    const parsed = JSON.parse(guest) as { histories?: Record<string, Array<'success' | 'failure'>> };
    const lines: Record<string, { recent: Array<'success' | 'failure'>; totalAttempts: number; totalSuccesses: number; lastRevisionAt: string }> = {};
    const at = new Date().toISOString();
    for (const [key, history] of Object.entries(parsed.histories ?? {})) {
      const recent = history.filter((item) => item === 'success' || item === 'failure').slice(-5);
      if (!recent.length) continue;
      lines[key] = {
        recent,
        totalAttempts: history.length,
        totalSuccesses: history.filter((item) => item === 'success').length,
        lastRevisionAt: at,
      };
    }
    await writeGuestDocument(StorageKeys.openingLineMastery.key, JSON.stringify({ version: 1, lines }));
  } catch {
    /* leave historical mastery empty rather than writing an unreadable document */
  }
}

export async function bindGuestProductStorage(options?: { force?: boolean }): Promise<GuestSpaceResult> {
  const space = await admitGuestAccess();
  if (space.status === 'protected' || !space.spaceId) return space;
  if (!bound || options?.force) {
    const session = requireActiveOwnerSession();
    const db = await acquireGuestDatabase(session);
    bindOpeningsSqliteDatabase(db);
    bindGuestAsyncStorageSession(session);
    await waitForGuestAsyncStorageSession();
    installOwnerPrivateStores(session);
    bound = true;
  }
  await adoptGuestLanguage();
  await adoptGuestMastery();
  await adoptRecordedGuestProgress();
  if (options?.force) await preferencesStore.reloadFromStorage();
  else await preferencesStore.ensureLoaded();
  await loadActivitySessions();
  // Openings screens wait on sessionReady. Auth may restore a saved session.
  // Business sync stays closed. A missing network keeps the last local owner.
  await hydrateCloudSession();
  if (isSupabaseConfigured()) {
    const { reconcileNativeAuthOwner, remoteAccountAdmissionInFlight } = await import('./nativeAccountSession.ts');
    if (!remoteAccountAdmissionInFlight()) {
      const user = getActiveCloudEngine().getState().user;
      await reconcileNativeAuthOwner(user?.id ?? null);
    }
  }
  await getActiveCloudEngine().hydrateSharedProfile();
  const { profileStore } = await import('../profile/ProfileStore.ts');
  if (profileStore.usesStorage((await import('../storage/AsyncKeyValueStorage.ts')).defaultKeyValueStorage)) {
    await profileStore.reloadFromStorage();
  }
  return admittedGuestSpace() ?? space;
}
