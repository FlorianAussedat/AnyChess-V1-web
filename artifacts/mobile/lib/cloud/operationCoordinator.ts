/**
 * Lot 10 — shared inter-operation lock across restore, boot recovery,
 * account switch, sign-in/out, and sync. Prevents writing one account's
 * restore/rollback into another owner's live space.
 */
import {
  hasUnresolvedPersonalBackupRecovery,
  readRestoreJournal,
} from '../personalBackup/restoreJournal.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';

export type CloudOperationKind =
  | 'personal-restore'
  | 'boot-recovery'
  | 'account-switch'
  | 'sign-in'
  | 'sign-out'
  | 'sync'
  | 'cloud-backup-restore';

export type CloudOperationLock = {
  kind: CloudOperationKind;
  ownerId: string | null;
  startedAtIso: string;
  detail?: string;
};

export type BeginOperationResult =
  | { ok: true; lock: CloudOperationLock }
  | {
      ok: false;
      reason:
        | 'busy'
        | 'owner-mismatch'
        | 'recovery-unresolved'
        | 'journal-active';
      heldBy: CloudOperationLock | null;
      detail?: string;
    };

const BLOCKS: Record<CloudOperationKind, CloudOperationKind[]> = {
  'personal-restore': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
  'boot-recovery': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
  'account-switch': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
  'sign-in': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
  'sign-out': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
  sync: [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'cloud-backup-restore',
  ],
  'cloud-backup-restore': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
  ],
};

export class CloudOperationCoordinator {
  private lock: CloudOperationLock | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  getLock(): CloudOperationLock | null {
    return this.lock;
  }

  isBusy(): boolean {
    return this.lock != null;
  }

  /**
   * Try to begin an exclusive operation. Does not queue — callers that need
   * serialization should use `runExclusive`.
   */
  async tryBegin(
    kind: CloudOperationKind,
    ownerId: string | null,
    detail?: string,
  ): Promise<BeginOperationResult> {
    if (this.lock) {
      // Auth / account switch preempts an in-flight sync: CloudSyncEngine
      // bumpSession() already invalidates the transfer; do not block logout.
      if (
        this.lock.kind === 'sync' &&
        (kind === 'sign-out' ||
          kind === 'sign-in' ||
          kind === 'account-switch')
      ) {
        this.lock = null;
      } else {
        const blocked = BLOCKS[kind].includes(this.lock.kind);
        if (blocked || this.lock.kind === kind) {
          return { ok: false, reason: 'busy', heldBy: this.lock };
        }
      }
    }

    if (
      kind === 'personal-restore' ||
      kind === 'cloud-backup-restore' ||
      kind === 'account-switch' ||
      kind === 'sign-in' ||
      kind === 'sign-out'
    ) {
      if (await hasUnresolvedPersonalBackupRecovery(this.storage)) {
        return {
          ok: false,
          reason: 'recovery-unresolved',
          heldBy: this.lock,
          detail: 'unresolved_personal_backup_recovery',
        };
      }
      const journal = await readRestoreJournal(this.storage);
      if (journal && journal.phase !== 'completed') {
        return {
          ok: false,
          reason: 'journal-active',
          heldBy: this.lock,
          detail: journal.phase,
        };
      }
    }

    if (
      this.lock?.ownerId &&
      ownerId &&
      this.lock.ownerId !== ownerId &&
      (kind === 'personal-restore' ||
        kind === 'cloud-backup-restore' ||
        kind === 'sync')
    ) {
      return {
        ok: false,
        reason: 'owner-mismatch',
        heldBy: this.lock,
        detail: `${this.lock.ownerId}->${ownerId}`,
      };
    }

    const next: CloudOperationLock = {
      kind,
      ownerId,
      startedAtIso: new Date().toISOString(),
      detail,
    };
    this.lock = next;
    return { ok: true, lock: next };
  }

  end(kind: CloudOperationKind): void {
    if (this.lock?.kind === kind) this.lock = null;
  }

  /**
   * Serialize exclusive work. Ensures owner cannot change mid-flight for
   * restore/rollback-class operations when `assertOwner` is provided.
   */
  async runExclusive<T>(
    kind: CloudOperationKind,
    ownerId: string | null,
    fn: (assertOwner: () => void) => Promise<T>,
    opts?: { detail?: string; queue?: boolean },
  ): Promise<T> {
    const queue = opts?.queue !== false;
    // Restores must fail closed when busy — never silently serialize two restores.
    const immediate =
      !queue ||
      kind === 'personal-restore' ||
      kind === 'cloud-backup-restore';

    const execute = async (): Promise<T> => {
      const began = await this.tryBegin(kind, ownerId, opts?.detail);
      if (!began.ok) {
        const err = new Error(
          `cloud_op_blocked:${began.reason}:${began.detail ?? began.heldBy?.kind ?? ''}`,
        );
        (err as Error & { beginResult: BeginOperationResult }).beginResult =
          began;
        throw err;
      }
      const expected = ownerId;
      const assertOwner = () => {
        if (expected == null) return;
        if (this.lock?.ownerId && this.lock.ownerId !== expected) {
          throw new Error(`cloud_op_owner_changed:${expected}`);
        }
      };
      try {
        return await fn(assertOwner);
      } finally {
        this.end(kind);
      }
    };

    if (immediate) {
      return execute();
    }

    const run = this.chain.then(execute);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export const cloudOperationCoordinator = new CloudOperationCoordinator();

/** Test helper. */
export function __resetCloudOperationCoordinatorForTests(
  storage: KeyValueStorage = defaultKeyValueStorage,
): CloudOperationCoordinator {
  const target = cloudOperationCoordinator as unknown as {
    lock: CloudOperationLock | null;
    chain: Promise<unknown>;
    storage: KeyValueStorage;
  };
  target.lock = null;
  target.chain = Promise.resolve();
  target.storage = storage;
  return cloudOperationCoordinator;
}
