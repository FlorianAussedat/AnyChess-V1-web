/**
 * Backup / sync compatibility projections.
 * Historical contract (gameLibrary.v1 document shape) stays temporarily compatible.
 * No permanent dual-write; no Supabase protocol change.
 */
import type { GameLibrarySnapshot } from '../types.ts';
import type { GameLibraryProjectionV2 } from './types.ts';
import type { SqliteGameLibraryRepository } from './SqliteGameLibraryRepository.ts';

export type BackupProjectionLimits = {
  /** Soft warning when projected JSON would exceed this many UTF-16 units. */
  warnUtf16Units: number;
  /** Hard refuse for a future segmented format (not activated in 02B). */
  maxUtf16Units: number;
};

export const DEFAULT_BACKUP_PROJECTION_LIMITS: BackupProjectionLimits = {
  warnUtf16Units: 4 * 1024 * 1024,
  maxUtf16Units: 16 * 1024 * 1024,
};

export async function projectLibraryForBackupV2(
  repo: SqliteGameLibraryRepository,
  limits: BackupProjectionLimits = DEFAULT_BACKUP_PROJECTION_LIMITS,
): Promise<{
  snapshot: GameLibraryProjectionV2;
  utf16Units: number;
  withinWarn: boolean;
  withinHard: boolean;
}> {
  // Integrity failures (`projection_incomplete`, `source_missing`, invalid JSON) propagate.
  const snapshot = await repo.projectSnapshotV2({ includePgn: true });
  if (snapshot.version !== 2) throw new Error('projection_incomplete');
  const utf16Units = JSON.stringify(snapshot).length;
  return {
    snapshot,
    utf16Units,
    withinWarn: utf16Units <= limits.warnUtf16Units,
    withinHard: utf16Units <= limits.maxUtf16Units,
  };
}

/** Sync still expects the whole gameLibrary.v1 document until a paginated protocol exists. */
export async function projectLibraryForSyncV1Document(
  repo: SqliteGameLibraryRepository,
): Promise<{ key: 'anychess.gameLibrary.v1'; document: GameLibrarySnapshot; utf16Units: number }> {
  const snapshot = await repo.projectSnapshotV2({ includePgn: true });
  if (snapshot.version !== 2) throw new Error('projection_incomplete');
  const document: GameLibrarySnapshot = {
    version: 2,
    folders: snapshot.folders,
    games: snapshot.games,
    syncDeletedIds: snapshot.syncDeletedIds,
  };
  return {
    key: 'anychess.gameLibrary.v1',
    document,
    utf16Units: JSON.stringify(document).length,
  };
}

export function cloudTransferLimitsNote(): string {
  return [
    'Tant que le contrat distant exige gameLibrary.v1 entier, une bibliothèque volumineuse',
    'peut dépasser les plafonds de document / transport. Aucune réduction silencieuse.',
    'Préparer un protocole paginé négocié séparément (hors 02B). Ne pas modifier Supabase ici.',
  ].join(' ');
}
