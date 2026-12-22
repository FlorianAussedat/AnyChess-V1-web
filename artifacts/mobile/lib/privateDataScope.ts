/**
 * Process-wide private-data scope.
 * SQLite Essai bumps this when the admitted owner or session epoch changes.
 * Cached private snapshots are readable only for the scope that loaded them.
 */
let epoch = 0;

export function privateDataScope(): number {
  return epoch;
}

export function bumpPrivateDataScope(): number {
  epoch += 1;
  return epoch;
}

export function resetPrivateDataScopeForTests(): void {
  epoch = 0;
}

/** True when a cache loaded under `scope` still belongs to the current owner session. */
export function privateCacheMatches(scope: number): boolean {
  return scope === epoch;
}
