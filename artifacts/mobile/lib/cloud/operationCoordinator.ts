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
  /** Device workspace this lock belongs to. Independent clients do not share it. */
  storage: KeyValueStorage;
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
  private readonly locks = new Map<KeyValueStorage, CloudOperationLock>();
  private chain: Promise<unknown> = Promise.resolve();
  /** Serializes tryBegin so async pre-checks cannot race two acquisitions. */
  private acquireGate: Promise<void> = Promise.resolve();
  private storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  getLock(storage: KeyValueStorage = this.storage): CloudOperationLock | null {
    return this.locks.get(storage) ?? (storage === this.storage ? this.lock : null);
  }

  hasLockKind(kind: CloudOperationKind): boolean {
    for (const held of this.locks.values()) {
      if (held.kind === kind) return true;
    }
    return this.lock?.kind === kind;
  }

  isBusy(): boolean {
    return this.getLock() != null;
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
    const held = this.locks.get(space) ?? null;
    if (space === this.storage) this.lock = held;
    if (held) {
      // Auth / account switch preempts an in-flight sync: CloudSyncEngine
      // bumpSession() already invalidates the transfer; do not block logout.
      if (
        held.kind === 'sync' &&
        (kind === 'sign-out' ||
          kind === 'sign-in' ||
          kind === 'account-switch')
      ) {
        this.locks.delete(space);
        this.lock = null;
      } else {
        const blocked = BLOCKS[kind].includes(held.kind);
        if (blocked || held.kind === kind) {
          return { ok: false, reason: 'busy', heldBy: held };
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
          heldBy: this.locks.get(space) ?? null,
          detail: 'unresolved_personal_backup_recovery',
        };
      }
      const journal = await readRestoreJournal(space);
      if (journal && journal.phase !== 'completed') {
        return {
          ok: false,
          reason: 'journal-active',
          heldBy: this.locks.get(space) ?? null,
          detail: journal.phase,
        };
      }
    }

    // Re-check lock after awaits — another waiter's preempt may have cleared sync,
    // but a newer lock must never be overwritten.
    const current = this.locks.get(space) ?? null;
    if (space === this.storage) this.lock = current;
    if (current) {
      const blocked = BLOCKS[kind].includes(current.kind);
      if (blocked || current.kind === kind) {
        return { ok: false, reason: 'busy', heldBy: current };
      }
    }

    if (
      current?.ownerId &&
      ownerId &&
      current.ownerId !== ownerId &&
      (kind === 'personal-restore' ||
        kind === 'cloud-backup-restore' ||
        kind === 'cloud-backup-create' ||
        kind === 'sync')
    ) {
      return {
        ok: false,
        reason: 'owner-mismatch',
        heldBy: current,
        detail: `${current?.ownerId}->${ownerId}`,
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
          heldBy: current,
          detail: `${liveOwner}->${ownerId}`,
        };
      }
    }

    // Final busy check immediately before assign (atomic under acquireGate).
    const latest = this.locks.get(space) ?? null;
    if (latest) {
      const blocked = BLOCKS[kind].includes(latest.kind);
      if (blocked || latest.kind === kind) {
        return { ok: false, reason: 'busy', heldBy: latest };
      }
    }

    const next: CloudOperationLock = {
      token: nextToken(),
      kind,
      ownerId,
      startedAtIso: new Date().toISOString(),
      detail,
      storage: space,
    };
    this.locks.set(space, next);
    this.lock = space === this.storage ? next : this.lock;
    return { ok: true, lock: next };
  }

  /**
   * @deprecated Kind-only release is removed — use `endByToken`.
   * Kept as a no-op alias that only accepts an acquisition token.
   */
  end(token: string): void {
    this.endByToken(token);
  }

  /** Release only when the token matches the current lock. */
  endByToken(token: string): void {
    if (!token) return;
    for (const [storage, held] of this.locks) {
      if (held.token === token) {
        this.locks.delete(storage);
        if (this.lock?.token === token) this.lock = this.locks.get(this.storage) ?? null;
        return;
      }
    }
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
        if (this.locks.get(space)?.token !== held.token) {
          throw new Error(`cloud_op_token_lost:${held.token}`);
        }
        if (expected == null) return;
        if (this.locks.get(space)?.ownerId && this.locks.get(space)?.ownerId !== expected) {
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
    locks: Map<KeyValueStorage, CloudOperationLock>;
    chain: Promise<unknown>;
    acquireGate: Promise<void>;
    storage: KeyValueStorage;
  };
  target.lock = null;
  target.locks.clear();
  target.chain = Promise.resolve();
  target.acquireGate = Promise.resolve();
  target.storage = storage;
  return cloudOperationCoordinator;
}
