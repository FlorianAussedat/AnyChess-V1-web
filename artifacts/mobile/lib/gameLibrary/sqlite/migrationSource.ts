import { sharedValueParts } from '../../storage/sharedDocuments.ts';
import { snapshotReferences, SNAPSHOT_CHUNK_SIZE } from '../../storage/snapshotStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { readStorageSchemaVersion } from '../../storage/schemaVersion.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../../cloud/syncableKeys.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import { parseHistorical, historicalLibrary, requireProof as check } from './historicalLibrary.ts';
import { sha256Hex } from './fingerprints.ts';
import { getActivePerfProbe } from '../../storageLab/perfProbe.ts';

export const sourceKey = StorageKeys.gameLibrary.key;
export async function inventory(kv: KeyValueStorage) {
  check(kv.getAllKeys, 'unreadable');
  const keys = await kv.getAllKeys();
  return {
    active: keys.includes(sourceKey),
    parked: keys.filter((k) => /^anychess\.cloud\.workspace\..+\.v1$/.test(k)),
    backups: keys.filter((k) =>
      /^anychess\.(cloud\.backup\.|personalBackup\.|cloud\.legacyGuest)/.test(k),
    ),
    fragments: keys.filter((k) => k.includes('.chunks.')),
  };
}
export async function identity(kv: KeyValueStorage, owner: string) {
  check((await readStorageSchemaVersion(kv)) === 2, 'storage_version');
  check(kv.getAllKeys, 'unreadable');
  const keys = await kv.getAllKeys();
  const read = async (key: string) => {
    const raw = await kv.getItem(key);
    check((raw !== null) === keys.includes(key), 'unreadable');
    return raw;
  };
  const active = await read(CLOUD_ACTIVE_USER_KEY),
    session = await read(CLOUD_SESSION_KEY);
  check(owner.trim() && (active ?? 'guest') === owner, 'owner_changed');
  if (owner === 'guest') check(session === null, 'owner_changed');
  else {
    const auth = session && JSON.parse(session);
    check(
      auth?.user?.id === owner &&
        typeof auth.user.email === 'string' &&
        typeof auth.accessToken === 'string' &&
        auth.accessToken.trim(),
      'owner_changed',
    );
  }
  const generation = await read('anychess.cloud.workspaceGeneration.v1');
  if (generation !== null) check(JSON.parse(generation)?.ownerId === owner, 'owner_changed');
  check(
    !keys.some(
      (k) =>
        /^anychess\.personalBackup\.(restoreJournal|stagingDocs|cloudHold|keepLocalReplaceIntent)\./.test(
          k,
        ) || k === 'anychess.account.deletion.pending.v1',
    ),
    'restore_pending',
  );
  return generation;
}
export function safeFailure(error: unknown) {
  const m = error instanceof Error ? error.message : '';
  if (/CursorWindow|too large|SQLITE_TOOBIG/i.test(m)) return 'native_limit';
  if (/SQLITE_FULL|ENOSPC|disk is full/i.test(m)) return 'disk_full';
  if (/SQLITE_BUSY|locked/i.test(m)) return 'locked';
  if (/out of memory|SQLITE_NOMEM/i.test(m)) return 'memory';
  if (/^(shared_|snapshot_)/.test(m)) return 'corrupt';
  return [
    'corrupt',
    'unreadable',
    'absent',
    'modified_during_copy',
    'restore_pending',
    'storage_version',
    'owner_changed',
    'journal_conflict',
    'generation_changed',
    'schema',
    'count_mismatch',
    'batch_mismatch',
    'digest_mismatch',
    'projection_mismatch',
    'foreign_key',
    'integrity',
    'record_too_large',
    'native_limit',
    'disk_full',
    'locked',
    'memory',
    'synthetic_only',
    'consumer_suspended',
    'backend_invalid',
    'interrupted',
  ].includes(m)
    ? m
    : 'unreadable';
}

async function* parts(kv: KeyValueStorage, root: string) {
  const legacy = snapshotReferences(sourceKey, root);
  if (!legacy) {
    yield* sharedValueParts(kv, root);
    return;
  }
  check(legacy.length <= 96 * 1024 * 1024, 'native_limit');
  let length = 0,
    hash = 2166136261;
  for (const key of legacy.keys) {
    const text = await kv.getItem(key);
    check(text !== null && text.length <= SNAPSHOT_CHUNK_SIZE);
    length += text.length;
    check(length <= legacy.length);
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    yield text;
  }
  check(length === legacy.length && hash >>> 0 === legacy.hash);
}

// Initial JSON decoding still needs the logical document. On the final pass
// authenticate the ordered decoded parts without assembling another library.
export async function source(kv: KeyValueStorage, revision?: string) {
  const probe = getActivePerfProbe();
  const read = async () => {
    const root = await kv.getItem(sourceKey);
    if (root === null) {
      check(!(await inventory(kv)).active, 'unreadable');
      throw Error(revision ? 'modified_during_copy' : 'absent');
    }
    check(root.length <= 96 * 1024 * 1024, 'native_limit');
    const chunks: string[] = [];
    const hashes: string[] = [];
    let sourceUtf16Units = 0;
    for await (const part of parts(kv, root)) {
      hashes.push(await sha256Hex(part));
      sourceUtf16Units += part.length;
      if (!revision) chunks.push(part);
    }
    check(root === (await kv.getItem(sourceKey)), 'modified_during_copy');
    const proof = await sha256Hex(JSON.stringify(hashes));
    if (revision) {
      check(proof === revision, 'modified_during_copy');
      return {
        proof,
        lib: null as ReturnType<typeof historicalLibrary> | null,
        digest: '',
        sourceUtf16Units,
        sourceUtf8Bytes: 0,
        text: null as string | null,
      };
    }
    const text = chunks.join('');
    chunks.length = 0;
    const digest = hashes.length === 1 ? hashes[0] : await sha256Hex(text);
    return { proof, digest, text, sourceUtf16Units, sourceUtf8Bytes: 0, lib: null };
  };
  const readResult = probe ? await probe.span('read_source', read) : await read();
  if (revision) {
    return {
      proof: readResult.proof,
      lib: null,
      digest: '',
      sourceUtf16Units: readResult.sourceUtf16Units,
      sourceUtf8Bytes: 0,
    };
  }
  const text = readResult.text;
  check(typeof text === 'string', 'corrupt');
  const decode = () => {
    try {
      const lib = historicalLibrary(parseHistorical(text));
      return {
        proof: readResult.proof,
        digest: readResult.digest,
        lib,
        sourceUtf16Units: readResult.sourceUtf16Units,
        sourceUtf8Bytes: utf8ByteLength(text),
      };
    } catch {
      throw Error('corrupt');
    }
  };
  return probe ? probe.span('decode_validate', decode) : decode();
}
