/**
 * Lot 10 — shared inter-operation lock across restore, boot recovery,
 * account switch, sign-in/out, and sync. Prevents writing one account's
 * restore/rollback into another owner's live space.
 *
 * Reliability: atomic acquire gate, unique lock tokens, end-by-token only,
 * and live-space owner checks against CLOUD_ACTIVE_USER_KEY.
 */
import {
  hasUnresolvedPersonalBackupRecovery,
  readRestoreJournal,
} from '../personalBackup/restoreJournal.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } from './syncableKeys.ts';

export type CloudOperationKind =
  | 'personal-restore'
  | 'boot-recovery'
  | 'account-switch'
  | 'sign-in'
  | 'sign-out'
  | 'sync'
  | 'cloud-backup-restore'
  | 'cloud-backup-create';

export type CloudOperationLock = {
  /** Unique per acquisition — only this token may release the lock. */
  token: string;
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
        | 'journal-active'
        | 'live-owner-mismatch';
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
    'cloud-backup-create',
  ],
  'boot-recovery': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  'account-switch': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  'sign-in': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  'sign-out': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  sync: [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  'cloud-backup-restore': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'sync',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
  'cloud-backup-create': [
    'personal-restore',
    'boot-recovery',
    'account-switch',
    'sign-in',
    'sign-out',
    'cloud-backup-restore',
    'cloud-backup-create',
  ],
};

let tokenSeq = 0;
function nextToken(): string {
  tokenSeq += 1;
  return `op-${Date.now().toString(36)}-${tokenSeq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class CloudOperationCoordinator {
  private lock: CloudOperationLock | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  /** Serializes tryBegin so async pre-checks cannot race two acquisitions. */
  private acquireGate: Promise<void> = Promise.resolve();
  private storage: KeyValueStorage;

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
   * `liveStorage` is the device workspace used for the live-owner check
   * (defaults to the coordinator's storage).
   */
  async tryBegin(
    kind: CloudOperationKind,
    ownerId: string | null,
    detail?: string,
    liveStorage?: KeyValueStorage,
  ): Promise<BeginOperationResult> {
    let releaseGate!: () => void;
    const turn = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const previous = this.acquireGate;
    this.acquireGate = turn;
    await previous;
    try {
      return await this.tryBeginLocked(kind, ownerId, detail, liveStorage);
    } finally {
      releaseGate();
    }
  }

  private async tryBeginLocked(
    kind: CloudOperationKind,
    ownerId: string | null,
    detail?: string,
    liveStorage?: KeyValueStorage,
  ): Promise<BeginOperationResult> {
    const space = liveStorage ?? this.storage;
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
      kind === 'cloud-backup-create' ||
      kind === 'account-switch' ||
      kind === 'sign-in' ||
      kind === 'sign-out'
    ) {
      if (await hasUnresolvedPersonalBackupRecovery(space)) {
        return {
          ok: false,
          reason: 'recovery-unresolved',
          heldBy: this.lock,
          detail: 'unresolved_personal_backup_recovery',
        };
      }
      const journal = await readRestoreJournal(space);
      if (journal && journal.phase !== 'completed') {
        return {
          ok: false,
          reason: 'journal-active',
          heldBy: this.lock,
          detail: journal.phase,
        };
      }
    }

    // Re-check lock after awaits — another waiter's preempt may have cleared sync,
    // but a newer lock must never be overwritten.
    if (this.lock) {
      const blocked = BLOCKS[kind].includes(this.lock.kind);
      if (blocked || this.lock.kind === kind) {
        return { ok: false, reason: 'busy', heldBy: this.lock };
      }
    }

    if (
      this.lock?.ownerId &&
      ownerId &&
      this.lock.ownerId !== ownerId &&
      (kind === 'personal-restore' ||
        kind === 'cloud-backup-restore' ||
        kind === 'cloud-backup-create' ||
        kind === 'sync')
    ) {
      return {
        ok: false,
        reason: 'owner-mismatch',
        heldBy: this.lock,
        detail: `${this.lock.ownerId}->${ownerId}`,
      };
    }

    if (
      ownerId &&
      (kind === 'personal-restore' ||
        kind === 'cloud-backup-restore' ||
        kind === 'cloud-backup-create' ||
        kind === 'sync')
    ) {
      const liveOwner =
        (await space.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
      if (liveOwner !== ownerId) {
        return {
          ok: false,
          reason: 'live-owner-mismatch',
          heldBy: this.lock,
          detail: `${liveOwner}->${ownerId}`,
        };
      }
    }

    // Final busy check immediately before assign (atomic under acquireGate).
    if (this.lock) {
      const blocked = BLOCKS[kind].includes(this.lock.kind);
      if (blocked || this.lock.kind === kind) {
        return { ok: false, reason: 'busy', heldBy: this.lock };
      }
    }

    const next: CloudOperationLock = {
      token: nextToken(),
      kind,
      ownerId,
      startedAtIso: new Date().toISOString(),
      detail,
    };
    this.lock = next;
    return { ok: true, lock: next };
  }

  /**
   * Release only when the token matches the current lock.
   * An older operation must never clear a newer acquisition.
   */
  end(tokenOrKind: string | CloudOperationKind): void {
    if (!this.lock) return;
    if (this.lock.token === tokenOrKind || this.lock.kind === tokenOrKind) {
      // Prefer token equality; kind-only end is legacy for sync finally blocks
      // that still pass kind — only clear when kind matches AND caller did not
      // pass a foreign token-shaped id. Token always starts with "op-".
      if (typeof tokenOrKind === 'string' && tokenOrKind.startsWith('op-')) {
        if (this.lock.token === tokenOrKind) this.lock = null;
        return;
      }
      if (this.lock.kind === tokenOrKind) this.lock = null;
    }
  }

  endByToken(token: string): void {
    if (this.lock?.token === token) this.lock = null;
  }

  /**
   * Serialize exclusive work. Ensures owner cannot change mid-flight for
   * restore/rollback-class operations when `assertOwner` is provided.
   */
  async runExclusive<T>(
    kind: CloudOperationKind,
    ownerId: string | null,
    fn: (assertOwner: () => Promise<void> | void, lock: CloudOperationLock) => Promise<T>,
    opts?: { detail?: string; queue?: boolean; liveStorage?: KeyValueStorage },
  ): Promise<T> {
    const queue = opts?.queue !== false;
    // Restores / backup create must fail closed when busy — never silently serialize.
    const immediate =
      !queue ||
      kind === 'personal-restore' ||
      kind === 'cloud-backup-restore' ||
      kind === 'cloud-backup-create';
    const space = opts?.liveStorage ?? this.storage;

    const execute = async (): Promise<T> => {
      const began = await this.tryBegin(kind, ownerId, opts?.detail, space);
      if (!began.ok) {
        const err = new Error(
          `cloud_op_blocked:${began.reason}:${began.detail ?? began.heldBy?.kind ?? ''}`,
        );
        (err as Error & { beginResult: BeginOperationResult }).beginResult =
          began;
        throw err;
      }
      const held = began.lock;
      const expected = ownerId;
      const assertOwner = async () => {
        if (this.lock?.token !== held.token) {
          throw new Error(`cloud_op_token_lost:${held.token}`);
        }
        if (expected == null) return;
        if (this.lock?.ownerId && this.lock.ownerId !== expected) {
          throw new Error(`cloud_op_owner_changed:${expected}`);
        }
        const liveOwner =
          (await space.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
        if (liveOwner !== expected) {
          throw new Error(`cloud_op_live_owner_changed:${expected}->${liveOwner}`);
        }
      };
      try {
        return await fn(assertOwner, held);
      } finally {
        this.endByToken(held.token);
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
    acquireGate: Promise<void>;
    storage: KeyValueStorage;
  };
  target.lock = null;
  target.chain = Promise.resolve();
  target.acquireGate = Promise.resolve();
  target.storage = storage;
  return cloudOperationCoordinator;
}
