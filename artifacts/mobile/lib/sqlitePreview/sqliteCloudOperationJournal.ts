/**
 * Bounded local journal of the current cloud operation.
 * Survives a process death so the next launch can show what had started.
 * An unfinished journal is an interruption, not proof of a crash.
 * No token, password, email, account id, URL, or database content.
 */
import type { BackupFs } from './backupFs.ts';
import { joinBackupPath } from './backupFs.ts';

export type SqliteCloudOperationJournal = {
  versionCode: string;
  gitSha: string;
  operation: 'create' | 'restore' | 'list';
  startedAtIso: string;
  updatedAtIso: string;
  stepStarted: string;
  stepFinished: string;
  errorCategory: string | null;
  lifecycle: string;
  restoreInterrupted: boolean;
  finished: boolean;
};

const JOURNAL = 'cloud-operation.journal.json';
const SAFE = /^[a-z0-9_.:-]{1,80}$/i;

let memory: SqliteCloudOperationJournal | null = null;

function journalPath(root: string): string {
  return joinBackupPath(root, JOURNAL);
}

function clean(value: string, fallback: string): string {
  return SAFE.test(value) ? value : fallback;
}

function publicGitSha(): string {
  const dedicated = String(process.env.ANYCHESS_PREVIEW_APP_GIT_SHA ?? '').trim().toLowerCase();
  if (/^[0-9a-f]{40}$/.test(dedicated)) return dedicated;
  return 'local';
}

export async function beginCloudOperationJournal(
  fs: BackupFs,
  root: string,
  operation: SqliteCloudOperationJournal['operation'],
  step: string,
): Promise<void> {
  const now = new Date().toISOString();
  memory = {
    versionCode: '5',
    gitSha: publicGitSha(),
    operation,
    startedAtIso: now,
    updatedAtIso: now,
    stepStarted: clean(step, 'debut'),
    stepFinished: 'aucun',
    errorCategory: null,
    lifecycle: 'active',
    restoreInterrupted: false,
    finished: false,
  };
  await persist(fs, root);
}

export async function noteCloudOperationStep(
  fs: BackupFs,
  root: string,
  step: string,
  finished = false,
): Promise<void> {
  if (!memory || memory.finished) return;
  memory.updatedAtIso = new Date().toISOString();
  if (finished) memory.stepFinished = clean(step, memory.stepFinished);
  else memory.stepStarted = clean(step, memory.stepStarted);
  await persist(fs, root);
}

export async function noteCloudOperationLifecycle(fs: BackupFs, root: string, lifecycle: string): Promise<void> {
  if (!memory || memory.finished) return;
  memory.lifecycle = clean(lifecycle, 'inconnu');
  memory.updatedAtIso = new Date().toISOString();
  await persist(fs, root);
}

export async function finishCloudOperationJournal(
  fs: BackupFs,
  root: string,
  errorCategory: string | null,
  restoreInterrupted = false,
): Promise<void> {
  if (!memory) return;
  memory.finished = true;
  memory.errorCategory = errorCategory ? clean(errorCategory, 'erreur') : null;
  memory.restoreInterrupted = restoreInterrupted;
  memory.updatedAtIso = new Date().toISOString();
  await persist(fs, root);
}

export async function readCloudOperationJournal(
  fs: BackupFs,
  root: string,
): Promise<SqliteCloudOperationJournal | null> {
  if (memory) return memory;
  try {
    const raw = await fs.readText(journalPath(root));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SqliteCloudOperationJournal;
    if (!parsed || typeof parsed.operation !== 'string' || typeof parsed.startedAtIso !== 'string') return null;
    memory = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function formatCloudOperationJournal(journal: SqliteCloudOperationJournal): string {
  return [
    'AnyChess operation cloud',
    `versionCode: ${journal.versionCode}`,
    `sha: ${journal.gitSha}`,
    `operation: ${journal.operation}`,
    `debut: ${journal.startedAtIso}`,
    `maj: ${journal.updatedAtIso}`,
    `etape_commencee: ${journal.stepStarted}`,
    `etape_terminee: ${journal.stepFinished}`,
    `erreur: ${journal.errorCategory ?? 'aucune'}`,
    `cycle: ${journal.lifecycle}`,
    `restauration_interrompue: ${journal.restoreInterrupted ? 'oui' : 'non'}`,
    `terminee: ${journal.finished ? 'oui' : 'non'}`,
    journal.finished ? 'resultat: termine' : 'resultat: interruption_non_confirmee',
  ].join('\n');
}

export function resetCloudOperationJournalForTests(): void {
  memory = null;
}

async function persist(fs: BackupFs, root: string): Promise<void> {
  if (!memory) return;
  try {
    await fs.mkdir(root);
    await fs.writeText(journalPath(root), JSON.stringify(memory));
  } catch {
    // The in-memory journal still serves the current process.
  }
}
