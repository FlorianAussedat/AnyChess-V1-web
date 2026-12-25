import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { savePendingAvatar } from '../profile/avatarLocal.ts';
import type { CloudUser } from './types.ts';
import {
  clearDurableSignupProfile,
  loadDurableSignupProfile,
  saveDurableSignupProfile,
} from './signupProfileStore.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { profilePublicationSessionForTests } from './profilePublication.ts';
import { clearPendingAvatar, readPendingAvatar } from '../profile/avatarLocal.ts';

export const SIGNUP_PROFILE_KEY = 'anychess.cloud.signupProfile.v1';
export type SignupProfileDraft = {
  userId: string;
  email: string;
  username: string;
  avatarDataUrl?: string | null;
  mascotId?: string | null;
};

function draftsFrom(raw: string | null): Record<string, SignupProfileDraft> {
  return raw ? (JSON.parse(raw) as Record<string, SignupProfileDraft>) : {};
}

export async function stageSignupProfile(storage: KeyValueStorage, draft: SignupProfileDraft): Promise<void> {
  await saveDurableSignupProfile(draft);
  if (isSqlitePreviewRuntime() || profilePublicationSessionForTests()) return;
  const update = (raw: string | null) => JSON.stringify({ ...draftsFrom(raw), [draft.userId]: draft });
  if (storage.updateItem) await storage.updateItem(SIGNUP_PROFILE_KEY, update);
  else await storage.setItem(SIGNUP_PROFILE_KEY, update(await storage.getItem(SIGNUP_PROFILE_KEY)));
}

async function readDraft(storage: KeyValueStorage, userId: string): Promise<SignupProfileDraft | null> {
  if (isSqlitePreviewRuntime() || profilePublicationSessionForTests()) return loadDurableSignupProfile(userId);
  const local = draftsFrom(await storage.getItem(SIGNUP_PROFILE_KEY))[userId];
  if (local) return local;
  return loadDurableSignupProfile(userId);
}

export async function applySignupProfile(
  storage: KeyValueStorage,
  user: CloudUser,
  current: () => boolean,
): Promise<void> {
  const draft = await readDraft(storage, user.id);
  if (
    !draft ||
    draft.userId !== user.id ||
    draft.email.toLowerCase() !== user.email.toLowerCase() ||
    !current()
  )
    return;
  const update = (value: string | null) =>
    !current()
      ? value
      : JSON.stringify({
          ...(value ? JSON.parse(value) : {}),
          username: draft.username,
          ...(draft.mascotId ? { mascotId: draft.mascotId } : {}),
          updatedAt: new Date().toISOString(),
        });
  if (storage.updateItem) await storage.updateItem(StorageKeys.userProfile.key, update);
  else
    await storage.setItem(
      StorageKeys.userProfile.key,
      update(await storage.getItem(StorageKeys.userProfile.key))!,
    );
  if (!current()) return;
  if (draft.mascotId) await savePendingAvatar(storage, user.email, '', 'mascot', draft.mascotId);
  else if (draft.avatarDataUrl?.startsWith('data:image/')) {
    await savePendingAvatar(storage, user.email, draft.avatarDataUrl);
  }
}

export async function clearAppliedSignupProfile(
  storage: KeyValueStorage,
  userId: string,
  email?: string,
): Promise<void> {
  const remove = (value: string | null) => {
    const all = value ? JSON.parse(value) : {};
    delete all[userId];
    return JSON.stringify(all);
  };
  if (storage.updateItem) await storage.updateItem(SIGNUP_PROFILE_KEY, remove);
  else await storage.setItem(SIGNUP_PROFILE_KEY, remove(await storage.getItem(SIGNUP_PROFILE_KEY)));
  await clearDurableSignupProfile(userId);
  void email;
}

/**
 * Drop a leftover signup photo only after the matching account already holds
 * that same confirmed avatar. An unconfirmed upload stays pending.
 */
export async function clearResidualSignupAvatar(
  storage: KeyValueStorage,
  email: string,
  confirmed: { mascotId?: string | null; avatarDataUrl?: string | null },
): Promise<void> {
  const pending = await readPendingAvatar(storage, email);
  if (!pending) return;
  if (pending.intent === 'mascot' && confirmed.mascotId && pending.mascotId === confirmed.mascotId) {
    await clearPendingAvatar(storage, email, pending);
    return;
  }
  if (
    pending.intent === 'upload' &&
    confirmed.avatarDataUrl &&
    pending.dataUrl === confirmed.avatarDataUrl
  ) {
    await clearPendingAvatar(storage, email, pending);
  }
}

export async function readSignupProfileDraftFor(storage: KeyValueStorage, user: CloudUser) {
  return readDraft(storage, user.id).then((draft) => {
    if (!draft || draft.userId !== user.id || draft.email.toLowerCase() !== user.email.toLowerCase()) return null;
    return draft;
  });
}
