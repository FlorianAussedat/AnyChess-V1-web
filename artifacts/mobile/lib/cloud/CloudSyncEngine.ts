import { documentPayloadsEqual } from './documentEquality.ts';
import { verifiedBackup } from './verifiedBackup.ts';
import { cloudStep, isSchemaMissingError, reportCloudError, type CloudErrorKind } from './diagnostics.ts';
import { setAuthDraftEmail } from './authDraft.ts';
import { readDeletionPending } from './purgeAccountLocal.ts';
import { authRequest } from './authRequest.ts';
import {
  applySignupProfile,
  clearAppliedSignupProfile,
  clearObsoleteSignupAvatar,
  clearResidualSignupAvatar,
  readSignupProfileDraftFor,
} from './signupProfile.ts';
import {
  captureProfileSession,
  profileOwnerMatches,
  profileSessionStillCurrent,
  readLocalProfileCache,
  writeLocalProfileCache,
  type RemoteSharedProfile,
  type SharedProfilePatch,
} from './sharedProfile.ts';
import {
  confirmProfilePublication,
  hasPendingPublication,
  markProfilePublicationSent,
  pendingPatch,
  readProfilePublication,
  recordProfileIntent,
  recordSignupProfileIntent,
  signupFieldStillOpen,
} from './profilePublication.ts';
import { validAuthEmail } from './authRequest.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { getOpeningsSqliteDb } from '../openingsSqlite/openingsDbSingleton.ts';
import { readControl, recordWorkspace } from '../openingsSqlite/workspaceControl.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  activeDocsMatchAccount,
  docsAreEmpty,
  emptySyncableDocs,
  parseWorkspace,
  quarantineLegacyGuest,
  readSyncableDocs,
  readSyncableDocsWithSuspend,
  workspaceEnvelope,
  docsEqual,
  writeSyncableDocs,
} from './accountSpace.ts';
import { rememberBackup } from './backupIndex.ts';
import { markConfirmationEmailSent, confirmationResendWaitSeconds } from './confirmCooldown.ts';
import { applyDevicePreferences, captureDevicePreferences } from './devicePreferences.ts';
import { mergeDocumentPayload } from './mergeDocuments.ts';
import { clearDeletionPending, purgeAccountOwnedKeys } from './purgeAccountLocal.ts';
import {
  GUEST_PGN_VAULT_KEY,
  guestVaultHasStudies,
  presentEmptyGuestLibrary,
  preserveGuestRepertoire,
  repertoireFileIds,
  repertoirePayloadCovers,
  writePgnPresenceAudit,
} from './guestPgnVault.ts';
import { bumpAccountSessionEpoch } from './accountSession.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  CLOUD_LAST_BACKUP_KEY,
  CLOUD_SESSION_KEY,
  GUEST_OWNER_ID,
  SYNCABLE_STORAGE_KEYS,
  cloudBackupKey,
  cloudWorkspaceKey,
  listExtendedSyncableStorageKeys,
} from './syncableKeys.ts';
import { decideCloudTransfer } from './syncTransport.ts';
import { cloudOperationCoordinator } from './operationCoordinator.ts';
import {
  parseWorkspaceGeneration,
  remoteGenerationBlocksPush,
  WORKSPACE_GENERATION_DOC_KEY,
} from './workspaceGeneration.ts';
import { CloudOperationError } from './diagnostics.ts';
import { readCloudAutoSyncEnabled } from './autoSyncPreference.ts';
import { isCloudSyncDisabled } from './cloudSyncPolicy.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import type {
  CloudAuth,
  CloudAuthResult,
  AuthAttemptOptions,
  CloudDocument,
  CloudRemote,
  CloudSyncStatus,
  CloudUser,
  AuthSessionVerdict,
  PendingConfirmationReason,
} from './types.ts';

export type SyncAudit = {
  passes: number; reads: number; pushes: number; applies: number;
  pending: { category: number | null; reason: 'local_mutation' | 'remote_differs' | 'local_differs' }[];
};
export type CloudEngineState = {
  /** Only published after a local owner check, never inferred from missing auth. */
  verifiedGuest?: boolean;
  switchingWorkspace?: boolean;
  syncAudit?: SyncAudit;
  quotaPaused?: boolean;
  /** Changes after a durable repertoire update, including a partially failed sync. */
  libraryRevision?: number;
  status: CloudSyncStatus;
  user: CloudUser | null;
  lastError: string | null;
  lastBackupKey: string | null;
  lastSyncedAt: string | null;
  /** True when document sync finished but score RPCs are absent from production. */
  scoreSchemaPending?: boolean;
  /** True when the local score journal could not be prepared. Not a missing RPC. */
  scoreStoreUnavailable?: boolean;
  pendingConfirmationEmail: string | null;
  pendingConfirmationReason: PendingConfirmationReason | null;
  /** False until the saved session has been read. Avoids flashing the guest screen. */
  sessionReady: boolean;
  /** True while the signed-in profile is being read for the current owner. */
  profileHydrating: boolean;
  /** Local account file on this device. Remote sync is reported separately. */
  localSave: 'idle' | 'saving' | 'saved' | 'failed';
};

const emptyState = (): CloudEngineState => ({
  status: 'signed_out',
  user: null,
  lastError: null,
  lastBackupKey: null,
  lastSyncedAt: null,
  scoreSchemaPending: false,
  scoreStoreUnavailable: false,
  pendingConfirmationEmail: null,
  pendingConfirmationReason: null,
  sessionReady: false,
  profileHydrating: false,
  localSave: 'idle',
});

async function readDocs(storage: KeyValueStorage): Promise<Record<string, string | null>> {
  return (await readDocsWithSuspend(storage)).docs;
}

async function readDocsWithSuspend(storage: KeyValueStorage) {
  // Lot 06: published sqlite library suspends the KV blob without aborting sync.
  return readSyncableDocsWithSuspend(storage);
}

async function writeDocs(
  storage: KeyValueStorage,
  docs: Record<string, string | null>,
  suspendedKeys: readonly string[] = [],
): Promise<void> {
  await writeSyncableDocs(storage, docs, suspendedKeys);
}

export class CloudSyncEngine {
  private state = emptyState();
  private readonly listeners = new Set<() => void>();
  private readonly failedLocalKeys = new Set<string>();
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncing = false;
  private revalidateFlight: Promise<CloudEngineState> | null = null;
  private profileFlight: Promise<void> | null = null;
  private profileQueue: Promise<unknown> = Promise.resolve();
  private profileRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private authFlight: Promise<CloudAuthResult> | null = null;
  private authFlightEpoch = 0;
  private authFlightKey = '';
  private authAbandoned?: () => boolean;
  private authLockToken: string | null = null;
  private syncFlight: Promise<CloudEngineState> | null = null;
  private retryAttempt = 0;
  private quotaBlocked = false;
  private disposed = false;
  private flightEpoch = 0;
  private deletionLocked = false;
  /**
   * Lot 09 — personal .anychess restore hold.
   * Blocks automatic/manual sync so restore cannot race with push/pull.
   * Remains set after a successful restore until `releasePersonalBackupHold`
   * (lot 10 will refine resume UX).
   */
  private personalBackupHold = false;
  /** Bumped on sign-out and account switch so a late sync cannot write the previous account. */
  private sessionEpoch = 0;
  /** Bumped on each local change so an in-flight sync can re-read before it writes. */
  private mutationEpoch = 0;
  private followUpSync = false;
  private syncAudit: SyncAudit = { passes: 0, reads: 0, pushes: 0, applies: 0, pending: [] };
  private requireFollowUp(reason: SyncAudit['pending'][number]['reason'], key?: string): void {
    this.followUpSync = true;
    const index = key ? (SYNCABLE_STORAGE_KEYS as readonly string[]).indexOf(key) : -1;
    const category = index < 0 ? null : index;
    if (!this.syncAudit.pending.some(row => row.category === category && row.reason === reason))
      this.syncAudit.pending.push({ category, reason });
  }
  private isolated?: import('../gameLibrary/sqlite/isolatedSession.ts').IsolatedSession;
  /** Explicit rehearsal only. No production transport, global storage or automatic provisioning. */
  static async forPublishedRehearsal(
    db: typeof getOpeningsSqliteDb,
    spaces: import('../gameLibrary/sqlite/publishedWorkspace.ts').FixtureSpace[],
    auth: import('./MemoryCloud.ts').MemoryCloudAuth,
  ) {
    const { MemoryCloudAuth, MemoryCloudRemote } = await import('./MemoryCloud.ts');
    const { IsolatedSession } = await import('../gameLibrary/sqlite/isolatedSession.ts');
    if (!(auth instanceof MemoryCloudAuth)) throw Error('synthetic_only');
    const deny = async (): Promise<never> => {
      throw Error('consumer_suspended');
    };
    const engine = new CloudSyncEngine(
      { getItem: deny, setItem: deny, removeItem: deny },
      auth,
      new MemoryCloudRemote(),
      db,
    );
    engine.isolated = new IsolatedSession(db, spaces);
    await engine.hydrate();
    return engine;
  }

  publishedRehearsalStore() {
    if (!this.isolated || this.state.switchingWorkspace || !this.state.sessionReady)
      throw Error('consumer_suspended');
    return this.isolated.store;
  }

  private async selectIsolated(credentials?: { email: string; password: string } | null) {
    if (!this.isolated || this.state.switchingWorkspace || this.disposed)
      throw Error('consumer_suspended');
    const epoch = this.bumpSession();
    this.setState({ switchingWorkspace: true, sessionReady: false, verifiedGuest: false });
    try {
      let target: CloudUser | null | undefined;
      if (credentials) {
        const login = await this.auth.signIn(credentials.email, credentials.password);
        if (!login.ok) throw Error(login.error);
        target = login.user;
      } else if (credentials === null) {
        await this.auth.signOut();
        target = null;
      }
      if (!this.sessionIsCurrent(epoch)) throw Error('stale_library');
      const user = await this.isolated.select(target);
      if (!this.sessionIsCurrent(epoch)) throw Error('stale_library');
      this.setState({
        ...emptyState(),
        user,
        verifiedGuest: !user,
        sessionReady: true,
        switchingWorkspace: false,
        status: user ? 'offline' : 'signed_out',
      });
      return user;
    } catch (error) {
      this.isolated.retire();
      this.setState({
        ...emptyState(),
        status: 'error',
        switchingWorkspace: false,
        verifiedGuest: false,
        lastError: 'workspace_changed',
      });
      throw error;
    }
  }

  private readonly storage: KeyValueStorage;
  private readonly auth: CloudAuth;
  private readonly remote: CloudRemote;

  private readonly workspaceDb: typeof getOpeningsSqliteDb | null;
  constructor(storage: KeyValueStorage, auth: CloudAuth, remote: CloudRemote,
    workspaceDb: typeof getOpeningsSqliteDb | null = storage === defaultKeyValueStorage ? getOpeningsSqliteDb : null) {
    this.workspaceDb = workspaceDb;
    this.storage = storage;
    this.auth = auth;
    this.remote = remote;
    if (!auth.configured) {
      this.state.status = 'unconfigured';
      this.state.sessionReady = true;
    }
  }

  /** End an engine lifetime without signing out or changing persistent documents. */
  dispose():void {
    this.isolated?.retire();
    this.disposed=true;
    if (this.profileRetryTimer) {
      clearTimeout(this.profileRetryTimer);
      this.profileRetryTimer = null;
    }
    this.bumpSession();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): CloudEngineState {
    return { ...this.state, quotaPaused: this.quotaBlocked, syncAudit: { ...this.syncAudit, pending: this.syncAudit.pending.map(row => ({ ...row })) } };
  }

  /** User access token only — never the public anon key. */
  getAccessToken(): string | null {
    const token = this.auth.token?.();
    return token?.trim() || null;
  }

  /** Renew an expired session before an authenticated request. */
  async ensureCloudAccessToken(): Promise<import('./types.ts').SessionEnsureResult> {
    const auth = this.auth as { ensureAccessToken?: () => Promise<import('./types.ts').SessionEnsureResult> };
    if (typeof auth.ensureAccessToken === 'function') return auth.ensureAccessToken();
    const token = this.getAccessToken();
    const userId = this.state.user?.id;
    if (!token || !userId) return { status: 'absent' };
    return { status: 'ready', token, userId };
  }

  /** Best-effort session refresh for community / REST adapters sharing this engine. */
  async refreshAccessToken(): Promise<boolean> {
    const auth = this.auth as { refreshSession?: () => Promise<boolean> };
    if (typeof auth.refreshSession !== 'function') return false;
    try {
      return Boolean(await auth.refreshSession());
    } catch {
      return false;
    }
  }

  sessionGuard(): () => boolean {
    const epoch = this.sessionEpoch;
    return () => this.sessionEpoch === epoch;
  }

  storageHandle(): KeyValueStorage {
    return this.storage;
  }

  /** Live sync + optional private-backup remote (Lot 10). */
  remoteHandle(): CloudRemote {
    return this.remote;
  }

  isAccountDeletionLocked(): boolean {
    return this.deletionLocked;
  }

  isPersonalBackupHold(): boolean {
    return this.personalBackupHold;
  }

  beginPersonalBackupHold(): void {
    this.personalBackupHold = true;
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.state.user) this.setState({ status: 'pending', lastError: null });
  }

  /**
   * Cancel scheduled sync, await any in-flight transfer, then hold.
   * Does not release on its own — caller persists hold across restarts.
   */
  async quiesceForPersonalBackup(): Promise<void> {
    const inFlight = this.syncFlight;
    this.beginPersonalBackupHold();
    if (inFlight) {
      try {
        await inFlight;
      } catch {
        /* hold remains; in-flight failure must not unblock restore */
      }
    }
  }

  releasePersonalBackupHold(): void {
    this.personalBackupHold = false;
  }

  beginAccountDeletion(): void {
    this.deletionLocked = true;
    this.bumpSession();
    if (this.state.user) this.setState({ status: 'pending' });
  }

  async quiesceForAccountDeletion(): Promise<void> {
    const inFlight = this.syncFlight;
    this.beginAccountDeletion();
    if (inFlight) await authRequest(() => inFlight);
  }

  noteDeletionUncertain(): void {
    if (this.state.user) this.setState({ status: 'error', lastError: 'deletion_pending' });
  }

  releaseAccountDeletion(): void {
    this.deletionLocked = false;
  }

  private bumpSession(): number {
    this.quotaBlocked=false;
    // personalBackupHold must survive auth / sign-out / account switch.
    // Only releasePersonalBackupHold (after journal/recovery checks) may clear it.
    this.sessionEpoch += 1;
    this.profileQueue = Promise.resolve();
    this.profileFlight = null;
    this.syncAudit = { passes: 0, reads: 0, pushes: 0, applies: 0, pending: [] };
    this.failedLocalKeys.clear();
    this.retryAttempt = 0;
    this.followUpSync = false;
    this.syncFlight = null;
    this.syncing = false;
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    return this.sessionEpoch;
  }

  private sessionIsCurrent(epoch: number): boolean {
    return this.sessionEpoch === epoch && !this.deletionLocked && !this.disposed;
  }

  /**
   * Local tokens are cleared by auth.signOut before any network call.
   * A stuck logout request must not keep the account on screen.
   */
  private endAuthSession(): Promise<void> {
    if (this.auth.localSignOutOnly) return this.auth.signOut();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 800);
      void this.auth.signOut().then(finish, finish);
    });
  }

  async probeAuthAccount(): Promise<'exists' | 'gone' | 'unknown'> {
    return this.auth.probeAccount?.() ?? 'unknown';
  }

  /** Revalidate the auth session without touching business synchronization. */
  revalidateAuth(): Promise<CloudEngineState> {
    if (this.disposed || this.isolated) return Promise.resolve(this.getState());
    if (this.revalidateFlight) return this.revalidateFlight;
    const work = this.revalidateAuthOnce();
    const wrapped = work.finally(() => {
      if (this.revalidateFlight === wrapped) this.revalidateFlight = null;
    });
    this.revalidateFlight = wrapped;
    return wrapped;
  }

  private async revalidateAuthOnce(): Promise<CloudEngineState> {
    const epoch = this.sessionEpoch;
    const user = this.state.user ?? (await this.auth.getUser());
    if (!user || !this.sessionIsCurrent(epoch)) return this.getState();
    if ((this.auth.retryAfterMs?.() ?? 0) > 0) {
      this.setState({ user, status: 'error', lastError: 'unavailable', sessionReady: true });
      this.scheduleAuthRetry();
      return this.getState();
    }
    if (!this.auth.inspectSession && !this.auth.probeAccount) return this.getState();
    let verdict: AuthSessionVerdict = 'offline';
    try {
      if (this.auth.inspectSession) verdict = await this.auth.inspectSession();
      else {
        const probe = (await this.auth.probeAccount?.()) ?? 'unknown';
        verdict = probe === 'exists' ? 'valid' : probe === 'gone' ? 'gone' : 'offline';
      }
    } catch {
      verdict = 'offline';
    }
    if (!this.sessionIsCurrent(epoch)) return this.getState();
    if (verdict === 'offline') {
      this.setState({ user, status: 'offline', lastError: null, sessionReady: true });
      return this.getState();
    }
    if (verdict === 'unavailable') {
      this.setState({ user, status: 'error', lastError: 'unavailable', sessionReady: true });
      this.scheduleAuthRetry();
      return this.getState();
    }
    if (verdict === 'refused' || verdict === 'gone' || verdict === 'absent') {
      if (isSqlitePreviewRuntime()) await this.signOutSqliteAuth();
      else await this.signOut();
      return this.getState();
    }
    const nextUser = (await this.auth.getUser()) ?? user;
    const syncClosed = isCloudSyncDisabled() || isSqlitePreviewRuntime();
    const status =
      this.state.status === 'offline' || this.state.status === 'error' || syncClosed
        ? syncClosed
          ? 'synced'
          : 'pending'
        : this.state.status === 'signed_out'
          ? 'synced'
          : this.state.status;
    this.setState({
      user: nextUser,
      status,
      lastError: null,
      sessionReady: true,
      verifiedGuest: false,
    });
    if (await profileOwnerMatches(nextUser.id)) await this.hydrateSharedProfile();
    if (this.sessionIsCurrent(epoch)) await this.settleAccountLifecycle();
    return this.getState();
  }

  private scheduleAuthRetry(): void {
    const wait = this.auth.retryAfterMs?.() ?? 0;
    if (wait <= 0 || this.profileRetryTimer || this.disposed) return;
    this.profileRetryTimer = setTimeout(() => {
      this.profileRetryTimer = null;
      void this.revalidateAuth().catch((error) => this.noteBackgroundFailure('auth.retry', error));
    }, wait);
    (this.profileRetryTimer as unknown as { unref?: () => void }).unref?.();
  }

  private enqueueProfile<T>(work: () => Promise<T>): Promise<T> {
    const run = this.profileQueue.then(work, work);
    this.profileQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Pull the shared profile after the SQLite owner matches the signed-in identity. */
  hydrateSharedProfile(): Promise<void> {
    if (this.profileFlight) return this.profileFlight;
    this.setState({ profileHydrating: true });
    const work = this.enqueueProfile(() => this.hydrateSharedProfileOnce());
    const wrapped = work.finally(() => {
      if (this.profileFlight === wrapped) {
        this.profileFlight = null;
        if (this.state.profileHydrating) this.setState({ profileHydrating: false });
      }
    });
    this.profileFlight = wrapped;
    return wrapped;
  }

  /** Publish only an explicit user edit. Startup, foreground and revalidation never call this. */
  async publishExplicitSharedProfile(patch: SharedProfilePatch): Promise<void> {
    const user = this.state.user;
    const epoch = this.sessionEpoch;
    if (!user || !this.sessionIsCurrent(epoch)) return;
    const session = await captureProfileSession(user.id);
    if (!session || !this.sessionIsCurrent(epoch) || this.state.user?.id !== user.id) return;
    await recordProfileIntent(this.storage, user.id, patch);
    await writeLocalProfileCache(
      this.storage,
      {
        ...(patch.username !== undefined ? { username: patch.username } : {}),
        ...(patch.mascotId !== undefined ? { mascotId: patch.mascotId } : {}),
        ...(patch.hasAvatar !== undefined ? { hasAvatar: patch.hasAvatar } : {}),
      },
      () => this.sessionIsCurrent(epoch) && this.state.user?.id === user.id,
    );
    await this.enqueueProfile(() => this.flushProfilePublication(session, epoch));
    if (this.sessionIsCurrent(epoch) && this.state.user?.id === user.id) await this.mirrorProfile();
  }

  private async flushProfilePublication(
    session: { userId: string; ownerSessionId: number | null },
    epoch: number,
  ): Promise<void> {
    if (!this.sessionIsCurrent(epoch) || this.state.user?.id !== session.userId) return;
    if (!(await profileSessionStillCurrent(session))) return;
    if ((this.auth.retryAfterMs?.() ?? 0) > 0) {
      this.scheduleAuthRetry();
      return;
    }
    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        if ((this.auth.retryAfterMs?.() ?? 0) > 0) {
          this.scheduleAuthRetry();
          return;
        }
        const snapshot = await readProfilePublication(this.storage, session.userId);
        if (!hasPendingPublication(snapshot)) return;
        await markProfilePublicationSent(this.storage, session.userId, snapshot);
        await this.publishBoundProfile(session, pendingPatch(snapshot));
        if (!this.sessionIsCurrent(epoch) || this.state.user?.id !== session.userId) return;
        if (!(await profileSessionStillCurrent(session))) return;
        await confirmProfilePublication(this.storage, session.userId, snapshot);
      }
    } catch {
      this.scheduleAuthRetry();
    }
  }

  private async publishBoundProfile(session: { userId: string; ownerSessionId: number | null }, patch: SharedProfilePatch): Promise<void> {
    if (!(await profileSessionStillCurrent(session)) || this.state.user?.id !== session.userId) {
      throw new Error('profile_owner_changed');
    }
    if (this.auth.publishRemoteProfile) await this.auth.publishRemoteProfile(patch);
    else if (patch.username) await this.auth.publishRemoteUsername?.(patch.username);
    if (!(await profileSessionStillCurrent(session)) || this.state.user?.id !== session.userId) {
      throw new Error('profile_owner_changed');
    }
  }

  private async readBoundRemoteProfile(): Promise<RemoteSharedProfile | null> {
    if (this.auth.readRemoteProfile) return (await this.auth.readRemoteProfile()) ?? null;
    if (!this.auth.readRemoteUsername) return null;
    const username = await this.auth.readRemoteUsername();
    if (username == null) return null;
    return {
      username,
      usernamePresent: true,
      mascotId: null,
      mascotPresent: false,
      hasAvatar: null,
      avatarRemoved: false,
    };
  }

  private async hydrateSharedProfileOnce(): Promise<void> {
    const epoch = this.sessionEpoch;
    const user = this.state.user;
    if (!user) return;
    const session = await captureProfileSession(user.id);
    const current = () => this.sessionIsCurrent(epoch) && this.state.user?.id === user.id;
    if (!session || !current()) return;
    const still = async () => current() && (await profileSessionStillCurrent(session));
    await this.flushProfilePublication(session, epoch);
    const pendingNow = await readProfilePublication(this.storage, user.id);
    if (hasPendingPublication(pendingNow)) {
      if (current()) await this.mirrorProfile();
      return;
    }
    if ((this.auth.retryAfterMs?.() ?? 0) > 0) {
      this.scheduleAuthRetry();
      if (current()) await this.mirrorProfile();
      return;
    }
    let remote: RemoteSharedProfile | null = null;
    try {
      remote = await this.readBoundRemoteProfile();
    } catch {
      remote = null;
    }
    if (!(await still())) return;
    await this.flushProfilePublication(session, epoch);
    if (!(await still())) return;
    let publication = await readProfilePublication(this.storage, user.id);
    if (hasPendingPublication(publication)) {
      if (current()) await this.mirrorProfile();
      return;
    }
    if (remote) {
      try {
        remote = (await this.readBoundRemoteProfile()) ?? remote;
      } catch {
        /* keep the profile already read */
      }
      if (!(await still())) return;
    }
    const draft = await readSignupProfileDraftFor(this.storage, user);
    if (!(await still())) return;
    publication = await readProfilePublication(this.storage, user.id);
    if (!remote) {
      if (draft) await applySignupProfile(this.storage, user, current, remote);
      if (draft && (await still())) await clearObsoleteSignupAvatar(this.storage, user.id, user.email, draft, remote);
      if (current()) await this.mirrorProfile();
      return;
    }
    const usernameOpen = Boolean(draft && signupFieldStillOpen(publication, 'username') && !remote.username);
    const mascotOpen = Boolean(
      draft?.mascotId &&
        signupFieldStillOpen(publication, 'mascotId') &&
        !(remote.mascotPresent && remote.mascotId && remote.mascotId !== draft.mascotId),
    );
    if (draft && usernameOpen) {
      try {
        publication = await readProfilePublication(this.storage, user.id);
        if (!(await still())) return;
        await recordSignupProfileIntent(this.storage, user.id, {
          ...(signupFieldStillOpen(publication, 'username') ? { username: draft.username } : {}),
          ...(mascotOpen && signupFieldStillOpen(publication, 'mascotId') ? { mascotId: draft.mascotId } : {}),
        });
        await this.flushProfilePublication(session, epoch);
        publication = await readProfilePublication(this.storage, user.id);
        if (hasPendingPublication(publication) && publication.pending.username?.value === draft.username) {
          throw new Error('signup_profile_unconfirmed');
        }
        if (!(await still())) return;
        if (!hasPendingPublication(publication) && publication.confirmed.username === draft.username) {
          remote = {
            ...remote,
            username: draft.username,
            usernamePresent: true,
            mascotId: publication.confirmed.mascotId ?? remote.mascotId,
            mascotPresent: publication.confirmed.mascotId !== undefined ? true : remote.mascotPresent,
          };
        } else {
          remote = (await this.readBoundRemoteProfile()) ?? remote;
        }
      } catch {
        this.scheduleAuthRetry();
        await applySignupProfile(this.storage, user, current, remote);
        if (draft && (await still())) await clearObsoleteSignupAvatar(this.storage, user.id, user.email, draft, remote);
        if (current()) await this.mirrorProfile();
        return;
      }
    }
    if (!(await still())) return;
    publication = await readProfilePublication(this.storage, user.id);
    if (draft && current()) await applySignupProfile(this.storage, user, current, remote);
    if (!(await still())) return;
    const held = pendingPatch(await readProfilePublication(this.storage, user.id));
    await writeLocalProfileCache(
      this.storage,
      {
        ...(held.username !== undefined
          ? { username: held.username }
          : remote.usernamePresent || remote.username
            ? { username: remote.username }
            : {}),
        ...(held.mascotId !== undefined ? { mascotId: held.mascotId } : remote.mascotPresent ? { mascotId: remote.mascotId } : {}),
        ...(held.hasAvatar !== undefined ? { hasAvatar: held.hasAvatar } : remote.hasAvatar !== null ? { hasAvatar: remote.hasAvatar } : {}),
      },
      current,
    );
    if (draft && (await still())) {
      await clearObsoleteSignupAvatar(this.storage, user.id, user.email, draft, remote);
    }
    if (draft && remote.username && (await still())) {
      const latest = await readProfilePublication(this.storage, user.id);
      if (!(await still())) return;
      if (!signupFieldStillOpen(latest, 'username') || remote.username) {
        await clearAppliedSignupProfile(this.storage, user.id, user.email);
      }
      let confirmedAvatar: string | null = null;
      if (draft.avatarDataUrl && this.auth.readRemoteAvatar) {
        const read = await this.auth.readRemoteAvatar();
        if (read.status === 'present') confirmedAvatar = read.dataUrl;
      }
      if (!(await still())) return;
      await clearResidualSignupAvatar(this.storage, user.email, {
        mascotId: remote.mascotId,
        avatarDataUrl: confirmedAvatar,
      });
      await clearObsoleteSignupAvatar(this.storage, user.id, user.email, draft, remote);
    }
    if (!(await still())) return;
    await this.pullSharedAvatar(user.id, user.email, current, remote);
    if (current()) await this.mirrorProfile();
  }

  private async pullSharedAvatar(
    userId: string,
    email: string,
    current: () => boolean,
    remote: RemoteSharedProfile,
  ): Promise<void> {
    const { readPendingAvatar, clearAvatarCache, writeAvatarCache } = await import('../profile/avatarLocal.ts');
    if (await readPendingAvatar(this.storage, email)) return;
    if (remote.avatarRemoved) {
      if (!current()) return;
      await clearAvatarCache(this.storage, userId);
      await writeLocalProfileCache(this.storage, { hasAvatar: false, mascotId: null }, current);
      return;
    }
    const local = await readLocalProfileCache(this.storage);
    const localMascot = typeof local.mascotId === 'string' && local.mascotId ? local.mascotId : null;
    const remoteMascot = remote.mascotPresent && remote.mascotId ? remote.mascotId : null;
    const mascotActive = Boolean(localMascot || (remoteMascot && remote.hasAvatar !== true));
    // A leftover photo must not become the visible avatar while a mascot, or an explicit absence, is the stored choice.
    if (mascotActive || remote.hasAvatar === false) {
      if (!current()) return;
      if (remote.hasAvatar === false || local.hasAvatar === false) {
        await clearAvatarCache(this.storage, userId);
        await writeLocalProfileCache(
          this.storage,
          { hasAvatar: false, ...(mascotActive ? { mascotId: localMascot ?? remoteMascot } : {}) },
          current,
        );
      }
      return;
    }
    let read = this.auth.readRemoteAvatar ? await this.auth.readRemoteAvatar() : null;
    if (!read) {
      const token = this.getAccessToken();
      if (!token) return;
      const { downloadAvatarObjectResult } = await import('../profile/avatarRemote.ts');
      read = await downloadAvatarObjectResult(userId, token);
    }
    if (!current()) return;
    if (read.status === 'unavailable') return;
    if (read.status === 'absent') {
      await clearAvatarCache(this.storage, userId);
      await writeLocalProfileCache(this.storage, { hasAvatar: false }, current);
      return;
    }
    await writeAvatarCache(this.storage, userId, read.dataUrl);
    await writeLocalProfileCache(this.storage, { hasAvatar: true }, current);
  }

  private async alignSharedProfile(user: CloudUser, epoch: number): Promise<void> {
    if (!this.sessionIsCurrent(epoch) || this.state.user?.id !== user.id) return;
    if (!(await profileOwnerMatches(user.id))) return;
    await this.hydrateSharedProfile();
  }

  async readRefreshToken(): Promise<string | null> {
    if (isSqlitePreviewRuntime()) {
      const { loadAuthSession } = await import('../sqlitePreview/authSessionStore.ts');
      return (await loadAuthSession())?.refreshToken?.trim() || null;
    }
    const raw = await this.storage.getItem(CLOUD_SESSION_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { refreshToken?: string };
      return parsed.refreshToken?.trim() || null;
    } catch {
      return null;
    }
  }

  /** Drop this account's parked copies, then put the guest workspace back if it was active. */
  async wipeDeletedAccount(userId: string): Promise<void> {
    if (isSqlitePreviewRuntime()) {
      const { purgeNativeRemoteAccount } = await import('../sqlitePreview/nativeAccountSession.ts');
      const { clearProfilePublication } = await import('./profilePublication.ts');
      const { clearDurableSignupProfile } = await import('./signupProfileStore.ts');
      await this.auth.signOut();
      await clearProfilePublication(this.storage, userId);
      await clearDurableSignupProfile(userId);
      await purgeNativeRemoteAccount(userId);
      this.deletionLocked = false;
      this.setState({
        verifiedGuest: false,
        switchingWorkspace: false,
        user: null,
        lastSyncedAt: null,
        status: this.auth.configured ? 'signed_out' : 'unconfigured',
        pendingConfirmationEmail: null,
        pendingConfirmationReason: null,
        lastError: null,
        sessionReady: true,
      });
      return;
    }
    const active =
      this.state.user?.id ?? (await this.storage.getItem(CLOUD_ACTIVE_USER_KEY));
    await purgeAccountOwnedKeys(this.storage, userId, this.state.user?.id === userId ? this.state.user.email : undefined);
    await clearDeletionPending(this.storage);
    if (active !== userId) {
      this.deletionLocked = false;
      return;
    }
    await this.auth.signOut();
    await this.storage.removeItem(CLOUD_SESSION_KEY);
    await this.switchWorkspace(GUEST_OWNER_ID);
    await this.withSilentWrites(async () => {
      await cloudStep('workspace.mirror_preferences', 'local', () => this.mirrorPreferences());
      await cloudStep('workspace.mirror_profile', 'local', () => this.mirrorProfile());
    });
    this.deletionLocked = false;
    this.setState({
      verifiedGuest: !!this.workspaceDb, switchingWorkspace:false,
      user: null,
      lastSyncedAt: null,
      status: this.auth.configured ? 'signed_out' : 'unconfigured',
      pendingConfirmationEmail: null,
      pendingConfirmationReason: null,
      lastError: null,
      sessionReady: true,
    });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private setState(patch: Partial<CloudEngineState>): void {
    if(patch.lastError==='local_quota') this.quotaBlocked=true;
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private async withSilentWrites<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  async backupLocal(recordLast = true): Promise<string> {
    return this.withSilentWrites(async () => {
      const epoch = this.sessionEpoch;
      const ownerId = this.state.user?.id ?? (await this.storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
      const docs = await cloudStep('snapshot.read_documents', 'local', () => readDocs(this.storage));
      if (epoch !== this.sessionEpoch) throw new Error('backup_owner_changed');
      const key = await cloudStep('backup.verify_or_create','local',()=>verifiedBackup(this.storage,ownerId,docs));
      if (epoch !== this.sessionEpoch) throw new Error('backup_owner_changed');
      if (recordLast) {
        await this.storage.setItem(CLOUD_LAST_BACKUP_KEY, key);
        this.setState({ lastBackupKey: key });
      }
      return key;
    });
  }

  async parkWorkspace(ownerId: string): Promise<void> {
    const action = () => this.parkWorkspaceAdmitted(ownerId);
    return this.storage.withLibraryDocuments
      ? this.storage.withLibraryDocuments(action)
      : action();
  }

  private async parkWorkspaceAdmitted(ownerId: string): Promise<void> {
    const mutation = this.mutationEpoch;
    await this.withSilentWrites(async () => {
      const docs = await cloudStep('snapshot.read_documents', 'local', () => readDocs(this.storage));
      // A bound space has a complete index AND detached bodies. Combining the index
      // with the old guest vault would revive deleted files without their bodies.
      if (this.workspaceDb) await this.assertWorkspace(ownerId);
      if (!this.workspaceDb && ownerId === GUEST_OWNER_ID) {
        const matchesAccount = await activeDocsMatchAccount(this.storage);
        const preserved = await preserveGuestRepertoire(
          this.storage,
          matchesAccount ? null : (docs[StorageKeys.repertoires.key] ?? null),
        );
        if (preserved) docs[StorageKeys.repertoires.key] = preserved;
        else if (matchesAccount) {
          docs[StorageKeys.repertoires.key] = await this.storage.getItem(GUEST_PGN_VAULT_KEY);
        }
      }
      const key = cloudWorkspaceKey(ownerId);
      const existing = await cloudStep('workspace.read_previous','local',async()=>{
        try { return await this.storage.getItem(key); } catch(error) {
          if(!this.workspaceDb && reportCloudError('workspace.read_previous','local',error).kind==='local_size_limit')return null;
          throw error;
        }
      });
      const previous = parseWorkspace(existing,ownerId);
      if (this.workspaceDb && existing !== null && (!previous || previous.origin !== (ownerId === GUEST_OWNER_ID ? 'guest' : 'account') || JSON.parse(existing).ownerId !== ownerId))
        throw new Error('workspace_invalid');
      const payload = previous && docsEqual(previous.docs,docs) ? existing! : JSON.stringify({ownerId,origin:ownerId===GUEST_OWNER_ID?'guest':'account',docs});
      if(payload!==existing) await cloudStep('workspace.write', 'local', () => this.storage.setItem(key, payload));
      await cloudStep('workspace.verify', 'local', async () => {
        if (await this.storage.getItem(key) !== payload) throw new Error('workspace_verify_failed');
        if (mutation !== this.mutationEpoch) throw new Error('workspace_changed_during_park');
      });
    });
  }

  async restoreWorkspace(ownerId: string): Promise<boolean> {
    const action = () => this.restoreWorkspaceAdmitted(ownerId);
    return this.storage.withLibraryDocuments
      ? this.storage.withLibraryDocuments(action, true)
      : action();
  }

  private async restoreWorkspaceAdmitted(ownerId: string): Promise<boolean> {
    return this.withSilentWrites(async () => {
      const raw = await cloudStep('workspace.restore.read', 'local', () => this.storage.getItem(cloudWorkspaceKey(ownerId)));
      const parsed = parseWorkspace(raw, ownerId);
      if (raw !== null && (!parsed || parsed.ownerId !== ownerId ||
          (this.workspaceDb && (JSON.parse(raw).ownerId !== ownerId ||
            parsed.origin !== (ownerId === GUEST_OWNER_ID ? 'guest' : 'account')))))
        throw new Error('workspace_invalid');
      const expected = parsed?.docs ?? emptySyncableDocs();
      await cloudStep('workspace.restore.write_documents', 'local', () => writeDocs(this.storage, expected));
      if (this.workspaceDb && !docsEqual(expected,await readDocs(this.storage)))
        throw new Error('workspace_verify_failed');
      return !!parsed;
    });
  }

  /** Guest files exist only when they were saved as guest, never as a copy of an account. */
  async guestDataAvailable(): Promise<boolean> {
    if (await guestVaultHasStudies(this.storage)) return true;
    const parsed = parseWorkspace(
      await this.storage.getItem(cloudWorkspaceKey(GUEST_OWNER_ID)),
      GUEST_OWNER_ID,
    );
    return Boolean(parsed && parsed.origin === 'guest' && !docsAreEmpty(parsed.docs));
  }

  /**
   * Copy the guest space into the signed-in account. Does not run on sign-in.
   * The guest copy stays on the device.
   */
  async importGuestData(): Promise<
    | { ok: true; remoteVerified: true }
    | { ok: false; error: 'signed_out' | 'no_guest' | 'remote_unverified' }
  > {
    const epoch = this.sessionEpoch;
    const user = this.state.user;
    if (!user) return { ok: false, error: 'signed_out' };
    const stale = () => !this.sessionIsCurrent(epoch) || this.state.user?.id !== user.id;
    if (this.syncFlight) await this.syncFlight;
    if (stale()) return { ok: false, error: 'signed_out' };
    if (!(await this.guestDataAvailable())) return { ok: false, error: 'no_guest' };
    const guest = parseWorkspace(
      await this.storage.getItem(cloudWorkspaceKey(GUEST_OWNER_ID)),
      GUEST_OWNER_ID,
    );
    const vault = await this.storage.getItem(GUEST_PGN_VAULT_KEY);
    const guestDocs: Record<string, string | null> = { ...(guest?.docs ?? {}) };
    if (vault) {
      guestDocs[StorageKeys.repertoires.key] = mergeDocumentPayload(
        StorageKeys.repertoires.key,
        guestDocs[StorageKeys.repertoires.key] ?? null,
        vault,
      );
    }
    if (!guest && !vault) return { ok: false, error: 'no_guest' };
    const vaultIds = repertoireFileIds(guestDocs[StorageKeys.repertoires.key]);
    const auditBase = {
      at: new Date().toISOString(),
      userId: user.id,
      vaultFileIds: vaultIds,
    };
    let remoteDocs;
    try {
      remoteDocs = await this.remote.listDocuments(user.id);
    } catch {
      await writePgnPresenceAudit(this.storage, {
        ...auditBase,
        remoteReachable: false,
        remoteVerified: false,
        remoteFileIds: [],
        note: 'Supabase unreachable. Guest studies were left untouched.',
      });
      return { ok: false, error: 'remote_unverified' };
    }
    if (stale()) return { ok: false, error: 'signed_out' };
    const remoteMap = new Map(remoteDocs.map((doc) => [doc.docKey, doc]));
    await cloudStep('sync.backup', 'local', () => this.backupLocal(false));
    await writePgnPresenceAudit(this.storage, {
      ...auditBase,
      remoteReachable: true,
      remoteVerified: false,
      remoteFileIds: repertoireFileIds(remoteMap.get(StorageKeys.repertoires.key)?.payload),
      note: 'Remote repertoire listed before any guest copy.',
    });
    const local = await readDocs(this.storage);
    const guestImportKeys = await listExtendedSyncableStorageKeys(
      this.storage,
      remoteDocs.map((d) => d.docKey),
    );
    const merged: Record<string, string | null> = {};
    for (const key of guestImportKeys) {
      merged[key] = mergeDocumentPayload(key, mergeDocumentPayload(key, local[key] ?? null, guestDocs[key] ?? null), remoteMap.get(key)?.payload ?? null);
    }
    if (
      !repertoirePayloadCovers(merged[StorageKeys.repertoires.key], vaultIds)
    ) {
      await writePgnPresenceAudit(this.storage, {
        ...auditBase,
        at: new Date().toISOString(),
        remoteReachable: true,
        remoteVerified: false,
        remoteFileIds: repertoireFileIds(remoteMap.get(StorageKeys.repertoires.key)?.payload),
        note: 'Staged merge would drop a guest study. Nothing was written.',
      });
      return { ok: false, error: 'remote_unverified' };
    }
    try {
      for (const key of guestImportKeys) {
        if (stale()) return { ok: false, error: 'signed_out' };
        const next = merged[key];
        if (next == null) continue;
        await cloudStep('guest_import.upsert', 'remote', () => this.remote.upsertDocument(user.id, {
          docKey: key,
          payload: next,
          updatedAt: new Date().toISOString(),
          deletedAt: null,
          revision: (remoteMap.get(key)?.revision ?? 0) + 1,
        }));
      }
      const after = await this.remote.listDocuments(user.id);
      if (stale()) return { ok: false, error: 'signed_out' };
      const remotePayload =
        after.find((doc) => doc.docKey === StorageKeys.repertoires.key)?.payload ?? null;
      const verified = repertoirePayloadCovers(remotePayload, vaultIds);
      await writePgnPresenceAudit(this.storage, {
        ...auditBase,
        at: new Date().toISOString(),
        remoteReachable: true,
        remoteVerified: verified,
        remoteFileIds: repertoireFileIds(remotePayload),
        note: verified
          ? 'Guest studies are present in Supabase. The device vault was kept.'
          : 'Supabase did not return every guest study. Local account cache was not replaced.',
      });
      if (!verified) return { ok: false, error: 'remote_unverified' };
    } catch {
      await writePgnPresenceAudit(this.storage, {
        ...auditBase,
        at: new Date().toISOString(),
        remoteReachable: false,
        remoteVerified: false,
        remoteFileIds: [],
        note: 'Upload failed. Guest studies were left on the device.',
      });
      return { ok: false, error: 'remote_unverified' };
    }
    if (stale()) return { ok: false, error: 'signed_out' };
    await this.withSilentWrites(async () => {
      for (const key of guestImportKeys) {
        if (stale()) return;
        if (this.storage.updateItem) await this.storage.updateItem(key, live => stale() ? live : mergeDocumentPayload(key, live, merged[key] ?? null), 'cloud');
        else if (merged[key] != null) await this.storage.setItem(key, merged[key]!);
      }
      await cloudStep('workspace.mirror_preferences', 'local', () => this.mirrorPreferences());
      await cloudStep('workspace.mirror_profile', 'local', () => this.mirrorProfile());
    });
    if (stale()) return { ok: false, error: 'signed_out' };
    this.markPending();
    this.scheduleSync(50);
    await this.discardRepertoireCache();
    await this.parkWorkspace(user.id);
    return { ok: true, remoteVerified: true };
  }

  private async activeOwnerId(): Promise<string> {
    return (await this.storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  }

  /** Save whoever currently owns the active documents, without copying an account into guest. */
  private async parkCurrentOwner(): Promise<void> {
    await captureDevicePreferences(this.storage);
    const owner = this.state.user?.id ?? (await this.activeOwnerId());
    if (!this.workspaceDb && owner === GUEST_OWNER_ID) {
      await quarantineLegacyGuest(this.storage);
      if (await activeDocsMatchAccount(this.storage)) {
        await writeDocs(this.storage, emptySyncableDocs());
        return;
      }
    }
    await this.parkWorkspace(owner);
  }

  private async assertWorkspace(owner: string) {
    if (!this.workspaceDb) return;
    const control = await readControl(await this.workspaceDb());
    if (!control || control.pending || control.owner !== owner || await this.activeOwnerId() !== owner)
      throw new Error('workspace_changed');
  }

  // The durable intent precedes the first cross-engine replacement. An interrupted
  // switch is not a valid active workspace, even if the session already changed.
  private async switchWorkspace(target: string) {
    const action = () => this.switchWorkspaceAdmitted(target);
    return this.storage.withLibraryDocuments
      ? this.storage.withLibraryDocuments(action, true)
      : action();
  }

  private async switchWorkspaceAdmitted(target: string) {
    const previous = await this.activeOwnerId();
    const db = this.workspaceDb ? await this.workspaceDb() : null;
    const control = db ? await readControl(db) : null;
    if (db && !control) throw new Error('workspace_unbound');
    if (control && (control.owner !== previous || (control.pending && control.pending !== target)))
      throw new Error('workspace_changed');
    if (db && control) {
      this.setState({ switchingWorkspace:true, verifiedGuest:false });
      await recordWorkspace(db, control, previous, target);
    }
    const had = await this.restoreWorkspace(target);
    if (db) {
      const { inspectCorpus } = await import('../storage/runStorageMigrations.ts');
      await db.withTransaction(inspectCorpus);
    }
    if (await this.activeOwnerId() !== previous) throw new Error('workspace_changed');
    await this.storage.setItem(CLOUD_ACTIVE_USER_KEY, target);
    await bumpAccountSessionEpoch(this.storage);
    if (await this.activeOwnerId() !== target) throw new Error('workspace_changed');
    if (db && control) await recordWorkspace(db, {...control, epoch:(control.epoch ?? 0)+1, pending:target}, target, null);
    return had;
  }

  private async showOwner(ownerId: string, parked?: { ownerId: string; mutation: number }): Promise<boolean> {
      if (ownerId === GUEST_OWNER_ID) {
        const current = this.state.user?.id ?? (await this.activeOwnerId());
        if (current && current !== GUEST_OWNER_ID) {
          // signOut has already verified this exact owner snapshot. Re-parking
          // wastes quota and may overwrite it with a partially restored guest
          // if showOwner is retried after a storage failure.
          if (parked?.ownerId !== current || parked.mutation !== this.mutationEpoch) {
            await this.parkWorkspace(current);
            if (parked) { parked.ownerId = current; parked.mutation = this.mutationEpoch; }
          }
        }
        else if (!this.workspaceDb && !(await activeDocsMatchAccount(this.storage))) {
          const live = await this.storage.getItem(StorageKeys.repertoires.key);
          await preserveGuestRepertoire(this.storage, live);
        }
      }
    const had = await this.switchWorkspace(ownerId);
    if (!this.workspaceDb && ownerId === GUEST_OWNER_ID) {
      await quarantineLegacyGuest(this.storage);
      await presentEmptyGuestLibrary(this.storage);
    }
    await applyDevicePreferences(this.storage);
    await this.withSilentWrites(async () => {
      await cloudStep('workspace.mirror_preferences', 'local', () => this.mirrorPreferences());
      await cloudStep('workspace.mirror_profile', 'local', () => this.mirrorProfile());
    });
    await this.invalidateDeferredWork();
    if (this.workspaceDb) await this.assertWorkspace(ownerId);
    return had;
  }

  private async invalidateDeferredWork(): Promise<void> {
    try {
      const { pgnTranslationQueue } = await import('../pgnComments/PgnTranslationQueue.ts');
      if (pgnTranslationQueue.matchesStorage(this.storage)) {
        pgnTranslationQueue.discardHeldWork();
        const { pgnCommentTranslationStore } = await import('../pgnComments/PgnCommentTranslationStore.ts');
        pgnCommentTranslationStore.discardCachedSnapshot();
      }
    } catch {
      // Translation work is also stored in the account workspace.
    }
    await this.discardRepertoireCache();
  }

  private async discardRepertoireCache(): Promise<void> {
    if (this.storage !== defaultKeyValueStorage) return;
    try {
      // Lot 02B: game library shares the syncable workspace; drop its cache on
      // account/workspace switches like the openings stores (domain map gap).
      const { getActiveGameLibraryStore } = await import(
        '../gameLibrary/activeLibraryStore.ts'
      );
      getActiveGameLibraryStore().discardCachedSnapshot();
    } catch {
      // The next parties screen load reads storage again.
    }
    try {
      const { repertoireService } = await import('../repertoire/index.ts');
      repertoireService.discardCachedSnapshot();
    } catch {
      // The next screen load reads storage again.
    }
    try {
      const { openingMasteryStore } = await import('../repertoire/OpeningMasteryStore.ts');
      openingMasteryStore.discardCachedSnapshot();
    } catch {
      // Next load will read the active workspace.
    }
    try {
      const { openingEnrichmentStore } = await import(
        '../repertoire/OpeningEnrichmentStore.ts'
      );
      openingEnrichmentStore.discardCachedSnapshot();
    } catch {
      // Next openings screen reload reads enrichment storage again.
    }
    try {
      const { openingFolderSheetStore } = await import(
        '../repertoire/OpeningFolderSheetStore.ts'
      );
      openingFolderSheetStore.discardCachedSnapshot();
    } catch {
      // Next folder-sheet screen reload reads sheet storage again.
    }
    try {
      const { openingReviewLineActivationStore } = await import(
        '../repertoire/OpeningReviewLineActivationStore.ts'
      );
      openingReviewLineActivationStore.discardCachedSnapshot();
    } catch {
      // Next review entry reloads line-activation storage.
    }
  }

  /** Pull merged preferences into the in-memory store when it uses this storage. */
  private async mirrorPreferences(): Promise<void> {
    try {
      const { preferencesStore } = await import('../preferences/PreferencesStore.ts');
      if (!preferencesStore.usesStorage(this.storage)) return;
      await preferencesStore.reloadFromStorage();
    } catch {
      // The stored document is already updated. The next launch reads it.
    }
  }

  private async mirrorProfile(): Promise<void> {
    try {
      const { profileStore } = await import('../profile/ProfileStore.ts');
      if (!profileStore.usesStorage(this.storage)) return;
      await profileStore.reloadFromStorage();
    } catch {
      // The stored document is already updated. The next launch reads it.
    }
  }

  private async settleAccountLifecycle(): Promise<void> {
    if (this.deletionLocked) return;
    try {
      const { settleAccountLifecycle } = await import('./accountLifecycle.ts');
      await settleAccountLifecycle(this);
    } catch {
      // Avatar upload and deletion resume must not block the session.
    }
  }

  async hydrate(): Promise<CloudEngineState> {
    if (this.isolated) {
      await this.selectIsolated();
      return this.getState();
    }
    if (isSqlitePreviewRuntime()) return this.hydrateSqliteAuth();
    const epoch = this.sessionEpoch;
    const current = () => this.sessionEpoch === epoch;
    try {
      if (!this.auth.configured) {
        this.setState({ status: 'unconfigured', user: null });
      } else {
        if (this.auth.hydrate) await this.auth.hydrate();
        if (!current()) return this.getState();
        const user = await this.auth.getUser();
        await this.assertWorkspace(user?.id ?? GUEST_OWNER_ID);
        const backup = await this.storage.getItem(CLOUD_LAST_BACKUP_KEY);
        if (!current()) return this.getState();
        if (!user) {
          this.setState({ status: 'signed_out', user: null, lastBackupKey: backup });
          // A verified boot never rewrites guest documents as a side effect of hydration.
          if (this.workspaceDb) {
            this.setState({ verifiedGuest:true, switchingWorkspace:false, sessionReady:true });
            return this.getState();
          }
          await quarantineLegacyGuest(this.storage);
          const owner = await this.activeOwnerId();
          if (owner !== GUEST_OWNER_ID) {
            await this.parkWorkspace(owner);
            await this.showOwner(GUEST_OWNER_ID);
          } else {
            await presentEmptyGuestLibrary(this.storage);
            await this.discardRepertoireCache();
          }
        } else {
          const active = await this.activeOwnerId();
          if (!current()) return this.getState();
          if (active !== user.id && active !== GUEST_OWNER_ID) {
            await this.parkWorkspace(active);
            if (!current()) return this.getState();
            await this.showOwner(user.id);
          } else if (active !== user.id) {
            await this.storage.setItem(CLOUD_ACTIVE_USER_KEY, user.id);
            await bumpAccountSessionEpoch(this.storage);
          }
          if (!current()) return this.getState();
          this.setState({ user, verifiedGuest:false, switchingWorkspace:false, lastBackupKey: backup, status: 'pending' });
          // Unblock Openings/account UI as soon as the local workspace is restored.
          // Remote sync continues in the background and invalidates the repertoire
          // cache via libraryRevision when documents actually change.
          if (!this.state.sessionReady) this.setState({ sessionReady: true });
          await this.sync();
          if (!current()) return this.getState();
          await this.settleAccountLifecycle();
        }
      }
    } catch (error) {
      if (!current()) return this.getState();
      if (this.state.user) {
        const diagnostic = reportCloudError('hydrate.restore', 'local', error);
        const offline = diagnostic.kind === 'offline';
        this.setState({
          status: offline ? 'offline' : 'error',
          lastError: this.state.lastError === 'local_save_failed' ? 'local_save_failed' : ['unexpected', 'offline'].includes(diagnostic.kind) ? 'sync_failed' : diagnostic.kind,
        });
      }
    } finally {
      if (!this.state.sessionReady) this.setState({ sessionReady: true });
    }
    return this.getState();
  }

  async signUp(email: string, password: string, options?: AuthAttemptOptions) {
    return this.authenticate(email, () => this.auth.signUp(email, password, options), 'signup', options);
  }

  async signIn(
    email: string,
    password: string,
    options?: { abandoned?: () => boolean },
  ) {
    if (this.isolated) {
      try {
        const user = await this.selectIsolated({ email, password });
        if (!user) throw Error('owner_changed');
        return { ok: true as const, user };
      } catch {
        return { ok: false as const, error: 'unexpected' as const };
      }
    }
    return this.authenticate(email, () => this.auth.signIn(email, password, options), 'signin', options);
  }

  async resendSignupConfirmation(email: string) {
    if (!validAuthEmail(email)) return { ok: false, error: 'email_invalid' as const };
    if (!this.auth.configured) return { ok: false as const, error: 'unconfigured' as const };
    if (confirmationResendWaitSeconds() > 0) {
      return { ok: false as const, error: 'rate_limited' as const };
    }
    const result = await this.auth.resendSignupConfirmation(email);
    if (result.ok) markConfirmationEmailSent();
    return result;
  }

  dismissPendingConfirmation(): void {
    this.setState({ pendingConfirmationEmail: null, pendingConfirmationReason: null });
  }

  async recoverPassword(email: string) {
    if (!validAuthEmail(email)) return { ok: false, error: 'email_invalid' as const };
    return this.auth.recoverPassword(email);
  }

  async signOut(): Promise<{ ok: true } | { ok: false; error: 'unexpected'; reason?: CloudErrorKind }> {
    if (isSqlitePreviewRuntime()) return this.signOutSqliteAuth();
    if (this.isolated) {
      try {
        await this.selectIsolated(null);
        return { ok: true };
      } catch {
        return { ok: false, error: 'unexpected' };
      }
    }
    if (!this.storage.withLibraryDocuments) return this.signOutAdmitted();
    try {
      return await this.storage.withLibraryDocuments(() => this.signOutAdmitted(), true);
    } catch (error) {
      const diagnostic = reportCloudError('signout.workspace', 'local', error);
      return { ok: false, error: 'unexpected', reason: diagnostic.kind };
    }
  }

  private async signOutAdmitted(): Promise<{ ok: true } | { ok: false; error: 'unexpected'; reason?: CloudErrorKind }> {
    this.releaseAccountDeletion();
    const accountId = this.state.user?.id ?? null;
    const began = await cloudOperationCoordinator.tryBegin('sign-out', accountId, undefined, this.storage);
    if (!began.ok) {
      return { ok: false, error: 'unexpected', reason: 'unexpected' };
    }
    const signOutToken = began.lock.token;
    try {
      const epoch = this.bumpSession();
      if(this.workspaceDb)this.setState({switchingWorkspace:true});
      let parkedOwner = accountId;
      try {
        if (accountId) await this.parkWorkspace(accountId);
        else { await this.parkCurrentOwner(); parkedOwner = await this.activeOwnerId(); }
      } catch (error) {
        const diagnostic = reportCloudError('signout.park_workspace', 'local', error);
        if (!this.sessionIsCurrent(epoch)) return { ok: true };
        // Parking failed: keep the account session. Clearing the user first would
        // show guest mode while the account studies are still in the live store.
        this.setState({ lastError: diagnostic.kind, sessionReady: true, switchingWorkspace:false });
        return { ok: false, error: 'unexpected', reason: diagnostic.kind };
      }
      const parked = { ownerId: parkedOwner ?? GUEST_OWNER_ID, mutation: this.mutationEpoch };
      setAuthDraftEmail('');
      const signedOut = {
        user: null,
        lastSyncedAt: null,
        status: this.auth.configured ? ('signed_out' as const) : ('unconfigured' as const),
        pendingConfirmationEmail: null,
        pendingConfirmationReason: null,
        sessionReady: true,
      };
      // The account copy is parked. Hide it before the auth round-trip finishes.
      this.setState({ ...signedOut, verifiedGuest:false, switchingWorkspace:!!this.workspaceDb, lastError: null });
      await this.discardRepertoireCache();
      try {
        await cloudStep('signout.end_auth_session', 'local', () => this.endAuthSession());
        if (!this.sessionIsCurrent(epoch)) return { ok: true };
        await cloudStep('signout.remove_session', 'local', () => this.storage.removeItem(CLOUD_SESSION_KEY));
        await cloudStep('signout.restore_guest', 'local', () => this.showOwner(GUEST_OWNER_ID, parked));
      } catch (error) {
        const diagnostic = reportCloudError('signout.finish', 'local', error);
        if (!this.sessionIsCurrent(epoch)) return { ok: true };
        if (parked.mutation !== this.mutationEpoch) {
          // Auth cleanup may have completed, but a newer local edit has not been
          // parked. Never clear it merely to display the guest workspace.
          this.setState({ status: 'error', lastError: diagnostic.kind, sessionReady: false });
          return { ok: false, error: 'unexpected', reason: diagnostic.kind };
        }
        await this.storage.removeItem(CLOUD_SESSION_KEY).catch(error => { reportCloudError('signout.retry_remove_session', 'local', error); });
        await this.showOwner(GUEST_OWNER_ID, parked).catch(async error => {
          reportCloudError('signout.retry_restore_guest', 'local', error);
          if (parked.mutation !== this.mutationEpoch) throw reportCloudError('signout.unparked_edit', 'local', new Error('workspace_changed_during_signout'));
          this.setState({ status: 'error', lastError: 'local_save_failed', sessionReady: false });
          throw error;
        });
        this.setState({ ...signedOut, verifiedGuest:!!this.workspaceDb, switchingWorkspace:false, lastError: 'sign_out_failed' });
        return { ok: false, error: 'unexpected' };
      }
      if (!this.sessionIsCurrent(epoch)) return { ok: true };
      this.setState({ ...signedOut, verifiedGuest:!!this.workspaceDb, switchingWorkspace:false, lastError: null });
      return { ok: true };
    } finally {
      cloudOperationCoordinator.endByToken(signOutToken);
    }
  }

  /** Memory auth has no access token. Supabase must not sync on the anon key. */
  private hasAuthenticatedSession(): boolean {
    if (typeof this.auth.token !== 'function') return true;
    return Boolean(this.auth.token()?.trim());
  }

  private authenticate(
    email: string,
    action: () => ReturnType<CloudAuth['signIn']>,
    source: 'signup' | 'signin',
    options?: AuthAttemptOptions,
  ): Promise<CloudAuthResult> {
    if (this.deletionLocked) return Promise.resolve({ ok: false, error: 'unexpected' });
    if (!validAuthEmail(email)) return Promise.resolve({ ok: false, error: 'email_invalid' });
    const requestKey = `${source}:${email.trim().toLowerCase()}`;
    if (this.authFlight && this.authFlightEpoch === this.sessionEpoch && !this.authAbandoned?.()) {
      return this.authFlightKey === requestKey ? this.authFlight : Promise.resolve({ ok: false, error: 'unexpected' });
    }
    // An abandoned attempt still holds the sign-in lock until its request returns.
    // Release that lock so a new attempt can start; the late response stays discarded.
    if (this.authAbandoned?.() && this.authLockToken) {
      cloudOperationCoordinator.endByToken(this.authLockToken);
      this.authLockToken = null;
    }
    const authEpoch = this.sessionEpoch;
    const start = () => this.sessionIsCurrent(authEpoch)
      ? this.authenticateOnce(email, action, source, options)
      : Promise.resolve({ ok: false as const, error: 'unexpected' as const });
    // Published SQLite libraries reject the historical document gate
    // (`library_schema_invalid`). SQLite auth does not park or replace that library.
    const flight = (!isSqlitePreviewRuntime() && this.storage.withLibraryDocuments
      ? this.storage.withLibraryDocuments(start, true)
      : start()).catch((error): CloudAuthResult => { this.noteBackgroundFailure('auth.prepare_workspace',error); return { ok: false, error: 'local_save_failed' }; });
    this.authFlightEpoch = this.sessionEpoch;
    this.authFlightKey = requestKey;
    this.authAbandoned = options?.abandoned;
    const wrapped = flight.finally(() => { if (this.authFlight === wrapped) this.authFlight = null; });
    this.authFlight = wrapped;
    return wrapped;
  }

  private async hydrateSqliteAuth(): Promise<CloudEngineState> {
    const epoch = this.sessionEpoch;
    try {
      if (!this.auth.configured) {
        this.setState({ status: 'unconfigured', user: null, sessionReady: true });
        return this.getState();
      }
      if (this.auth.hydrate) await this.auth.hydrate();
      if (!this.sessionIsCurrent(epoch)) return this.getState();
      const user = await this.auth.getUser();
      this.setState({
        user,
        status: user ? 'offline' : 'signed_out',
        lastError: null,
        sessionReady: true,
        verifiedGuest: !user,
        localSave: user ? 'saved' : 'idle',
      });
      if (user) await this.revalidateAuth();
    } catch (error) {
      const diagnostic = reportCloudError('hydrate.sqlite', 'local', error);
      try {
        if (this.auth.hydrate) await this.auth.hydrate();
        const saved = await this.auth.getUser();
        if (saved && this.sessionIsCurrent(epoch)) {
          this.setState({
            user: saved,
            status: 'offline',
            lastError: diagnostic.kind,
            sessionReady: true,
            verifiedGuest: false,
          });
          return this.getState();
        }
      } catch {
        /* keep the failure below */
      }
      this.setState({
        status: diagnostic.kind === 'offline' ? 'offline' : 'error',
        lastError: diagnostic.kind,
        sessionReady: true,
      });
    }
    return this.getState();
  }

  private async signOutSqliteAuth(): Promise<{ ok: true } | { ok: false; error: 'unexpected'; reason?: CloudErrorKind }> {
    const epoch = this.bumpSession();
    try {
      await this.auth.signOut();
      const { signOutNativeSqlitePreviewAccount } = await import('../sqlitePreview/nativeAccountSession.ts');
      await signOutNativeSqlitePreviewAccount();
      if (!this.sessionIsCurrent(epoch)) return { ok: true };
      this.setState({
        user: null,
        status: this.auth.configured ? 'signed_out' : 'unconfigured',
        pendingConfirmationEmail: null,
        pendingConfirmationReason: null,
        lastError: null,
        sessionReady: true,
        verifiedGuest: true,
        profileHydrating: false,
        localSave: 'idle',
      });
      return { ok: true };
    } catch (error) {
      const diagnostic = reportCloudError('signout.sqlite', 'local', error);
      this.setState({ lastError: diagnostic.kind, sessionReady: true });
      return { ok: false, error: 'unexpected', reason: diagnostic.kind };
    }
  }

  private async authenticateSqliteOnce(
    email: string,
    action: () => ReturnType<CloudAuth['signIn']>,
    source: 'signup' | 'signin',
    options?: { abandoned?: () => boolean },
  ): Promise<CloudAuthResult> {
    if (!this.auth.configured) {
      this.setState({ status: 'unconfigured' });
      return { ok: false, error: 'unconfigured' };
    }
    const epoch = this.bumpSession();
    const result = await action();
    if (!this.sessionIsCurrent(epoch) || options?.abandoned?.()) {
      if (result.ok) await this.auth.signOut();
      return { ok: false, error: 'unexpected' };
    }
    const needsConfirm =
      !result.ok && (result.error === 'confirm_email' || result.error === 'email_not_confirmed');
    if (!result.ok) {
      if (result.error === 'confirm_email') markConfirmationEmailSent();
      this.setState({
        status: 'signed_out',
        user: null,
        lastError: null,
        pendingConfirmationEmail: needsConfirm ? email.trim() : null,
        pendingConfirmationReason: needsConfirm ? source : null,
        sessionReady: true,
      });
      return result;
    }
    if (!this.hasAuthenticatedSession()) {
      markConfirmationEmailSent();
      this.setState({
        status: 'signed_out',
        user: null,
        pendingConfirmationEmail: email.trim(),
        pendingConfirmationReason: 'signup',
        sessionReady: true,
      });
      return { ok: false, error: 'confirm_email', email: email.trim() };
    }
    this.setState({ localSave: 'saving' });
    try {
      const { admitNativeRemoteAccount } = await import('../sqlitePreview/nativeAccountSession.ts');
      await admitNativeRemoteAccount(result.user.id);
    } catch (error) {
      await this.auth.signOut();
      const diagnostic = reportCloudError('auth.sqlite_owner', 'local', error);
      this.setState({
        user: null,
        status: 'signed_out',
        lastError: 'local_save_failed',
        sessionReady: true,
        localSave: 'failed',
        profileHydrating: false,
      });
      return { ok: false, error: 'local_save_failed', message: diagnostic.kind };
    }
    if (!this.sessionIsCurrent(epoch)) return { ok: false, error: 'unexpected' };
    setAuthDraftEmail('');
    this.setState({
      user: result.user,
      verifiedGuest: false,
      switchingWorkspace: false,
      lastSyncedAt: null,
      status: 'synced',
      lastError: null,
      pendingConfirmationEmail: null,
      pendingConfirmationReason: null,
      sessionReady: true,
      localSave: 'saved',
    });
    await this.alignSharedProfile(result.user, epoch);
    if (this.sessionIsCurrent(epoch)) await this.settleAccountLifecycle();
    return result;
  }

  private async authenticateOnce(
    email: string,
    action: () => ReturnType<CloudAuth['signIn']>,
    source: 'signup' | 'signin',
    options?: { abandoned?: () => boolean },
  ) {
    if (isSqlitePreviewRuntime()) return this.authenticateSqliteOnce(email, action, source, options);
    if (!this.auth.configured) {
      this.setState({ status: 'unconfigured' });
      return { ok: false as const, error: 'unconfigured' as const };
    }
    const lockKind = source === 'signin' ? 'sign-in' : 'account-switch';
    const began = await cloudOperationCoordinator.tryBegin(lockKind, null, source, this.storage);
    if (!began.ok) {
      return { ok: false as const, error: 'unexpected' as const };
    }
    const authToken = began.lock.token;
    this.authLockToken = authToken;
    let releaseAuthLock = true;
    const epoch = this.bumpSession();
    try {
      if(this.workspaceDb)this.setState({switchingWorkspace:true});
      await this.backupLocal();
      if (!this.sessionIsCurrent(epoch)) {
        return { ok: false as const, error: 'unexpected' as const };
      }
      await this.parkCurrentOwner();
      if (!this.sessionIsCurrent(epoch) || options?.abandoned?.()) return { ok: false as const, error: 'unexpected' as const };
      const result = await action();
      if (!this.sessionIsCurrent(epoch)) return { ok: false as const, error: 'unexpected' as const };
      if (options?.abandoned?.()) {
        await this.endAuthSession();
        await this.storage.removeItem(CLOUD_SESSION_KEY);
        if (!this.sessionIsCurrent(epoch)) return { ok: false as const, error: 'unexpected' as const };
        this.setState({
          user: null,
          status: this.auth.configured ? 'signed_out' : 'unconfigured',
          pendingConfirmationEmail: null,
          pendingConfirmationReason: null,
          lastError: null,
          sessionReady: true,
        });
        return { ok: false as const, error: 'unexpected' as const };
      }
      if (!this.sessionIsCurrent(epoch)) {
        return result.ok ? { ok: false as const, error: 'unexpected' as const } : result;
      }
      const needsConfirm =
        !result.ok && (result.error === 'confirm_email' || result.error === 'email_not_confirmed');
      if (!result.ok) {
        if (result.error === 'confirm_email') markConfirmationEmailSent();
        this.setState({
          status: this.auth.configured ? 'signed_out' : 'unconfigured',
          user: null,
          lastError: null,
          pendingConfirmationEmail: needsConfirm ? email.trim() : null,
          pendingConfirmationReason: needsConfirm ? source : null,
          sessionReady: true,
        });
        return result;
      }
      if (!this.hasAuthenticatedSession()) {
        markConfirmationEmailSent();
        this.setState({
          status: 'signed_out',
          user: null,
          lastError: null,
          pendingConfirmationEmail: email.trim(),
          pendingConfirmationReason: 'signup',
          sessionReady: true,
        });
        return { ok: false as const, error: 'confirm_email' as const, email: email.trim() };
      }
      await this.showOwner(result.user.id);
      if (!this.sessionIsCurrent(epoch)) {
        return { ok: false as const, error: 'unexpected' as const };
      }
      setAuthDraftEmail('');
      this.setState({
        user: result.user, verifiedGuest:false, switchingWorkspace:false,
        lastSyncedAt: null,
        status: 'pending',
        lastError: null,
        pendingConfirmationEmail: null,
        pendingConfirmationReason: null,
        sessionReady: true,
        localSave: 'saved',
      });
      await this.alignSharedProfile(result.user, epoch);
      if (!this.sessionIsCurrent(epoch)) return { ok: false as const, error: 'unexpected' as const };
      // Release before sync — performSync also takes the inter-op lock.
      cloudOperationCoordinator.endByToken(authToken);
      if (this.authLockToken === authToken) this.authLockToken = null;
      releaseAuthLock = false;
      await authRequest(() => this.sync(), 2000).catch(() => undefined);
      if (this.state.user?.id !== result.user.id) return { ok: false as const, error: 'session_expired' as const };
      return result;
    } finally {
      if (releaseAuthLock) {
        cloudOperationCoordinator.endByToken(authToken);
        if (this.authLockToken === authToken) this.authLockToken = null;
      }
      if(this.workspaceDb && this.sessionIsCurrent(epoch) && this.state.switchingWorkspace) {
        const owner=this.state.user?.id ?? GUEST_OWNER_ID;
        await this.assertWorkspace(owner);
        this.setState({switchingWorkspace:false,verifiedGuest:owner===GUEST_OWNER_ID});
      }
    }
  }

  noteBackgroundFailure(stage: string,error:unknown):void {
    const diagnostic=reportCloudError(stage,'local',error);
    if(this.state.user)this.setState({status:'error',lastError:diagnostic.kind});
  }

  markOffline(): void {
    if (this.deletionLocked || !this.state.user || this.quotaBlocked) return;
    this.setState({ status: 'offline', lastError: null });
  }

  sync(options?: { allowCellular?: boolean; automatic?: boolean }): Promise<CloudEngineState> {
    if (isCloudSyncDisabled() || isSqlitePreviewRuntime()) return Promise.resolve(this.getState());
    if(this.isolated || this.disposed || this.state.switchingWorkspace)return Promise.resolve(this.getState());
    if (this.personalBackupHold) return Promise.resolve(this.getState());
    if (options?.automatic && this.quotaBlocked) return Promise.resolve(this.getState());
    // A manual/network request replaces a scheduled retry, rather than leaving
    // another transfer to fire after this one has completed.
    if (this.syncTimer) { clearTimeout(this.syncTimer); this.syncTimer = null; }
    if (this.syncFlight) {
      return this.flightEpoch === this.sessionEpoch ? this.syncFlight : this.syncFlight.then(() => this.sync(options));
    }
    if(!options?.automatic)this.quotaBlocked=false;
    // Acquire before the first await, including transport/authentication probes.
    this.syncing = true;
    this.flightEpoch = this.sessionEpoch;
    this.followUpSync = false;
    this.syncAudit = { passes: this.syncAudit.passes + 1, reads: 0, pushes: 0, applies: 0, pending: [] };
    const epoch = this.sessionEpoch;
    const flight = Promise.resolve().then(() => this.sessionIsCurrent(epoch) ? this.performSync(options) : this.getState()).catch(error => {
      const diagnostic = reportCloudError('sync.prepare', 'local', error);
      if (this.sessionIsCurrent(epoch)) this.setState({ status: 'error', lastError: diagnostic.kind });
      return this.getState();
    });
    const wrapped = flight.finally(() => {
      if (this.syncFlight === wrapped) {
        this.syncFlight = null;
        this.syncing = false;
      }
    });
    this.syncFlight = wrapped;
    return wrapped;
  }

  private async performSync(options?: { allowCellular?: boolean }): Promise<CloudEngineState> {
    const epoch = this.sessionEpoch;
    const action = () => this.sessionIsCurrent(epoch)
      ? this.performSyncAdmitted(options)
      : Promise.resolve(this.getState());
    return this.storage.withLibraryDocuments
      ? this.storage.withLibraryDocuments(action)
      : action();
  }

  private async performSyncAdmitted(options?: { allowCellular?: boolean }): Promise<CloudEngineState> {
    if (this.deletionLocked || this.personalBackupHold) return this.getState();
    const deletion = await readDeletionPending(this.storage);
    if (deletion && deletion.userId === this.state.user?.id) {
      const { resumePendingAccountDeletion } = await import('./accountLifecycle.ts');
      await resumePendingAccountDeletion(this);
      if (await readDeletionPending(this.storage)) { this.noteDeletionUncertain(); return this.getState(); }
      if (!this.state.user) return this.getState();
    }
    const epoch = this.sessionEpoch;
    if (this.failedLocalKeys.size || this.state.lastError === 'local_save_failed') {
      this.setState({ status: 'error', lastError: 'local_save_failed' });
      return this.getState();
    }
    if (typeof this.auth.token === 'function' && !this.auth.token()?.trim()) {
      this.setState({
        status: this.auth.configured ? 'signed_out' : 'unconfigured',
        user: null,
        lastError: null,
      });
      return this.getState();
    }
    const user = this.state.user ?? (await this.auth.getUser());
    if (!this.auth.configured) {
      this.setState({ status: 'unconfigured' });
      return this.getState();
    }
    if (!user) {
      this.setState({ status: 'signed_out', user: null });
      return this.getState();
    }
    const ownerId = user.id;
    const stale = () =>
      !this.sessionIsCurrent(epoch) || (this.state.user != null && this.state.user.id !== ownerId);
    const decision = await decideCloudTransfer(options?.allowCellular === true);
    if (stale()) return this.getState();
    if (decision.offline) {
      this.setState({ user, status: 'offline', lastError: null });
      return this.getState();
    }
    if (decision.defer) {
      this.setState({ user, status: 'waiting_wifi', lastError: null });
      return this.getState();
    }
    this.setState({ user, status: 'syncing', lastError: null, scoreSchemaPending: false, scoreStoreUnavailable: false });
    // Serialize against restore / account switch (Lot 10 inter-op lock).
    const began = await cloudOperationCoordinator.tryBegin(
      'sync',
      ownerId,
      undefined,
      this.storage,
    );
    if (!began.ok) {
      this.setState({
        user,
        status: 'pending',
        lastError: null,
      });
      return this.getState();
    }
    const syncToken = began.lock.token;
    try {
      await this.assertWorkspace(ownerId);
      this.syncAudit.reads++;
      const remoteDocs = await cloudStep('sync.list_documents', 'remote', () => this.remote.listDocuments(user.id));
      if (stale()) return this.getState();
      const remoteMap = new Map(remoteDocs.map((doc) => [doc.docKey, doc]));
      const syncKeys = await listExtendedSyncableStorageKeys(
        this.storage,
        remoteDocs.map((d) => d.docKey),
      );
      const localRead = await cloudStep('sync.read_documents', 'local', () =>
        readDocsWithSuspend(this.storage),
      );
      const localDocs = localRead.docs;
      const suspendedKeys = new Set(localRead.suspendedKeys);
      if (stale()) return this.getState();
      const localGen = parseWorkspaceGeneration(localDocs[WORKSPACE_GENERATION_DOC_KEY] ?? null);
      const remoteGen = parseWorkspaceGeneration(
        remoteMap.get(WORKSPACE_GENERATION_DOC_KEY)?.payload ?? null,
      );
      // Stale device after keep-local replace: pull/merge only — never push older corpus.
      const blockPush = remoteGenerationBlocksPush(localGen, remoteGen);
      if (syncKeys.some(key => remoteMap.get(key)?.payload != null && !documentPayloadsEqual(remoteMap.get(key)?.payload, localDocs[key]))) {
        await cloudStep('sync.backup', 'local', () => this.backupLocal(false));
      }
      const scoreRemote = this.remote.openingScoreRemote?.(ownerId);
      let scoreGeneration: number | undefined;
      let scoreStoreUnavailable = false;
      if (scoreRemote) {
        try {
          scoreGeneration = await cloudStep('score.workspace_binding', 'local', async () =>
            (await import('../openingScore/store.ts')).bindScoreWorkspace(ownerId, localGen?.generation ?? 0));
        } catch (error) {
          // A local score-journal failure is not a missing score RPC and must not
          // stop document sync. Keep the local cause visible on the engine state.
          scoreStoreUnavailable = true;
          reportCloudError('score.workspace_binding', 'local', error);
        }
      }
      if (scoreRemote && scoreGeneration !== undefined && (blockPush || scoreGeneration !== (remoteGen?.generation ?? 0))) {
        const { writePersistedCloudHold } = await import('../personalBackup/restoreJournal.ts');
        if (stale() || (await this.activeOwnerId()) !== ownerId || stale()) return this.getState();
        await writePersistedCloudHold(this.storage, {
          version: 1, ownerId, reason: 'restore', sinceIso: new Date().toISOString(),
        });
        if (!stale()) this.beginPersonalBackupHold();
        return this.getState();
      }
      const merged: Record<string, string | null> = { ...localDocs };
      const refreshRemoteRow = async (key: string): Promise<CloudDocument | undefined> => {
        const latest = await this.remote.listDocuments(ownerId);
        for (const doc of latest) remoteMap.set(doc.docKey, doc);
        return remoteMap.get(key);
      };
      const push = async (key: string, payload: string): Promise<boolean> => {
        if (blockPush) return true;
        const sessionUser = await this.auth.getUser();
        if (stale() || !sessionUser || sessionUser.id !== ownerId) return false;
        const attemptUpsert = async (expectedRevision: number) => {
          await this.assertWorkspace(ownerId);
          await this.remote.upsertDocument(ownerId, {
            docKey: key,
            payload,
            updatedAt: new Date().toISOString(),
            deletedAt: null,
            revision: expectedRevision + 1,
          });
        };
        try {
          await cloudStep('sync.upsert_document', 'remote', () =>
            attemptUpsert(remoteMap.get(key)?.revision ?? 0),
          );
        } catch (error) {
          const kind =
            error instanceof CloudOperationError
              ? error.kind
              : error instanceof Error
                ? error.message
                : '';
          if (kind !== 'sync_conflict') throw error;
          // Concurrent remote writer — re-read, reconcile, retry once.
          const freshRemote = await refreshRemoteRow(key);
          if (stale()) return false;
          const reconciled = mergeDocumentPayload(
            key,
            payload,
            freshRemote?.payload ?? null,
          );
          if (reconciled == null) return true;
          merged[key] = reconciled;
          if (documentPayloadsEqual(reconciled, freshRemote?.payload ?? null)) {
            return true;
          }
          try {
            await cloudStep('sync.upsert_document_retry', 'remote', async () => {
              await this.assertWorkspace(ownerId);
              await this.remote.upsertDocument(ownerId, {
                docKey: key,
                payload: reconciled,
                updatedAt: new Date().toISOString(),
                deletedAt: null,
                revision: (freshRemote?.revision ?? 0) + 1,
              });
            });
            remoteMap.set(key, {
              docKey: key,
              payload: reconciled,
              updatedAt: new Date().toISOString(),
              deletedAt: null,
              revision: (freshRemote?.revision ?? 0) + 1,
            });
            this.syncAudit.pushes++;
            return true;
          } catch (retryError) {
            const retryKind =
              retryError instanceof CloudOperationError
                ? retryError.kind
                : retryError instanceof Error
                  ? retryError.message
                  : '';
            if (retryKind === 'sync_conflict') {
              this.requireFollowUp('remote_differs', key);
              return true;
            }
            throw retryError;
          }
        }
        if (stale()) return false;
        this.syncAudit.pushes++;
        const previous = remoteMap.get(key);
        remoteMap.set(key, {
          docKey: key,
          payload,
          updatedAt: new Date().toISOString(),
          deletedAt: null,
          revision: (previous?.revision ?? 0) + 1,
        });
        return true;
      };
      const remotePayloadOf = (doc: CloudDocument | undefined): string | null =>
        !doc || doc.deletedAt ? null : doc.payload;
      for (const key of syncKeys) {
        if (stale()) return this.getState();
        // Lot 06: never push/merge the suspended game-library KV blob.
        if (suspendedKeys.has(key)) {
          merged[key] = localDocs[key] ?? null;
          continue;
        }
        const local = localDocs[key] ?? null;
        const remote = remotePayloadOf(remoteMap.get(key));
        const next = mergeDocumentPayload(key, local, remote);
        merged[key] = next;
        if (next == null || documentPayloadsEqual(next, remote)) continue;
        if (!(await push(key, next))) return this.getState();
      }
      if (stale()) return this.getState();
      const seen = this.mutationEpoch;
      const freshRead = await cloudStep('sync.reread_documents', 'local', () =>
        readDocsWithSuspend(this.storage),
      );
      const fresh = freshRead.docs;
      for (const key of freshRead.suspendedKeys) suspendedKeys.add(key);
      for (const key of syncKeys) {
        if (stale()) return this.getState();
        if (suspendedKeys.has(key)) continue;
        if (documentPayloadsEqual(fresh[key], localDocs[key])) continue;
        const next = mergeDocumentPayload(key, fresh[key] ?? null, merged[key] ?? null);
        merged[key] = next;
        if (next == null || documentPayloadsEqual(next, remoteMap.get(key)?.payload)) continue;
        if (!(await push(key, next))) return this.getState();
      }
      if (this.mutationEpoch !== seen) this.requireFollowUp('local_mutation');
      if (stale()) return this.getState();
      this.syncAudit.reads++;
      const confirmed = new Map(
        (await cloudStep('sync.verify_remote', 'remote', () => this.remote.listDocuments(ownerId))).map(
          (doc) =>
            [
              doc.docKey,
              doc.deletedAt ? null : doc.payload,
            ] as const,
        ),
      );
      if (stale()) return this.getState();
      for (const key of syncKeys) {
        if (suspendedKeys.has(key)) continue;
        const combined = mergeDocumentPayload(key, merged[key] ?? null, confirmed.get(key) ?? null);
        if (!documentPayloadsEqual(combined, confirmed.get(key) ?? null)) this.requireFollowUp('remote_differs', key);
        merged[key] = combined;
      }
      for (const key of syncKeys) {
        if (stale()) return this.getState();
        if (suspendedKeys.has(key)) continue;
        let repertoireChanged=false;
        const apply = (onDisk: string | null) => {
          if (stale()) return onDisk;
          const safe = mergeDocumentPayload(key, onDisk, merged[key] ?? null);
          if(key===StorageKeys.repertoires.key && !documentPayloadsEqual(safe,onDisk))repertoireChanged=true;
          if (!documentPayloadsEqual(safe, merged[key])) this.requireFollowUp('local_differs', key);
          if (!documentPayloadsEqual(safe, onDisk)) this.syncAudit.applies++;
          return documentPayloadsEqual(safe, onDisk) ? onDisk : safe;
        };
        try {
          if (this.storage.updateItem) await cloudStep('sync.apply_local', 'local', () => this.storage.updateItem!(key, apply, 'cloud'));
          else {
            const value = apply(await cloudStep('sync.apply_read', 'local', () => this.storage.getItem(key)));
            if (stale()) return this.getState();
            if (value != null) await cloudStep('sync.apply_write', 'local', () => this.storage.setItem(key, value));
          }
        } catch (error) {
          const { isGameLibrarySyncSuspendedError } = await import(
            '../gameLibrary/sqlite/publishedLibrarySync.ts'
          );
          if (isGameLibrarySyncSuspendedError(error)) {
            suspendedKeys.add(key);
            continue;
          }
          throw error;
        }
        if(repertoireChanged && !stale()) {
          await this.discardRepertoireCache();
          if(!stale())this.setState({libraryRevision:(this.state.libraryRevision??0)+1});
        }
      }
      await cloudStep('workspace.mirror_preferences', 'local', () => this.mirrorPreferences());
      await cloudStep('workspace.mirror_profile', 'local', () => this.mirrorProfile());
      if (stale()) return this.getState();
      await this.settleAccountLifecycle();
      if (stale()) return this.getState();
      let scoreSchemaPending = false;
      if (scoreRemote && scoreGeneration !== undefined) {
        const { transferScoreJournal } = await import('../openingScore/transport.ts');
        const assertCurrent = async () => {
          if (stale() || this.personalBackupHold || this.deletionLocked ||
            (await this.activeOwnerId()) !== ownerId) throw new Error('account_changed');
          const wifi = await decideCloudTransfer(options?.allowCellular === true);
          if (stale()) throw new Error('account_changed');
          if (wifi.offline || wifi.defer) {
            this.setState({ status: wifi.offline ? 'offline' : 'waiting_wifi', lastError: null });
            throw new Error('score_transfer_paused');
          }
        };
        try {
          // Keep successful pagination independent of the network error retry budget.
          const maxScorePages = 2_048;
          for (let pass = 0; pass < maxScorePages; pass++) {
            const page = await transferScoreJournal({
              owner: ownerId, generation: scoreGeneration, remote: scoreRemote, assertCurrent,
            });
            if (!page.more) break;
            if (pass === maxScorePages - 1) this.requireFollowUp('remote_differs');
          }
          if (await cloudStep('score.read_collisions', 'local', async () =>
            (await import('../openingScore/store.ts')).hasScoreConflicts(ownerId))) {
            throw new CloudOperationError('sync_conflict', 'score.collision', 'local');
          }
        } catch (error) {
          // Unapplied production score RPCs must not block document sync.
          if (!isSchemaMissingError(error)) throw error;
          scoreSchemaPending = true;
        }
      }
      // Lot 06 paginated SQLite library sync — optional remote, flag-gated; never KV blob.
      const libraryRemote = this.remote.gameLibraryRemote?.(ownerId);
      if (libraryRemote && this.workspaceDb) {
        const db = await this.workspaceDb();
        const { probePaginatedLibrarySyncReadiness } = await import(
          '../gameLibrary/sqlite/publishedLibrarySync.ts'
        );
        const ready = await probePaginatedLibrarySyncReadiness(db, ownerId);
        if (ready.ready) {
          try {
            const { transferLibraryJournal, countLibrarySyncConflicts } = await import(
              '../gameLibrary/sqlite/librarySyncProtocol.ts'
            );
            const assertCurrent = async () => {
              if (
                stale() ||
                this.personalBackupHold ||
                this.deletionLocked ||
                (await this.activeOwnerId()) !== ownerId
              ) {
                throw new Error('account_changed');
              }
            };
            const maxLibraryPages = 2_048;
            for (let pass = 0; pass < maxLibraryPages; pass++) {
              const page = await transferLibraryJournal({
                db,
                owner: ownerId,
                generation: Number(ready.generation),
                remote: libraryRemote,
                assertCurrent,
              });
              if (!page.more) break;
              if (pass === maxLibraryPages - 1) this.requireFollowUp('remote_differs');
            }
            if ((await countLibrarySyncConflicts(db, ownerId, Number(ready.generation))) > 0) {
              throw new CloudOperationError('sync_conflict', 'library.collision', 'local');
            }
          } catch (error) {
            // Unapplied production RPCs must not break document sync (vc30 compat).
            const { isLibrarySyncSchemaMissing } = await import(
              '../gameLibrary/sqlite/publishedLibrarySync.ts'
            );
            if (!isLibrarySyncSchemaMissing(error)) throw error;
          }
        }
      }
      if (this.failedLocalKeys.size) this.noteLocalSaveFailure([...this.failedLocalKeys][0]);
      if (this.state.status === 'error' || this.state.status === 'offline') return this.getState();
      if (this.followUpSync) {
        this.setState({ status: 'pending', lastError: null });
      } else {
        this.setState({
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          scoreSchemaPending,
          scoreStoreUnavailable,
        });
        this.retryAttempt = 0;
      }
    } catch (error) {
      if (stale()) return this.getState();
      if (error instanceof Error && error.message === 'score_transfer_paused') return this.getState();
      const diagnostic = reportCloudError('sync.transfer', 'remote', error);
      const offline = diagnostic.kind === 'offline';
      this.setState({
        status: offline ? 'offline' : 'error',
        lastError: this.state.lastError === 'local_save_failed' ? 'local_save_failed' : ['unexpected', 'offline'].includes(diagnostic.kind) ? 'sync_failed' : diagnostic.kind,
      });
    } finally {
      cloudOperationCoordinator.endByToken(syncToken);
      if (!stale() && this.quotaBlocked) {
        this.followUpSync = false;
        if(this.syncTimer){clearTimeout(this.syncTimer);this.syncTimer=null;}
      } else if (!stale() && this.followUpSync && !this.deletionLocked && this.state.user) {
        this.followUpSync = false;
        if (this.retryAttempt < 3) this.scheduleSync([50, 1000, 5000][this.retryAttempt++]);
        else this.setState({ status: 'error', lastError: 'sync_failed' });
      } else if (!stale() && (this.state.status === 'error' || this.state.status === 'offline') && this.retryAttempt < 3) {
        this.scheduleSync([2000, 8000, 30000][this.retryAttempt++]);
      }
    }
    return this.getState();
  }

  markPending(): void {
    if (this.deletionLocked) return;
    if (this.state.user && this.state.status !== 'unconfigured') {
      this.setState({ status: 'pending' });
    }
  }

  noteLocalSaveFailure(key = '*'): void {
    this.failedLocalKeys.add(key);
    if (!this.state.user || this.deletionLocked) return;
    this.setState({ status: 'error', lastError: 'local_save_failed', localSave: 'failed' });
  }

  noteAvatarTransferFailure(): void {
    if (!this.state.user || this.deletionLocked) return;
    this.setState({ status: 'error', lastError: 'avatar_transfer_failed' });
  }

  notifyScoreMutation(ownerId: string): void {
    if (this.remote.openingScoreRemote && this.state.user?.id === ownerId) {
      this.notifyLocalMutation('opening-score');
    }
  }

  notifyLocalMutation(key = '*'): void {
    if(this.disposed)return;
    this.mutationEpoch += 1;
    this.failedLocalKeys.delete(key);
    if (!this.failedLocalKeys.size && this.state.lastError === 'local_save_failed') this.setState({ lastError: null });
    if (this.deletionLocked || this.personalBackupHold || !this.state.user) return;
    if(this.quotaBlocked)return;
    if (this.syncing) {
      this.requireFollowUp('local_mutation', key);
      if (this.state.status !== 'offline' && this.state.status !== 'waiting_wifi') {
        this.setState({ status: 'pending', lastError: null });
      }
      return;
    }
    if(this.quotaBlocked)return;
    void this.queueLocalMutation().catch(error=>this.noteBackgroundFailure('sync.queue_mutation',error));
  }

  private async queueLocalMutation(): Promise<void> {
    const epoch = this.sessionEpoch;
    const auto = await readCloudAutoSyncEnabled(this.storage);
    if (!auto) {
      this.markPending();
      return;
    }
    const decision = await decideCloudTransfer(false);
    if (!this.sessionIsCurrent(epoch) || !this.state.user || this.deletionLocked || this.personalBackupHold || this.syncing || this.quotaBlocked) return;
    if (decision.offline) {
      this.setState({ status: 'offline', lastError: null });
      return;
    }
    this.markPending();
    this.scheduleSync();
  }

  scheduleSync(delayMs = 800): void {
    if (this.deletionLocked || this.personalBackupHold || this.quotaBlocked || this.disposed) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      void (async () => {
        try {
          if (!(await readCloudAutoSyncEnabled(this.storage))) return;
          await this.sync({ automatic: true });
          if (this.state.status === 'synced' && this.state.user) {
            const { maybeCreateAutomaticPrivateCloudBackup } = await import(
              './privateCloudBackups.ts'
            );
            await maybeCreateAutomaticPrivateCloudBackup({
              storage: this.storage,
              remote: this.remote,
              userId: this.state.user.id,
            });
          }
        } catch (error) {
          this.noteBackgroundFailure('sync.timer', error);
        }
      })();
    }, delayMs);
    (this.syncTimer as unknown as { unref?: () => void }).unref?.();
  }
}

export async function restoreBackup(
  storage: KeyValueStorage,
  backupKey: string,
): Promise<boolean> {
  try {
    const raw = await storage.getItem(backupKey);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { ownerId?: string; docs?: Record<string, string | null> };
    const owner = (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
    if ((parsed.ownerId ?? GUEST_OWNER_ID) !== owner || !parsed.docs || typeof parsed.docs !== 'object' || Array.isArray(parsed.docs)) return false;
    const restoreKeys = await listExtendedSyncableStorageKeys(storage, Object.keys(parsed.docs));
    if (restoreKeys.some(key => parsed.docs![key] != null && typeof parsed.docs![key] !== 'string')) return false;
    const before = await readDocs(storage);
    await verifiedBackup(storage, owner, before);
    for (const key of restoreKeys) {
      if (((await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID) !== owner) return false;
      const backup = parsed.docs[key] ?? null;
      if (!backup) continue;
      const merge = (live: string | null) => mergeDocumentPayload(key, live, backup);
      if (storage.updateItem) await storage.updateItem(key, merge);
      else await storage.setItem(key, merge(await storage.getItem(key))!);
    }
    return true;
  } catch {
    return false;
  }
}
