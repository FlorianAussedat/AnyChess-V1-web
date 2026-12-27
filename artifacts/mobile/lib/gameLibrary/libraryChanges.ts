/**
 * Notifications that library rows changed outside the screen that shows them,
 * for instance after remote changes were applied. Scoped by owner.
 */
type Listener = (owner: string) => void;
const listeners = new Set<Listener>();

export function subscribeLibraryChanges(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyLibraryChanged(owner: string): void {
  for (const listener of [...listeners]) {
    try {
      listener(owner);
    } catch {
      /* A failing listener must not undo a committed change. */
    }
  }
}
