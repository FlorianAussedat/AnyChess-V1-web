import type { Point } from '../gameLibrary/sqlite/migrationCoordinator.ts';

/**
 * Forced process death cannot be automated reliably inside the same JS runtime.
 * This guide drives a manual Pixel recipe: arm the interrupt, force-stop the app,
 * relaunch, and verify resume.
 */
export type InterruptStep = {
  id: string;
  titleFr: string;
  titleEn: string;
  kind: 'prepare' | 'wait_stage' | 'force_stop' | 'relaunch' | 'verify';
  stage?: Point;
};

export const FORCED_CLOSE_GUIDE: InterruptStep[] = [
  {
    id: 'arm',
    titleFr: 'Préparer une bibliothèque de 202 parties et lancer la migration',
    titleEn: 'Prepare a 202-game library and start migration',
    kind: 'prepare',
  },
  {
    id: 'wait',
    titleFr: 'Attendre l’indicateur « after_commit » (curseur ≥ 100)',
    titleEn: 'Wait for the “after_commit” indicator (cursor ≥ 100)',
    kind: 'wait_stage',
    stage: 'after_commit',
  },
  {
    id: 'stop',
    titleFr: 'Forcer l’arrêt de AnyChess Storage Lab (récent apps → fermer)',
    titleEn: 'Force-stop AnyChess Storage Lab (recents → close)',
    kind: 'force_stop',
  },
  {
    id: 'relaunch',
    titleFr: 'Rouvrir l’app et choisir « Reprendre la migration »',
    titleEn: 'Relaunch the app and choose “Resume migration”',
    kind: 'relaunch',
  },
  {
    id: 'verify',
    titleFr: 'Vérifier publication sqlite_v1, 202 parties, integrity_check=ok',
    titleEn: 'Verify sqlite_v1 publication, 202 games, integrity_check=ok',
    kind: 'verify',
  },
];

export function distinguishFailureKinds() {
  return {
    simulated: [
      'disk_full via freeBytes injecté',
      'source corrompue / absente via inject KV',
      'CursorWindow via flag unreadable',
      'owner_changed via recordWorkspace',
    ],
    physical: [
      'Force-stop Android / swipe away (mort du process)',
      'Coupure batterie / low-memory kill',
    ],
    note: 'Les pannes simulées ne prouvent pas la durabilité native ; les interruptions physiques si.',
  };
}
