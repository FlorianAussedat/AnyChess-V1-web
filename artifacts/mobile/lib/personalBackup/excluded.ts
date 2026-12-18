/**
 * Keys / categories deliberately excluded from personal .anychess backups.
 * Secrets, sessions, engines, embedded corpora, ephemeral UI, cloud recovery copies.
 */
export const PERSONAL_BACKUP_EXCLUDED = {
  secretsAndSessions: [
    'anychess.cloud.session.v1',
    'anychess.cloud.activeUser.v1',
    'anychess.account.deletion.pending.v1',
    'anychess.cloud.status.v1',
  ],
  cloudRecoveryCopies: [
    'anychess.cloud.workspace.*',
    'anychess.cloud.backup.*',
    'anychess.cloud.lastBackup.v1',
    'anychess.cloud.backup.index.v1',
    'anychess.cloud.legacyGuest.v1',
  ],
  ephemeralSessions: [
    'anychess.gameSession.v1',
    'anychess.activitySessions.v1',
  ],
  deviceUiOnly: [
    'anychess.openings.treeExpanded.v1',
    'anychess.openings.librarySortMode.v1',
    'anychess.openings.treeUiPrefs.v1',
  ],
  /** Phone-local prefs that must not follow account backup/restore. */
  devicePreferences: [
    'anychess.device.preferences.v1',
    'anychess.preview.sqlite.activation.v1',
  ],
  personalBackupControl: [
    'anychess.personalBackup.restoreJournal.v1',
    'anychess.personalBackup.stagingDocs.v1',
    'anychess.personalBackup.cloudHold.v1',
    'anychess.personalBackup.lastExport.*',
  ],
  enginesAndEmbedded: [
    'Stockfish WASM/native binaries',
    'Openings SQLite corpus (read-only catalogue)',
    'Puzzle / culture banks shipped with the app',
  ],
  caches: [
    'In-memory game↔repertoire report cache',
    'Training-paths LRU',
    'Analysis / Stockfish session caches',
  ],
} as const;

export function isExcludedBackupKey(key: string): boolean {
  if (PERSONAL_BACKUP_EXCLUDED.secretsAndSessions.includes(key as never)) {
    return true;
  }
  if (PERSONAL_BACKUP_EXCLUDED.ephemeralSessions.includes(key as never)) {
    return true;
  }
  if (PERSONAL_BACKUP_EXCLUDED.deviceUiOnly.includes(key as never)) {
    return true;
  }
  if (PERSONAL_BACKUP_EXCLUDED.devicePreferences.includes(key as never)) {
    return true;
  }
  if (key.startsWith('anychess.personalBackup.')) return true;
  if (key.startsWith('anychess.cloud.workspace.')) return true;
  if (key.startsWith('anychess.cloud.backup.')) return true;
  if (key === 'anychess.cloud.lastBackup.v1') return true;
  if (key === 'anychess.cloud.legacyGuest.v1') return true;
  if (key.startsWith('@anychess/')) return true;
  if (key.startsWith('anychess.storage.pool.')) return true;
  return false;
}
