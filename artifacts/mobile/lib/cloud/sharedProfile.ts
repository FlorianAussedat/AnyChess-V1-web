/**
 * Shared account profile. Supabase user metadata and the private avatar object
 * are the common reference for Dev and Preview. The local document is a cache.
 * Remote writes happen only after an explicit user edit or a legitimate signup draft.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { emptyUserProfile } from '../profile/types.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { ownerIdFromSupabaseUser } from '../sqlitePreview/remoteOwner.ts';

export const PROFILE_PENDING_KEY = 'anychess.cloud.profilePending.v1';

export type RemoteSharedProfile = {
  username: string | null;
  usernamePresent: boolean;
  mascotId: string | null;
  mascotPresent: boolean;
  hasAvatar: boolean | null;
  avatarRemoved: boolean;
};

export type RemoteAvatarRead =
  | { status: 'present'; dataUrl: string }
  | { status: 'absent' }
  | { status: 'unavailable' };

export type SharedProfilePatch = {
  username?: string | null;
  mascotId?: string | null;
  hasAvatar?: boolean;
  avatarRemoved?: boolean;
};

export type PendingSharedProfile = SharedProfilePatch & {
  userId: string;
};

export type ProfileSession = {
  userId: string;
  ownerSessionId: number | null;
};

type OwnerGate = (userId: string) => boolean | Promise<boolean>;

let ownerGateForTests: OwnerGate | null = null;

export function setProfileOwnerGateForTests(gate: OwnerGate | null): void {
  ownerGateForTests = gate;
}

export async function profileOwnerMatches(userId: string): Promise<boolean> {
  if (ownerGateForTests) return ownerGateForTests(userId);
  if (!isSqlitePreviewRuntime()) return true;
  try {
    const { liveOwnerSession } = await import('../sqlitePreview/ownerSessionContext.ts');
    const live = liveOwnerSession();
    if (!live || live.lifecycle !== 'active') return false;
    return live.owner === ownerIdFromSupabaseUser(userId);
  } catch {
    return false;
  }
}

export async function captureProfileSession(userId: string): Promise<ProfileSession | null> {
  if (!(await profileOwnerMatches(userId))) return null;
  if (!isSqlitePreviewRuntime() || ownerGateForTests) return { userId, ownerSessionId: null };
  try {
    const { liveOwnerSession } = await import('../sqlitePreview/ownerSessionContext.ts');
    const live = liveOwnerSession();
    if (!live || live.lifecycle !== 'active') return null;
    return { userId, ownerSessionId: live.id };
  } catch {
    return null;
  }
}

export async function profileSessionStillCurrent(session: ProfileSession): Promise<boolean> {
  if (!(await profileOwnerMatches(session.userId))) return false;
  if (session.ownerSessionId == null) return true;
  try {
    const { liveOwnerSession } = await import('../sqlitePreview/ownerSessionContext.ts');
    const live = liveOwnerSession();
    return Boolean(live && live.lifecycle === 'active' && live.id === session.ownerSessionId);
  } catch {
    return false;
  }
}

type PendingMap = Record<string, PendingSharedProfile>;

function pendingMap(raw: string | null): PendingMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as PendingMap | PendingSharedProfile;
    if (parsed && typeof parsed === 'object' && 'userId' in parsed && typeof parsed.userId === 'string') {
      return { [parsed.userId]: parsed as PendingSharedProfile };
    }
    return parsed && typeof parsed === 'object' ? (parsed as PendingMap) : {};
  } catch {
    return {};
  }
}

export async function readPendingSharedProfile(
  storage: KeyValueStorage,
  userId: string,
): Promise<PendingSharedProfile | null> {
  const row = pendingMap(await storage.getItem(PROFILE_PENDING_KEY))[userId];
  return row?.userId === userId ? row : null;
}

export async function writePendingSharedProfile(
  storage: KeyValueStorage,
  pending: PendingSharedProfile,
): Promise<void> {
  const update = (raw: string | null) => JSON.stringify({ ...pendingMap(raw), [pending.userId]: pending });
  if (storage.updateItem) await storage.updateItem(PROFILE_PENDING_KEY, update);
  else await storage.setItem(PROFILE_PENDING_KEY, update(await storage.getItem(PROFILE_PENDING_KEY)));
}

export async function clearPendingSharedProfile(storage: KeyValueStorage, userId: string): Promise<void> {
  const update = (raw: string | null) => {
    const next = pendingMap(raw);
    delete next[userId];
    return Object.keys(next).length ? JSON.stringify(next) : null;
  };
  if (storage.updateItem) await storage.updateItem(PROFILE_PENDING_KEY, update);
  else {
    const next = update(await storage.getItem(PROFILE_PENDING_KEY));
    if (next == null) await storage.removeItem(PROFILE_PENDING_KEY);
    else await storage.setItem(PROFILE_PENDING_KEY, next);
  }
}

export async function readLocalProfileCache(storage: KeyValueStorage): Promise<Record<string, unknown>> {
  const raw = await storage.getItem(StorageKeys.userProfile.key);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeLocalProfileCache(
  storage: KeyValueStorage,
  patch: Record<string, unknown>,
  current: () => boolean,
): Promise<void> {
  if (!current()) return;
  const update = (value: string | null) => {
    let base: Record<string, unknown> = { ...emptyUserProfile() };
    if (value) {
      try {
        const parsed = JSON.parse(value) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && parsed.version && parsed.id) base = parsed;
      } catch {
        /* keep a valid empty profile */
      }
    }
    return JSON.stringify({
      ...base,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };
  if (storage.updateItem) await storage.updateItem(StorageKeys.userProfile.key, update);
  else await storage.setItem(StorageKeys.userProfile.key, update(await storage.getItem(StorageKeys.userProfile.key)));
}
