/**
 * Restore epoch for SQLite Essai.
 * Mounted historical screens reload from this signal after a generation restore.
 */
let epoch = 0;
let resumePath: string | null = null;
const listeners = new Set<() => void>();

export function guestProductReloadEpoch(): number {
  return epoch;
}

export function subscribeGuestProductReload(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function rememberGuestRestoreRoute(path: string): void {
  resumePath = path;
}

export function consumeGuestRestoreRoute(): string | null {
  const path = resumePath;
  resumePath = null;
  return path;
}

export function publishGuestProductReload(): void {
  epoch += 1;
  for (const listener of listeners) listener();
}
