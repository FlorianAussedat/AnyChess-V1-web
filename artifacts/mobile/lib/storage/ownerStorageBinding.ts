/**
 * Optional SQLite Essai binding for deferred storage operations.
 * The historical AsyncStorage path stays unchanged until the Metro facade
 * installs a capture hook. Capture happens synchronously when the operation
 * is requested, before any queue wait.
 * When the facade is installed, a missing capture refuses the operation.
 */
import type { KeyValueStorage } from './KeyValueStorage.ts';

export type SerializedOwnerCapture = {
  readonly sessionId: number;
  readonly storage: KeyValueStorage;
  assertActive(): void;
};

type CaptureHook = (storage: object) => SerializedOwnerCapture | null;
type BackendHook = (backend: KeyValueStorage, facade: object) => KeyValueStorage;

let captureHook: CaptureHook | null = null;
let backendHook: BackendHook | null = null;
let productDefaultStorage: KeyValueStorage | null = null;
let productRawStorage: KeyValueStorage | null = null;

/** Record product defaults without importing the SQLite session layer. */
export function registerProductDefaultStorage(
  productDefault: KeyValueStorage,
  productRaw: KeyValueStorage,
): void {
  productDefaultStorage = productDefault;
  productRawStorage = productRaw;
}

export function isProductDefaultStorage(storage: KeyValueStorage): boolean {
  return storage === productDefaultStorage || storage === productRawStorage;
}

export function installOwnerStorageBinding(hooks: {
  captureSerialized: CaptureHook;
  bindBackend: BackendHook;
} | null): void {
  captureHook = hooks?.captureSerialized ?? null;
  backendHook = hooks?.bindBackend ?? null;
}

export function ownerStorageBindingInstalled(): boolean {
  return captureHook != null;
}

export function captureSerializedOwnerOperation(storage: object): SerializedOwnerCapture | null {
  return captureHook?.(storage) ?? null;
}

export function bindOwnerBackend(backend: KeyValueStorage, facade: object): KeyValueStorage {
  return backendHook?.(backend, facade) ?? backend;
}

export async function runSerializedOwnerOperation<T>(
  captured: SerializedOwnerCapture | null,
  storage: object,
  action: ((bound: KeyValueStorage) => Promise<T>) | (() => Promise<T>),
): Promise<T> {
  if (!captured) return (action as (bound: KeyValueStorage) => Promise<T>)(storage as KeyValueStorage);
  // The queued action may run only on the session captured when it was requested.
  // The bound storage is the authority. Callback arity is not the guarantee.
  captured.assertActive();
  return (action as (bound: KeyValueStorage) => Promise<T>)(captured.storage);
}
