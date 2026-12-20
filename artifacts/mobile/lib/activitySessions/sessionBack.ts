import { tMsg } from '../i18n/tMsg.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { endActivity } from './endActivity.ts';

export type ActiveSessionBackKind = 'partie' | 'exercice';

export function activeSessionBackCopy(kind: ActiveSessionBackKind): {
  title: string;
  cancelLabel: string;
  confirmLabel: string;
} {
  if (kind === 'partie') {
    return {
      title: tMsg('activity.backPartieTitle'),
      cancelLabel: tMsg('common.cancel'),
      confirmLabel: tMsg('activity.quitCta'),
    };
  }
  return {
    title: tMsg('activity.backExerciceTitle'),
    cancelLabel: tMsg('common.cancel'),
    confirmLabel: tMsg('activity.backExerciceConfirm'),
  };
}

/**
 * End the session, then leave.
 * SQLite Essai marks the session ended synchronously and navigates immediately
 * so a stuck persist cannot trap the user on the screen. Disk removal continues.
 * Historical Preview still waits for the persist before leaving.
 */
export function leaveAfterEndingActivity(
  activityId: string | undefined,
  onLeave: () => void,
): Promise<void> {
  if (!activityId) {
    onLeave();
    return Promise.resolve();
  }
  if (isSqlitePreviewRuntime()) {
    void endActivity(activityId);
    onLeave();
    return Promise.resolve();
  }
  return endActivity(activityId).then(() => {
    onLeave();
  });
}

/** Shared confirm callback: discard the persisted session then leave. */
export function handleActiveSessionBackConfirm(
  activityId: string | undefined,
  onLeave: () => void,
): Promise<void> {
  return leaveAfterEndingActivity(activityId, onLeave);
}
