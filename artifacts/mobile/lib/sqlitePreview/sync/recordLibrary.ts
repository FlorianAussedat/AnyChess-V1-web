import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { recordSyncMutation, syncMutationFault } from './outbox.ts';
import type { SyncOpKind } from './schema.ts';

export async function recordLibrarySync(
  db: OpeningsSqlDatabase,
  input: {
    ownerId: string;
    entityKind: 'folder' | 'game' | 'annotation';
    entityId: string;
    opKind: SyncOpKind;
    localRevision: number;
    payload: unknown;
    parentId?: string | null;
  },
): Promise<void> {
  if (syncMutationFault() === 'mutation') {
    throw new Error('sqlitepreview_sync_mutation_failed');
  }
  await recordSyncMutation(db, {
    ownerId: input.ownerId,
    entityKind: input.entityKind,
    entityId: input.entityId,
    opKind: input.opKind,
    localRevision: input.localRevision,
    payload: JSON.stringify(input.payload),
    parentId: input.parentId,
  });
}
