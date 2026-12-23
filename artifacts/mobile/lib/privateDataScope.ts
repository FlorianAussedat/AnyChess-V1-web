/**
 * Process-wide private-data scope.
 * SQLite Essai bumps this when the admitted owner or session epoch changes.
 * Cached private snapshots are readable only for the scope that loaded them.
 * A sealed scope belongs to no owner: logout and owner changes close it immediately.
 */
let epoch = 0;
let readable = true;

export function privateDataScope(): number {
  return epoch;
}

export function privateSessionReadable(): boolean {
  return readable;
}

export function bumpPrivateDataScope(): number {
  readable = true;
  epoch += 1;
  return epoch;
}

/** Forbid private reads immediately. The next admitted owner opens a new scope. */
export function sealPrivateDataScope(): number {
  readable = false;
  epoch += 1;
  return epoch;
}

export function resetPrivateDataScopeForTests(): void {
  epoch = 0;
  readable = true;
}

/** True when a cache loaded under `scope` still belongs to the current owner session. */
export function privateCacheMatches(scope: number): boolean {
  return readable && scope === epoch;
}
