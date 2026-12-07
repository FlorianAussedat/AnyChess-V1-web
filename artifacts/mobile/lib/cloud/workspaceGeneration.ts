/**
 * Lot 10 — workspace generation barrier.
 * After keep-local (choice A), bump generation so an older device cannot
 * silently re-populate cloud with a pre-replace snapshot.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';

export const WORKSPACE_GENERATION_DOC_KEY = 'anychess.cloud.workspaceGeneration.v1';

export type WorkspaceGenerationDoc = {
  version: 1;
  generation: number;
  updatedAtIso: string;
  /** Owner that performed the last bump (account id). */
  ownerId: string;
  reason?: string;
};

export function parseWorkspaceGeneration(
  raw: string | null | undefined,
): WorkspaceGenerationDoc | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceGenerationDoc>;
    if (
      parsed.version !== 1 ||
      typeof parsed.generation !== 'number' ||
      !Number.isFinite(parsed.generation) ||
      parsed.generation < 0 ||
      typeof parsed.updatedAtIso !== 'string' ||
      typeof parsed.ownerId !== 'string'
    ) {
      return null;
    }
    return {
      version: 1,
      generation: Math.floor(parsed.generation),
      updatedAtIso: parsed.updatedAtIso,
      ownerId: parsed.ownerId,
      reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
    };
  } catch {
    return null;
  }
}

export async function readWorkspaceGeneration(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<WorkspaceGenerationDoc | null> {
  return parseWorkspaceGeneration(await storage.getItem(WORKSPACE_GENERATION_DOC_KEY));
}

export async function bumpWorkspaceGeneration(
  storage: KeyValueStorage,
  ownerId: string,
  reason: string,
): Promise<WorkspaceGenerationDoc> {
  const prev = await readWorkspaceGeneration(storage);
  const next: WorkspaceGenerationDoc = {
    version: 1,
    generation: (prev?.generation ?? 0) + 1,
    updatedAtIso: new Date().toISOString(),
    ownerId,
    reason,
  };
  await storage.setItem(WORKSPACE_GENERATION_DOC_KEY, JSON.stringify(next));
  return next;
}

/**
 * True when remote generation is strictly ahead of local — local must not
 * push a full replace of older content without an explicit guided decision.
 */
export function remoteGenerationBlocksPush(
  local: WorkspaceGenerationDoc | null,
  remote: WorkspaceGenerationDoc | null,
): boolean {
  if (!remote) return false;
  const localGen = local?.generation ?? 0;
  return remote.generation > localGen;
}
