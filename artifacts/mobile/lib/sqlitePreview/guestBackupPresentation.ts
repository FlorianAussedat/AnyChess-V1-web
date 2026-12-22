/** Display helpers for SQLite Essai backup cards. Technical ids stay internal. */

export function backupSavedAtMs(id: string, modifiedAtMs: number | null): number | null {
  const match = /^gen-(\d{12,})(?:-|$)/.exec(id);
  if (match) {
    const stamped = Number(match[1]);
    if (Number.isFinite(stamped) && stamped > 1_600_000_000_000) return stamped;
  }
  if (typeof modifiedAtMs === 'number' && Number.isFinite(modifiedAtMs) && modifiedAtMs > 0) {
    return modifiedAtMs;
  }
  return null;
}

export function formatBackupWhen(savedAtMs: number | null, language: string, unknownLabel: string): string {
  if (savedAtMs == null) return unknownLabel;
  try {
    return new Date(savedAtMs).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return unknownLabel;
  }
}
