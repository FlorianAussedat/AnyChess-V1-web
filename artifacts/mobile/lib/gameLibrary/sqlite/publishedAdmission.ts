/**
 * Published-library admission for Lab / Rehearsal / Node fixtures and for a
 * real Preview install. Preview never uses the synthetic `fixture.02c` seal
 * and never impersonates the Rehearsal runtime.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { rehearsalKind, type RehearsalKind } from './isolatedRuntime.ts';
import {
  isPreviewAppClient,
  isPreviewLibrarySqliteMigrateEnabled,
  isPreviewLibrarySqliteSyncEnabled,
} from './previewLibrarySqliteActivation.ts';

export type PublishedWorkspaceKind = RehearsalKind | 'android_preview_isolated';

export function isPreviewPublishedLibraryRuntime(): boolean {
  if (!isPreviewAppClient()) return false;
  return isPreviewLibrarySqliteMigrateEnabled() || isPreviewLibrarySqliteSyncEnabled();
}

export function publishedWorkspaceKind(kv: KeyValueStorage): PublishedWorkspaceKind {
  // Preview published runtime wins even on Node MemoryKV. Otherwise rehearsalKind
  // would classify the harness as `node` and restore would demand fixture.02c.
  if (isPreviewPublishedLibraryRuntime()) return 'android_preview_isolated';
  return rehearsalKind(kv);
}

export async function fixtureSealPresent(tx: Db): Promise<boolean> {
  return (
    (await tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', ['fixture.02c']))
      ?.value === 'isolated'
  );
}

/**
 * Lab / Rehearsal / Node keep requiring `fixture.02c=isolated`.
 * Preview published libraries require the reviewed flags and a real install
 * (no synthetic seal). A sealed synthetic DB on Preview stays refused.
 */
export async function assertPublishedLibraryAdmission(tx: Db): Promise<void> {
  const sealed = await fixtureSealPresent(tx);
  if (isPreviewPublishedLibraryRuntime()) {
    check(!sealed, 'synthetic_only');
    return;
  }
  check(sealed, 'synthetic_only');
}
