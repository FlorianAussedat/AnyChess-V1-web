/**
 * Durable consent for the first publication of a local library.
 * It is bound to one account, one application, one installation, one local
 * library and one restore epoch. Nothing but an explicit decision grants it.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_META } from '../../constants.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { assertSyncScope } from '../outbox.ts';
import { SYNC_META_INSTALL_ID, SYNC_META_RESTORE_EPOCH } from '../schema.ts';

export const SYNC_META_CONSENT = 'remote_consent';

export type ConsentState = 'not_requested' | 'pending' | 'deferred' | 'granted' | 'completed';
export type ConsentDecision = 'grant' | 'defer';

type ConsentRecord = {
  ownerId: string;
  appId: string;
  installId: string;
  spaceId: string;
  restoreEpoch: number;
  state: Exclude<ConsentState, 'not_requested'>;
};

async function scopeOf(db: OpeningsSqlDatabase, ownerId: string): Promise<Omit<ConsentRecord, 'state'>> {
  const scope = await assertSyncScope(db, ownerId);
  const space = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.spaceId]);
  return {
    ownerId: scope.ownerId,
    appId: scope.appId,
    installId: (await readSyncMeta(db, SYNC_META_INSTALL_ID)) ?? '',
    spaceId: space?.value ?? '',
    restoreEpoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0'),
  };
}

export async function readPublicationConsent(db: OpeningsSqlDatabase, ownerId: string): Promise<ConsentState> {
  const scope = await scopeOf(db, ownerId);
  const raw = await readSyncMeta(db, SYNC_META_CONSENT);
  if (!raw) return 'not_requested';
  let record: ConsentRecord;
  try {
    record = JSON.parse(raw) as ConsentRecord;
  } catch {
    return 'not_requested';
  }
  const same = (Object.keys(scope) as Array<keyof typeof scope>).every((k) => record[k] === scope[k]);
  return same ? record.state : 'not_requested';
}

export async function writePublicationConsent(db: OpeningsSqlDatabase, ownerId: string, state: ConsentRecord['state']): Promise<void> {
  const record: ConsentRecord = { ...(await scopeOf(db, ownerId)), state };
  await writeSyncMeta(db, SYNC_META_CONSENT, JSON.stringify(record));
}

/** Records the user's explicit answer. */
export async function decidePublicationConsent(db: OpeningsSqlDatabase, ownerId: string, decision: ConsentDecision): Promise<void> {
  await db.withTransaction(async (tx) => {
    if ((await readPublicationConsent(tx, ownerId)) === 'completed') return;
    await writePublicationConsent(tx, ownerId, decision === 'grant' ? 'granted' : 'deferred');
  });
}
