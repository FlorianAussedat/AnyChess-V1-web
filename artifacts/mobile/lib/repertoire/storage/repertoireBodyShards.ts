/**
 * Non-destructive soft externalization of large PGN bodies.
 *
 * When the repertoire JSON approaches practical AsyncStorage budgets, each
 * file’s `pgnText` can live in `anychess.repertoire.body.{fileId}.v1` while the
 * index document keeps a stub. Older fully-inline documents keep loading.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import type { RepertoireStoreSnapshot, StoredPgnFile } from './types.ts';

export const REPERTOIRE_SOFT_MAX_INLINE_BYTES = 1_500_000;
export const REPERTOIRE_BODY_KEY_PREFIX = 'anychess.repertoire.body.';

export type RepertoireBodyEnvelope = {
  version: 1;
  pgnText: string;
  updatedAt: string;
};

export function repertoireBodyKey(fileId: string): string {
  return `${REPERTOIRE_BODY_KEY_PREFIX}${fileId}.v1`;
}

export function isRepertoireBodyKey(key: string): boolean {
  return key.startsWith(REPERTOIRE_BODY_KEY_PREFIX) && key.endsWith('.v1');
}

const BODY_STUB = '';

function approxJsonBytes(snapshot: RepertoireStoreSnapshot): number {
  try {
    return JSON.stringify(snapshot).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function shouldExternalizeRepertoireBodies(
  snapshot: RepertoireStoreSnapshot,
): boolean {
  return approxJsonBytes(snapshot) >= REPERTOIRE_SOFT_MAX_INLINE_BYTES;
}

/** Prepare a snapshot for disk: optionally strip large pgn texts to stubs. */
export function projectRepertoireForStorage(
  snapshot: RepertoireStoreSnapshot,
  externalize: boolean,
): {
  index: RepertoireStoreSnapshot;
  bodies: Array<{ fileId: string; pgnText: string; updatedAt: string }>;
} {
  if (!externalize) {
    return { index: snapshot, bodies: [] };
  }
  const bodies: Array<{ fileId: string; pgnText: string; updatedAt: string }> = [];
  const files: StoredPgnFile[] = snapshot.files.map((file) => {
    const text = file.pgnText ?? '';
    if (!text) return file;
    bodies.push({
      fileId: file.id,
      pgnText: text,
      updatedAt: file.updatedAt || file.importedAt || new Date().toISOString(),
    });
    return { ...file, pgnText: BODY_STUB };
  });
  return {
    index: { ...snapshot, files },
    bodies,
  };
}

function readBodyPayload(raw: string | null): string | null {
  if (raw == null || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RepertoireBodyEnvelope>;
    if (parsed && typeof parsed.pgnText === 'string') return parsed.pgnText;
  } catch {
    /* legacy plain-text body */
  }
  return raw;
}

/** Hydrate stubs from external body keys (missing keys leave empty text). */
export async function hydrateRepertoireBodies(
  storage: KeyValueStorage,
  snapshot: RepertoireStoreSnapshot,
): Promise<RepertoireStoreSnapshot> {
  const files: StoredPgnFile[] = [];
  for (const file of snapshot.files) {
    if (file.pgnText && file.pgnText.length > 0) {
      files.push(file);
      continue;
    }
    try {
      const raw = await storage.getItem(repertoireBodyKey(file.id));
      const text = readBodyPayload(raw);
      if (text != null && text.length > 0) {
        files.push({ ...file, pgnText: text });
        continue;
      }
    } catch {
      /* keep stub */
    }
    files.push(file);
  }
  return { ...snapshot, files };
}

export async function writeRepertoireBodyShards(
  storage: KeyValueStorage,
  bodies: readonly { fileId: string; pgnText: string; updatedAt: string }[],
): Promise<void> {
  for (const body of bodies) {
    const key = repertoireBodyKey(body.fileId);
    const envelope: RepertoireBodyEnvelope = {
      version: 1,
      pgnText: body.pgnText,
      updatedAt: body.updatedAt,
    };
    const encoded = JSON.stringify(envelope);
    if (storage.updateItem) {
      await storage.updateItem(key, () => encoded);
    } else {
      await storage.setItem(key, encoded);
    }
  }
}
