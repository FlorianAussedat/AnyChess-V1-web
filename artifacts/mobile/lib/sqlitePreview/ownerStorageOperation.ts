/**
 * Bind a storage operation to the owner session that was live when it started.
 * The bound facade is immutable. A later owner switch cannot redirect the write.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  captureSerializedOwnerOperation,
  installOwnerStorageBinding,
  type SerializedOwnerCapture,
} from '../storage/ownerStorageBinding.ts';
import { bindOwnerKeyValueStorage } from './guestKeyValueStorage.ts';
import {
  assertOwnerSessionActive,
  liveOwnerSession,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';

let globalFacade: object | null = null;

export function registerGlobalAsyncStorageFacade(facade: object): void {
  globalFacade = facade;
  installOwnerStorageBinding({
    captureSerialized: captureSerializedOwnerOperationForFacade,
    bindBackend: bindBackendForLiveSession,
  });
}

function captureSerializedOwnerOperationForFacade(storage: object): SerializedOwnerCapture | null {
  if (!globalFacade || storage !== globalFacade) return null;
  const session = liveOwnerSession();
  if (!session) return null;
  return captureForSession(session);
}

function captureForSession(session: OwnerSessionContext): SerializedOwnerCapture {
  const storage = bindOwnerKeyValueStorage(session);
  return {
    sessionId: session.id,
    storage,
    assertActive() {
      assertOwnerSessionActive(session);
    },
  };
}

function bindBackendForLiveSession(backend: KeyValueStorage, _facade: object): KeyValueStorage {
  const session = liveOwnerSession();
  if (!session || !globalFacade || backend !== globalFacade) return backend;
  return bindOwnerKeyValueStorage(session);
}

/** Capture the live owner storage at the start of a business operation. */
export function captureProductAsyncStorage(fallback: KeyValueStorage): KeyValueStorage {
  const session = liveOwnerSession();
  if (!session) return fallback;
  return bindOwnerKeyValueStorage(session);
}

export { captureSerializedOwnerOperation };
