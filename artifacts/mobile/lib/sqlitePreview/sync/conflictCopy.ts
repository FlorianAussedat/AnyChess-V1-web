/**
 * Deterministic copies used when two incompatible contents must both survive.
 * The same decision never creates a second copy.
 */
import { sha256Bytes } from '../backupDigest.ts';
import {
  annotationId,
  decodeLibraryPayload,
  encodeLibraryPayload,
  type AnnotationPayload,
  type FolderPayload,
  type GamePayload,
} from './payload.ts';

export const COPY_NAME_SUFFIX = ' (copie)';

export async function copyEntityId(resolutionId: string, sourceVersionId: string, kind: string): Promise<string> {
  const digest = await sha256Bytes(new TextEncoder().encode(`${resolutionId}\n${sourceVersionId}\n${kind}`));
  return `copy_${digest.slice(0, 32)}`;
}

export function copyDisplayName(name: string | null | undefined): string {
  const base = (name ?? '').trim() || 'Sans titre';
  return base.endsWith(COPY_NAME_SUFFIX) ? base : `${base}${COPY_NAME_SUFFIX}`;
}

export function rewriteGameCopy(payload: string, sourceId: string, copyId: string): GamePayload {
  const game = decodeLibraryPayload('game', sourceId, payload) as GamePayload;
  return { ...game, id: copyId, displayName: copyDisplayName(game.displayName) };
}

export function rewriteFolderCopy(payload: string, sourceId: string, copyId: string): FolderPayload {
  const folder = decodeLibraryPayload('folder', sourceId, payload) as FolderPayload;
  return { ...folder, id: copyId, name: copyDisplayName(folder.name), systemKey: null };
}

export function rewriteAnnotationCopy(payload: string, sourceId: string, copyGameId: string): { id: string; payload: AnnotationPayload } {
  const note = decodeLibraryPayload('annotation', sourceId, payload) as AnnotationPayload;
  return { id: annotationId(copyGameId, note.ply), payload: { ...note, gameId: copyGameId } };
}

export function encodeCopy(payload: GamePayload | FolderPayload | AnnotationPayload): string {
  return encodeLibraryPayload(payload);
}
