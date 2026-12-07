/**
 * Lot 10 — workspace generation barrier.
 * After keep-local (choice A), bump generation so an older device cannot
 * silently re-populate cloud with a pre-replace snapshot.
 *
 * A bump is always strictly greater than BOTH local and known remote generations.
 * Restoring an older backup must never lower the live generation.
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

/** Next generation strictly above every known generation (local + remotes). */
export function nextWorkspaceGeneration(
  ...sources: Array<WorkspaceGenerationDoc | null | undefined | number>
): number {
  let max = 0;
  for (const source of sources) {
    if (source == null) continue;
    const value =
      typeof source === 'number' ? source : source.generation;
    if (Number.isFinite(value) && value > max) max = Math.floor(value);
  }
  return max + 1;
}

/**
 * Raise local generation to at least `floor` without ever decreasing it.
 * Used when applying a restored backup that may carry an older generation.
 */
export async function ensureWorkspaceGenerationAtLeast(
  storage: KeyValueStorage,
  ownerId: string,
  floor: number,
  reason: string,
): Promise<WorkspaceGenerationDoc> {
  const prev = await readWorkspaceGeneration(storage);
  const target = Math.max(prev?.generation ?? 0, Math.max(0, Math.floor(floor)));
  // Already at/above floor — do not rewrite (avoids inventing a gen doc on empty restores).
  if ((prev?.generation ?? 0) >= target) {
    return (
      prev ?? {
        version: 1,
        generation: 0,
        updatedAtIso: new Date().toISOString(),
        ownerId,
        reason,
      }
    );
  }
  const next: WorkspaceGenerationDoc = {
    version: 1,
    generation: target,
    updatedAtIso: new Date().toISOString(),
    ownerId,
    reason,
  };
  await storage.setItem(WORKSPACE_GENERATION_DOC_KEY, JSON.stringify(next));
  return next;
}

export async function bumpWorkspaceGeneration(
  storage: KeyValueStorage,
  ownerId: string,
  reason: string,
  remoteFloor?: number | null,
): Promise<WorkspaceGenerationDoc> {
  const prev = await readWorkspaceGeneration(storage);
  const next: WorkspaceGenerationDoc = {
    version: 1,
    generation: nextWorkspaceGeneration(prev, remoteFloor ?? 0),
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
