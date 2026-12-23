/**
 * Write and error notifications for key-value storage.
 * Kept separate from AsyncKeyValueStorage so the openings corpus facade can
 * emit writes without importing the module that constructs that facade.
 */
export type KeyValueWriteListener = (key: string, source?: 'cloud') => void;

const writeListeners = new Set<KeyValueWriteListener>();
const errorListeners = new Set<KeyValueWriteListener>();

export function subscribeKeyValueWrites(listener: KeyValueWriteListener): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

export function notifyKeyValueWrite(key: string, source?: 'cloud'): void {
  for (const listener of writeListeners) {
    try {
      listener(key, source);
    } catch {
      // listeners must not break persistence
    }
  }
}

/** Used by SQLite corpus writers so cloud sync still learns of local mutations. */
export function emitKeyValueWrite(key: string, source?: 'cloud'): void {
  notifyKeyValueWrite(key, source);
}

export function subscribeKeyValueErrors(listener: KeyValueWriteListener): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export function notifyKeyValueError(key: string): void {
  for (const listener of errorListeners) {
    try {
      listener(key);
    } catch {
      // listeners must not break persistence
    }
  }
}
