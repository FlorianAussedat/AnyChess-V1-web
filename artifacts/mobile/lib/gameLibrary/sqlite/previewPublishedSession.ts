/**
 * Published Preview workspace port for personal backup / restore / import resume.
 * Never stamps fixture.02c and never enters the Rehearsal session.
 */
import type { RecoveryPort, ScorePort } from './workspaceRecovery.ts';
import { isPreviewPublishedLibraryRuntime } from './publishedAdmission.ts';

let previewPort: RecoveryPort | null = null;

export function previewScorePort(): ScorePort {
  return {
    snapshot: async (owner) => {
      const { snapshotScoreForBackup } = await import('../../openingScore/store.ts');
      return snapshotScoreForBackup(owner);
    },
    stage: async (owner, id, events) => {
      const { stageScoreRestore } = await import('../../openingScore/store.ts');
      await stageScoreRestore(owner, id, events);
    },
    commit: async (owner, id, generation, expected) => {
      const { commitScoreRestore } = await import('../../openingScore/store.ts');
      await commitScoreRestore(owner, id, generation, expected);
    },
  };
}

export function getPreviewPublishedPort(): RecoveryPort | null {
  if (!isPreviewPublishedLibraryRuntime()) return null;
  return previewPort;
}

export function setPreviewPublishedPort(port: RecoveryPort | null): void {
  previewPort = port;
}

export function clearPreviewPublishedSession(): void {
  previewPort = null;
}

/** Rehearsal first; Preview published port only when flags admit it. */
export async function getPublishedWorkspacePort(): Promise<RecoveryPort | null> {
  const { getProductRehearsalPort } = await import('./productRehearsalSession.ts');
  return getProductRehearsalPort() ?? getPreviewPublishedPort();
}
