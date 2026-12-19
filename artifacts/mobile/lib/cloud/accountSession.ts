/**
 * Account session binding for external handoff.
 * A missing owner key is the guest account. An unreadable owner or epoch
 * is unknown and must not be treated as guest.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } from './syncableKeys.ts';

export const CLOUD_SESSION_EPOCH_KEY = 'anychess.cloud.sessionEpoch.v1';
export const CLOUD_SESSION_TRANSITION_KEY = 'anychess.cloud.sessionTransition.v1';

export type BoundAccountSession = {
  ownerId: string;
  epoch: number;
  processGeneration: number;
};

/** In-process generation. Survives a failed durable epoch write for this launch. */
let processGeneration = 0;

export function noteAccountSessionMutation(): void {
  processGeneration += 1;
}

export function readProcessSessionGeneration(): number {
  return processGeneration;
}

export async function readBoundAccountSession(
  storage: KeyValueStorage,
): Promise<BoundAccountSession | null> {
  try {
    const pending = await storage.getItem(CLOUD_SESSION_TRANSITION_KEY);
    if (pending) return null;
    const owner = await storage.getItem(CLOUD_ACTIVE_USER_KEY);
    const epochRaw = await storage.getItem(CLOUD_SESSION_EPOCH_KEY);
    const epoch = epochRaw == null || epochRaw === '' ? 0 : Number(epochRaw);
    if (!Number.isInteger(epoch) || epoch < 0) return null;
    return {
      ownerId: owner && owner.length > 0 ? owner : GUEST_OWNER_ID,
      epoch,
      processGeneration,
    };
  } catch {
    return null;
  }
}

export function sameAccountSession(
  left: BoundAccountSession | null,
  right: BoundAccountSession | null,
): boolean {
  return (
    left != null &&
    right != null &&
    left.ownerId === right.ownerId &&
    left.epoch === right.epoch &&
    left.processGeneration === right.processGeneration
  );
}

/**
 * Increment after a confirmed owner write.
 * If the increment cannot be stored, mark the session unreadable so a later
 * transfer cannot treat a returned owner as the original session.
 */
/**
 * Persist the next owner only inside one transition.
 * A failed epoch write rolls the owner back. If the rollback cannot be stored,
 * the transition marker stays and later session reads refuse the account.
 */
export async function commitAccountOwnerTransition(
  storage: KeyValueStorage,
  previousOwner: string | null,
  nextOwner: string | null,
  writeOwner: () => Promise<void>,
): Promise<void> {
  await storage.setItem(
    CLOUD_SESSION_TRANSITION_KEY,
    JSON.stringify({ from: previousOwner, to: nextOwner }),
  );
  try {
    await writeOwner();
    noteAccountSessionMutation();
    await bumpAccountSessionEpoch(storage);
    await storage.removeItem(CLOUD_SESSION_TRANSITION_KEY);
  } catch (error) {
    try {
      if (previousOwner == null) await storage.removeItem(CLOUD_ACTIVE_USER_KEY);
      else await storage.setItem(CLOUD_ACTIVE_USER_KEY, previousOwner);
      await storage.removeItem(CLOUD_SESSION_TRANSITION_KEY);
    } catch {
      /* marker remains; session reads stay unknown */
    }
    throw error;
  }
}

export async function bumpAccountSessionEpoch(
  storage: KeyValueStorage,
): Promise<void> {
  const epochRaw = await storage.getItem(CLOUD_SESSION_EPOCH_KEY);
  const epoch = epochRaw == null || epochRaw === '' ? 0 : Number(epochRaw);
  const next = (Number.isInteger(epoch) && epoch >= 0 ? epoch : 0) + 1;
  try {
    await storage.setItem(CLOUD_SESSION_EPOCH_KEY, String(next));
  } catch (error) {
    try {
      await storage.setItem(CLOUD_SESSION_EPOCH_KEY, 'unreadable');
    } catch {
      // The owner write already happened. Transfer refuses an unreadable epoch
      // only when that sentinel itself can be stored.
    }
    throw error;
  }
}
