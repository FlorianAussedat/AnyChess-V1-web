import type { GameLibrarySnapshot, ImportedChessGame } from '../types.ts';
import { ensureUnfiledGameFolderInSnapshot, isUnfiledGameFolder } from '../unfiledFolder.ts';
import { collectDescendantFolderIds, newLibraryFolderId } from '../folders.ts';
import { sourceKey } from './migrationSource.ts';
import { parseHistorical, historicalLibrary, requireProof as check } from './historicalLibrary.ts';
import { buildEnvelope, encodeBackupFile } from '../../personalBackup/format.ts';
import { buildBackupInventory } from '../../personalBackup/inventory.ts';
import {
  workspaceBackup,
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  type RecoveryPort,
} from './workspaceRecovery.ts';

export type Edit =
  | { kind: 'unfiled' }
  | { kind: 'createFolder'; name: string; parentId: string | null }
  | { kind: 'renameFolder'; id: string; name: string }
  | { kind: 'deleteFolder'; id: string; contents: boolean }
  | { kind: 'move'; id: string; folderId: string | null }
  | { kind: 'delete'; id: string }
  | { kind: 'add'; games: ImportedChessGame[] };

// Deliberately expensive, isolated compatibility path. A mutation never
// rewrites a published archive or invalidates its existing migration proof.
export async function applyRehearsalEdit(
  port: RecoveryPort,
  edit: Edit,
  assertCurrent: () => Promise<void>,
) {
  await assertCurrent();
  const safety = await workspaceBackup(port);
  await assertCurrent();
  const snapshot: GameLibrarySnapshot = parseHistorical(safety.envelope.docs[sourceKey]!);
  check(snapshot.version === 2, 'consumer_suspended');
  const { games, folders } = snapshot;
  const deleted = new Set(snapshot.syncDeletedIds);
  const now = Date.now();
  const unfiled = () => {
    const next = ensureUnfiledGameFolderInSnapshot(snapshot.folders);
    snapshot.folders = next.folders;
    return next.unfiled.id;
  };
  let id =
    edit.kind === 'unfiled' || edit.kind === 'add' || edit.kind === 'createFolder' ? '' : edit.id;
  switch (edit.kind) {
    case 'unfiled':
      id = unfiled();
      break;
    case 'createFolder':
      id = newLibraryFolderId();
      folders.push({
        id,
        name: edit.name.trim(),
        parentId: edit.parentId,
        createdAt: now,
        updatedAt: now,
      });
      break;
    case 'renameFolder': {
      const folder = folders.find((f) => f.id === id);
      check(folder && !isUnfiledGameFolder(folder), 'folder_locked');
      folder.name = edit.name.trim();
      folder.updatedAt = now;
      break;
    }
    case 'deleteFolder': {
      check(
        folders.some((f) => f.id === id),
        'folder_missing',
      );
      const ids = new Set(collectDescendantFolderIds(folders, id));
      check(!folders.some((f) => ids.has(f.id) && isUnfiledGameFolder(f)), 'folder_locked');
      ids.forEach((k) => deleted.add(k));
      snapshot.folders = folders.filter((f) => !ids.has(f.id));
      for (const game of games)
        if (game.folderId && ids.has(game.folderId)) {
          if (edit.contents) deleted.add(game.id);
          else {
            game.folderId = unfiled();
            game.updatedAt = now;
          }
        }
      break;
    }
    case 'move': {
      const game = games.find((g) => g.id === id);
      check(game, 'game_missing');
      game.folderId = edit.folderId ?? unfiled();
      game.updatedAt = now;
      break;
    }
    case 'delete':
      check(
        games.some((g) => g.id === id),
        'game_missing',
      );
      deleted.add(id);
      break;
    case 'add':
      for (const game of edit.games) {
        check(!deleted.has(game.id), 'deleted_id');
        games.push({ ...game, folderId: game.folderId ?? unfiled() });
      }
      break;
  }
  if (edit.kind === 'delete' || edit.kind === 'deleteFolder') {
    snapshot.games = games.filter((g) => !deleted.has(g.id));
    snapshot.syncDeletedIds = [...deleted];
  }
  const text = JSON.stringify(snapshot);
  historicalLibrary(parseHistorical(text));
  const docs = { ...safety.envelope.docs, [sourceKey]: text };
  const target = await buildEnvelope({
    docs,
    inventory: buildBackupInventory(docs),
    accountScope: { ownerId: port.owner },
    scoreJournal: safety.envelope.scoreJournal,
  });
  await assertCurrent();
  await prepareWorkspaceRestore(port, encodeBackupFile(target), safety);
  const result = await resumeWorkspaceRestore(port);
  return { id, snapshot, epoch: safety.epoch, generation: result.generation };
}
