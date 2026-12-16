import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  isOpeningsCorpusStorageKey,
  applyCorpusKvWrite,
} from '../../openingsSqlite/openingsCorpus.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { control, keep, recover, setControl } from './recoveryBlobs.ts';
import { isExtendedSyncableStorageKey } from '../../cloud/syncableKeys.ts';

async function snapshot(tx: Db) {
  const docs: Record<string, string> = {};
  let cursor = '';
  for (;;) {
    const rows = await tx.getAll<{ key: string; value: string }>(
      'SELECT key,value FROM kv_docs WHERE key>? ORDER BY key LIMIT 32',
      [cursor],
    );
    for (const { key, value } of rows) {
      check(isOpeningsCorpusStorageKey(key) && isExtendedSyncableStorageKey(key), 'unowned_corpus');
      docs[key] = value;
      cursor = key;
    }
    if (rows.length < 32) break;
  }
  return docs;
}

// Only sealed synthetic spaces. Never infer a missing parked corpus from an
// account name, a session token or a previous crash.
export async function parkAndLoad(tx: Db, from: string, to: string) {
  check(
    (await tx.getFirst("SELECT value FROM meta WHERE key='fixture.02c'"))?.value === 'isolated',
    'synthetic_only',
  );
  const { inspectCorpus } = await import('../../storage/runStorageMigrations.ts');
  await inspectCorpus(tx);
  const docs = await snapshot(tx);
  const original = await keep(tx, from, JSON.stringify({ owner: from, docs }));
  const destination = await control(tx, to, 'parked_corpus');
  check(destination || Object.keys(docs).length === 0, 'parked_corpus_missing');
  const target = destination
    ? JSON.parse(await recover(tx, to, destination))
    : { owner: to, docs: {} };
  check(target.owner === to, 'owner_changed');
  await setControl(tx, from, 'parked_corpus', original);
  const index = StorageKeys.repertoires.key;
  // The active projection may be replaced only after sealing the previous copy.
  // Never allow missing PGN bodies to inherit bytes from the previous owner.
  for (const key of Object.keys(docs)) if (key !== index) await applyCorpusKvWrite(tx, key, null);
  if (docs[index]) await applyCorpusKvWrite(tx, index, null);
  for (const key of Object.keys(target.docs).sort(
    (a, b) => Number(b === index) - Number(a === index),
  )) {
    check(isOpeningsCorpusStorageKey(key) && isExtendedSyncableStorageKey(key), 'unowned_corpus');
    await applyCorpusKvWrite(tx, key, target.docs[key]);
  }
  await inspectCorpus(tx);
  const actual = await snapshot(tx);
  check(JSON.stringify(actual) === JSON.stringify(target.docs), 'projection_mismatch');
}
