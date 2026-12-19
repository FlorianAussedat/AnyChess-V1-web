/**
 * App-boot recovery barrier for interrupted personal restore + persisted cloud hold.
 * Must complete (or fail closed) before stores / cloud hydrate / business screens.
 */
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { cloudSyncEngine } from '../cloud/cloudStore.ts';
import { cloudOperationCoordinator } from '../cloud/operationCoordinator.ts';
import { reloadStoresAfterPersonalRestore } from './reloadAfterRestore.ts';
import {
  hasUnresolvedPersonalBackupRecovery,
  readPersistedCloudHold,
  readRestoreJournal,
  resumeInterruptedPersonalRestore,
  type ResumeRestoreResult,
} from './restoreJournal.ts';

export type PersonalBackupBootGateState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'ready'; result: ResumeRestoreResult }
  | {
      status: 'failed';
      error: string;
      canRetry: true;
      safetyBackupKey: string | null;
    };

let gateState: PersonalBackupBootGateState = { status: 'idle' };
const listeners = new Set<() => void>();
let runPromise: Promise<PersonalBackupBootGateState> | null = null;

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function getPersonalBackupBootGateState(): PersonalBackupBootGateState {
  return gateState;
}

export function subscribePersonalBackupBootGate(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True until the boot gate finishes successfully (blocks business UI). */
export function isPersonalBackupBootGateBlocking(): boolean {
  return gateState.status !== 'ready';
}

export async function runPersonalBackupBootGate(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<PersonalBackupBootGateState> {
  if (gateState.status === 'ready') return gateState;
  if (runPromise) return runPromise;

  runPromise = (async () => {
    gateState = { status: 'running' };
    emit();

    try {
      return await cloudOperationCoordinator.runExclusive(
        'boot-recovery',
        null,
        async () => {
          // Apply hold immediately if durable markers exist — before any store load.
          const [hold, journal] = await Promise.all([
            readPersistedCloudHold(storage),
            readRestoreJournal(storage),
          ]);
          if (hold || journal) {
            cloudSyncEngine.beginPersonalBackupHold();
          }

          const result = await resumeInterruptedPersonalRestore(storage, {
            applyHold: () => cloudSyncEngine.beginPersonalBackupHold(),
            releaseHold: () => cloudSyncEngine.releasePersonalBackupHold(),
            reload: async (s) => {
              await reloadStoresAfterPersonalRestore(s);
            },
          });


          if (
            result.action === 'rollback-failed' ||
            result.action === 'owner-mismatch'
          ) {
            cloudSyncEngine.beginPersonalBackupHold();
            gateState = {
              status: 'failed',
              error: result.action,
              canRetry: true,
              safetyBackupKey: result.safetyBackupKey,
            };
            emit();
            return gateState;
          }

          if (result.holdKept || (await hasUnresolvedPersonalBackupRecovery(storage))) {
            cloudSyncEngine.beginPersonalBackupHold();
          }

          if (!result.holdKept && !(await hasUnresolvedPersonalBackupRecovery(storage))) {
            const { nativeStartupStorage } = await import('../storage/AsyncKeyValueStorage.ts');
            const { resumeInterruptedBlockCollection } = await import('../storage/blockLifecycle.ts');
            const physical =
              typeof storage.diagnoseStorage === 'function' ? nativeStartupStorage : storage;
            await resumeInterruptedBlockCollection(physical).catch(() => undefined);
          }

          gateState = { status: 'ready', result };
          emit();
          return gateState;
        },
        { liveStorage: storage },
      );
    } catch (e) {
      try {
        cloudSyncEngine.beginPersonalBackupHold();
      } catch {
        /* ignore */
      }
      const hold = await readPersistedCloudHold(storage).catch(() => null);
      gateState = {
        status: 'failed',
        error: e instanceof Error ? e.message : String(e),
        canRetry: true,
        safetyBackupKey: hold?.safetyBackupKey ?? null,
      };
      emit();
      return gateState;
    } finally {
      runPromise = null;
    }
  })();

  return runPromise;
}

export async function retryPersonalBackupBootGate(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<PersonalBackupBootGateState> {
  gateState = { status: 'idle' };
  emit();
  return runPersonalBackupBootGate(storage);
}

/** Test helper — reset singleton gate between cases. */
export function __resetPersonalBackupBootGateForTests(): void {
  gateState = { status: 'idle' };
  runPromise = null;
}
