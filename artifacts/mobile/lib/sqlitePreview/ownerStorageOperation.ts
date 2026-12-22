/**
 * Bind a storage operation to the owner session that was live when it started.
 * The bound facade is immutable. A later owner switch cannot redirect the write.
 * A missing session refuses the operation. There is no unbound fallback.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  captureSerializedOwnerOperation,
  installOwnerStorageBinding,
  isProductDefaultStorage,
  type SerializedOwnerCapture,
} from '../storage/ownerStorageBinding.ts';
import { bindOwnerKeyValueStorage } from './guestKeyValueStorage.ts';
import {
  assertOwnerSessionActive,
  liveOwnerSession,
  requireActiveOwnerSession,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';
import { privateSessionStoresRequired } from './privateStoreRegistry.ts';
import { isSqlitePreviewRuntime } from './runtime.ts';
import { SqlitePreviewError } from './errors.ts';

let globalFacade: object | null = null;
let facadeReady = true;
function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

export function registerGlobalAsyncStorageFacade(facade: object): void {
  globalFacade = facade;
  installOwnerStorageBinding({
    captureSerialized: captureSerializedOwnerOperationForFacade,
    bindBackend: bindBackendForLiveSession,
  });
}

export function isGlobalAsyncStorageFacade(storage: object): boolean {
  return globalFacade != null && storage === globalFacade;
}

export function setGlobalAsyncStorageFacadeReady(ready: boolean): void {
  facadeReady = ready;
}

export function globalAsyncStorageFacadeReady(): boolean {
  return facadeReady;
}

function activeSessionOrRefuse(): OwnerSessionContext {
  const session = liveOwnerSession();
  if (!session) stale();
  assertOwnerSessionActive(session);
  return session;
}

function captureSerializedOwnerOperationForFacade(storage: object): SerializedOwnerCapture | null {
  if (!globalFacade || storage !== globalFacade) return null;
  return captureForSession(activeSessionOrRefuse());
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
  if (!globalFacade || backend !== globalFacade) return backend;
  if (!facadeReady) stale();
  return bindOwnerKeyValueStorage(activeSessionOrRefuse());
}

function sqlitePreviewOwnerRequired(): boolean {
  return Boolean(globalFacade) || isSqlitePreviewRuntime() || privateSessionStoresRequired();
}

/** Immutable document storage for the live owner session. */
export function bindOwnerCorpusStorage(session: OwnerSessionContext = activeSessionOrRefuse()): KeyValueStorage {
  assertOwnerSessionActive(session);
  return bindOwnerKeyValueStorage(session);
}

/**
 * Capture the storage of the owner live at the start of an operation.
 * A product default never falls back to the guest when SQLite Essai has no session.
 */
export function captureOperationStorage(storage: KeyValueStorage): KeyValueStorage {
  if (!isProductDefaultStorage(storage)) return storage;
  const session = liveOwnerSession();
  if (session) return bindOwnerCorpusStorage(activeSessionOrRefuse());
  if (sqlitePreviewOwnerRequired()) stale();
  return storage;
}

/** Capture the live owner storage at the start of a business operation. */
export function captureProductAsyncStorage(fallback: KeyValueStorage): KeyValueStorage {
  const session = liveOwnerSession();
  if (session) return bindOwnerKeyValueStorage(activeSessionOrRefuse());
  if (sqlitePreviewOwnerRequired()) stale();
  return fallback;
}

export { captureSerializedOwnerOperation };
