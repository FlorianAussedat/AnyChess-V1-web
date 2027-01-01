/**
 * Presentation model for a future resolution screen.
 * Labels stay free of tombstone, payload, outbox, digest, RPC and op_id.
 */
import type { ResolutionChoice } from './conflictState.ts';

export const CONFLICT_LABELS = {
  gameEditedTwoDevices: 'Cette partie a été modifiée sur deux appareils.',
  gameDeletedWhileEdited: 'Cette partie a été supprimée sur un autre appareil pendant que vous la modifiiez.',
  commentEditedTwoDevices: 'Ce commentaire a été modifié sur deux appareils.',
  folderEditedTwoDevices: 'Ce dossier a été modifié sur deux appareils.',
  keepBoth: 'Conserver les deux versions',
  keepMine: 'Garder ma version',
  keepRemote: 'Garder la version de l’autre appareil',
  decideLater: 'Décider plus tard',
  mergeAvailable: 'Les modifications peuvent être combinées.',
  newVersionAvailable: 'Une nouvelle modification est disponible. Vérifiez les versions avant de continuer.',
  waitingToSend: 'Votre choix est enregistré. Il reste à l’envoyer.',
  copyCreated: 'Une copie a été créée pour conserver l’autre version.',
  deletionKept: 'La suppression est conservée. Le contenu modifié reste disponible.',
} as const;

export type ConflictPresentation = {
  title: string;
  entityLabel: string;
  localLabel: string;
  remoteLabel: string;
  deletionInvolved: boolean;
  recommended: ResolutionChoice;
  choices: Array<{ id: ResolutionChoice; label: string }>;
  notice: string | null;
  pendingSend: boolean;
};

export function presentConflict(input: {
  entityKind: string;
  displayName: string | null;
  localDeleted: boolean;
  remoteDeleted: boolean;
  mergePossible: boolean;
  stale: boolean;
  pendingSend: boolean;
  versionCount: number;
  needsSelection?: boolean;
  missingLocal?: boolean;
  missingRemote?: boolean;
  restoredCopy?: boolean;
  recoveryNotice?: string;
}): ConflictPresentation {
  const deletionInvolved = input.localDeleted || input.remoteDeleted;
  const title = deletionInvolved
    ? CONFLICT_LABELS.gameDeletedWhileEdited
    : input.entityKind === 'annotation'
      ? CONFLICT_LABELS.commentEditedTwoDevices
      : input.entityKind === 'folder'
        ? CONFLICT_LABELS.folderEditedTwoDevices
        : CONFLICT_LABELS.gameEditedTwoDevices;
  const both = input.entityKind!=='annotation' || !(deletionInvolved || input.missingLocal || input.missingRemote);
  const recommended: ResolutionChoice = input.needsSelection ? 'defer' : input.mergePossible ? 'merge' : both ? 'keep_both' : 'defer';
  return {
    title,
    entityLabel: input.displayName?.trim() || (input.entityKind === 'folder' ? 'Dossier' : input.entityKind === 'annotation' ? 'Commentaire' : 'Partie'),
    localLabel: input.localDeleted ? 'Supprimée sur cet appareil' : 'Version de cet appareil',
    remoteLabel: input.remoteDeleted ? 'Supprimée sur l’autre appareil' : 'Version de l’autre appareil',
    deletionInvolved,
    recommended,
    choices: input.needsSelection ? [{ id: 'defer', label: CONFLICT_LABELS.decideLater }] : [
      ...(both ? [{ id: 'keep_both' as const, label: CONFLICT_LABELS.keepBoth }] : []),
      ...(!input.missingLocal && !input.restoredCopy ? [{ id: 'keep_local' as const, label: CONFLICT_LABELS.keepMine }] : []),
      ...(!input.missingRemote && !input.restoredCopy ? [{ id: 'keep_remote' as const, label: CONFLICT_LABELS.keepRemote }] : []),
      ...(input.mergePossible ? [{ id: 'merge' as const, label: CONFLICT_LABELS.mergeAvailable }] : []),
      { id: 'defer', label: CONFLICT_LABELS.decideLater },
    ],
    notice: input.recoveryNotice ? input.recoveryNotice : input.needsSelection ? 'Toutes les versions sont conservées. Leur examen individuel reste nécessaire.' : input.stale ? CONFLICT_LABELS.newVersionAvailable : input.pendingSend ? CONFLICT_LABELS.waitingToSend : input.versionCount > 2 ? 'Plusieurs versions distinctes sont conservées.' : null,
    pendingSend: input.pendingSend,
  };
}
