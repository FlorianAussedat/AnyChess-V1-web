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

/**
 * Records the user's explicit answer and returns the resulting state.
 * Once the first publication is completed, the answer is no longer taken and
 * `completed` is returned. A batch already sent before a deferral still lands.
 */
export async function decidePublicationConsent(db: OpeningsSqlDatabase, ownerId: string, decision: ConsentDecision): Promise<ConsentState> {
  return db.withTransaction(async (tx) => {
    if ((await readPublicationConsent(tx, ownerId)) === 'completed') return 'completed';
    const next = decision === 'grant' ? 'granted' : 'deferred';
    await writePublicationConsent(tx, ownerId, next);
    return next;
  });
}

/** Moves the consent only if it is still in the expected state. Returns the current state. */
export async function advancePublicationConsent(
  db: OpeningsSqlDatabase, ownerId: string, from: ConsentState, to: ConsentRecord['state'],
): Promise<ConsentState> {
  return db.withTransaction(async (tx) => {
    const current = await readPublicationConsent(tx, ownerId);
    if (current !== from) return current;
    await writePublicationConsent(tx, ownerId, to);
    return to;
  });
}

export function consentWithheld(state: ConsentState): boolean {
  return state === 'pending' || state === 'deferred';
}
