import type { LibrarySize, ScenarioStatus } from './constants.ts';
import type { Point } from '../gameLibrary/sqlite/migrationCoordinator.ts';

export type ScenarioId =
  | 'generate_library'
  | 'migrate_happy'
  | 'integrity_after_reopen'
  | 'corrupt_source'
  | 'incomplete_source'
  | 'disk_full_preflight'
  | 'owner_switch_aba'
  | 'resume_after_forced_close'
  | 'consumer_suspended_under_lock'
  | 'synthetic_backup_roundtrip'
  | 'automated_matrix';

export type ScenarioDefinition = {
  id: ScenarioId;
  titleFr: string;
  titleEn: string;
  automated: boolean;
  needsManualInterrupt?: boolean;
  sizes?: LibrarySize[];
  interruptAt?: Point;
};

export const SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'generate_library',
    titleFr: 'Générer une bibliothèque synthétique',
    titleEn: 'Generate a synthetic library',
    automated: true,
    sizes: [0, 100, 1000, 10000, 50000],
  },
  {
    id: 'migrate_happy',
    titleFr: 'Migration complète et publication',
    titleEn: 'Full migration and publication',
    automated: true,
    sizes: [0, 100, 1000],
  },
  {
    id: 'integrity_after_reopen',
    titleFr: 'Intégrité après fermeture / réouverture SQLite',
    titleEn: 'Integrity after SQLite close / reopen',
    automated: true,
    sizes: [100],
  },
  {
    id: 'corrupt_source',
    titleFr: 'Source JSON corrompue',
    titleEn: 'Corrupt JSON source',
    automated: true,
  },
  {
    id: 'incomplete_source',
    titleFr: 'Source incomplète / absente',
    titleEn: 'Incomplete / absent source',
    automated: true,
  },
  {
    id: 'disk_full_preflight',
    titleFr: 'Manque d’espace (simulation, sans remplir le téléphone)',
    titleEn: 'Disk full (simulated, does not fill the phone)',
    automated: true,
  },
  {
    id: 'owner_switch_aba',
    titleFr: 'Changement de compte A → B → A',
    titleEn: 'Account switch A → B → A',
    automated: true,
  },
  {
    id: 'resume_after_forced_close',
    titleFr: 'Reprise après fermeture forcée',
    titleEn: 'Resume after forced close',
    automated: false,
    needsManualInterrupt: true,
    interruptAt: 'after_commit',
  },
  {
    id: 'consumer_suspended_under_lock',
    titleFr: 'Consommateurs suspendus sous verrou',
    titleEn: 'Consumers suspended under lock',
    automated: true,
  },
  {
    id: 'synthetic_backup_roundtrip',
    titleFr: 'Sauvegarde synthétique restaurée et comparée',
    titleEn: 'Synthetic backup restored and compared',
    automated: true,
  },
  {
    id: 'automated_matrix',
    titleFr: 'Enchaîner les scénarios automatisés',
    titleEn: 'Run the automated scenario matrix',
    automated: true,
  },
];

/** Where the scenario actually executes. */
export type ScenarioExecution = 'android' | 'node' | 'node_only' | 'manual' | 'not_run';

export type ScenarioOutcomeKind = 'positive' | 'negative_expected' | 'manual' | 'informational';

export type ScenarioResult = {
  id: ScenarioId;
  status: ScenarioStatus;
  detail: string;
  startedAt: string | null;
  endedAt: string | null;
  size?: number;
  error?: string;
  /** Distinguishes per-size / per-run rows that share an id. */
  runKey?: string;
  execution?: ScenarioExecution;
  /** positive vs intentional negative scenario (corrupt / disk_full). */
  outcomeKind?: ScenarioOutcomeKind;
  /** Decomposed assertion map for integrity / diagnostics. */
  assertions?: Record<string, boolean | string | number | null>;
  /** Digests / counters / journal snapshot for this scenario only. */
  artifacts?: {
    sourceDigest?: string | null;
    targetDigest?: string | null;
    backend?: string | null;
    generation?: number | null;
    games?: number | null;
    folders?: number | null;
    annotations?: number | null;
    migratedRecords?: number | null;
    durationMs?: number | null;
    labCapture?: string | null;
  };
};

export function emptyResults(): ScenarioResult[] {
  return SCENARIOS.map((s) => ({
    id: s.id,
    status: 'not_run',
    detail: '',
    startedAt: null,
    endedAt: null,
  }));
}
