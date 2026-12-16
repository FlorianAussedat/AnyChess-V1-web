import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Hex } from './fingerprints.ts';
import { requireProof as check } from './historicalLibrary.ts';

export async function control(tx: Db, owner: string, key: string) {
  return (
    await tx.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      [owner, key],
    )
  )?.value;
}
export function setControl(tx: Db, owner: string, key: string, value: string) {
  return tx.run(
    'INSERT INTO game_library_meta VALUES(?,0,?,?) ON CONFLICT(workspace_id,generation,key) DO UPDATE SET value=excluded.value',
    [owner, key, value],
  );
}
// Content-addressed private copies. Never repair or overwrite a damaged copy.
export async function keep(tx: Db, owner: string, value: string) {
  const digest = await sha256Hex(value);
  const key = 'recovery.' + digest;
  if ((await control(tx, owner, key)) === undefined) {
    let n = 0;
    for (let i = 0; i < value.length;) {
      let end = Math.min(value.length, i + 32768);
      if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
      await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
        owner,
        key + '.' + n++,
        value.slice(i, end),
      ]);
      i = end;
    }
    check(n > 0 && n <= 4096, 'record_too_large');
    await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [owner, key, String(n)]);
  }
  check((await recover(tx, owner, digest)) === value, 'digest_mismatch');
  return digest;
}
export async function recover(tx: Db, owner: string, digest: string) {
  check(/^[0-9a-f]{64}$/.test(digest), 'recovery_invalid');
  const key = 'recovery.' + digest;
  const count = Number(await control(tx, owner, key));
  check(Number.isSafeInteger(count) && count > 0 && count <= 4096, 'archive_unavailable');
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const part = await control(tx, owner, key + '.' + i);
    check(part && part.length <= 32768, 'archive_incomplete');
    parts.push(part);
  }
  const text = parts.join('');
  check((await sha256Hex(text)) === digest, 'digest_mismatch');
  return text;
}
