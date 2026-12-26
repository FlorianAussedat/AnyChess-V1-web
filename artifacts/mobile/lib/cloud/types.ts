import type { ScoreEvent } from '../openingScore/score.ts';
import type { ScoreRemote } from '../openingScore/transport.ts';
import type { LibrarySyncRemote } from '../gameLibrary/sqlite/librarySyncProtocol.ts';
export type CloudSyncStatus =
  | 'unconfigured'
  | 'signed_out'
  | 'synced'
  | 'pending'
  | 'syncing'
  | 'error'
  | 'offline'
  | 'waiting_wifi';

export type PendingConfirmationReason = 'signup' | 'signin';

export type CloudUser = {
  id: string;
  email: string;
};

export type CloudSession = {
  accessToken: string;
  refreshToken?: string;
  user: CloudUser;
};

export type CloudDocument = {
  docKey: string;
  payload: string | null;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
};

export type CloudAuthError =
  | 'invalid_credentials'
  | 'email_taken'
  | 'weak_password'
  | 'confirm_email'
  | 'email_not_confirmed'
  | 'email_invalid'
  | 'rate_limited'
  | 'offline'
  | 'rejected'
  | 'unexpected'
  | 'unconfigured'
  | 'signup_ambiguous'
  | 'timeout'
  | 'service_unavailable'
  | 'session_expired'
  | 'local_save_failed';

export type CloudAuthResult =
  | { ok: true; user: CloudUser }
  | {
      ok: false;
      error: CloudAuthError;
      message?: string;
      email?: string;
      pendingUserId?: string;
      retryAfterSeconds?: number;
    };

export type AuthAttemptOptions = { abandoned?: () => boolean; username?: string };

export type AuthSessionVerdict =
  | 'absent'
  | 'offline'
  | 'unavailable'
  | 'valid'
  | 'renewed'
  | 'refused'
  | 'gone';

/** Result of making the current access token usable for an authenticated request. */
export type SessionEnsureResult =
  | { status: 'ready'; token: string; userId: string }
  | { status: 'absent' }
  | { status: 'expired' }
  | { status: 'offline' }
  | { status: 'unavailable' };

export interface CloudAuth {
  configured: boolean;
  /** The adapter detaches server revocation and awaits only durable local cleanup. */
  readonly localSignOutOnly?: boolean;
  hydrate?(): Promise<CloudUser | null>;
  token?(): string | null;
  /** Refresh an expired access token when a refresh token can still renew it. */
  ensureAccessToken?(): Promise<SessionEnsureResult>;
  refreshSession?(): Promise<boolean>;
  getUser(): Promise<CloudUser | null>;
  probeAccount?(): Promise<'exists' | 'gone' | 'unknown'>;
  inspectSession?(): Promise<AuthSessionVerdict>;
  readRemoteUsername?(): Promise<string | null>;
  publishRemoteUsername?(username: string): Promise<void>;
  readRemoteProfile?(): Promise<import('./sharedProfile.ts').RemoteSharedProfile | null>;
  publishRemoteProfile?(patch: import('./sharedProfile.ts').SharedProfilePatch): Promise<void>;
  readRemoteAvatar?(): Promise<import('./sharedProfile.ts').RemoteAvatarRead>;
  retryAfterMs?(): number;
  signUp(email: string, password: string, options?: AuthAttemptOptions): Promise<CloudAuthResult>;
  signIn(email: string, password: string, options?: AuthAttemptOptions): Promise<CloudAuthResult>;
  signOut(): Promise<void>;
  resendSignupConfirmation(email: string): Promise<{ ok: boolean; error?: CloudAuthError }>;
  recoverPassword(email: string): Promise<{ ok: boolean; error?: CloudAuthError }>;
}

/** Independent historical cloud backup — never merged into live sync docs. */
export type CloudPrivateBackupMeta = {
  id: string;
  createdAtIso: string;
  label?: string | null;
  /** Manual backups are retained until the user deletes them; automatic follow retention. */
  source?: 'manual' | 'automatic';
  /** When true, never auto-prune (manual keep). */
  keepForever?: boolean;
  inventory: {
    folderCount: number;
    fileCount: number;
    lineCount: number;
    sheetCount: number;
    attemptCount: number;
    gameCount: number;
    preferencesIncluded: boolean;
    docKeyCount: number;
    scoreEventCount?: number;
  };
  byteSize: number;
  contentSha256: string;
};

export type CloudPrivateBackupRecord = CloudPrivateBackupMeta & {
  /** Portable .anychess wire text (gzip or json). */
  fileText: string;
};

/** Payload for an atomic full-workspace replace (Lot 10 keep-local). */
export type CloudWorkspaceReplaceDocument = {
  docKey: string;
  payload: string | null;
  deletedAt: string | null;
  updatedAt: string;
};

export interface CloudRemote {
  openingScoreRemote?(ownerId: string): ScoreRemote;
  /** Lot 06 paginated SQLite library sync — Memory/test remotes only until server GO. */
  gameLibraryRemote?(ownerId: string): LibrarySyncRemote;
  listDocuments(userId: string): Promise<CloudDocument[]>;
  upsertDocument(userId: string, doc: CloudDocument): Promise<void>;
  /**
   * Lot 10 — atomic full replace of the caller's sync documents + generation.
   * Required for keep-local. Sequential upserts are NOT a substitute.
   */
  replaceWorkspaceAtomic?(
    userId: string,
    input: {
      documents: CloudWorkspaceReplaceDocument[];
      generationDocKey: string;
      generationPayload: string;
      newGeneration: number;
      score?: { expectedGeneration: number; token: string; events: readonly ScoreEvent[]; assertCurrent?: () => void | Promise<void> };
    },
  ): Promise<{ ok: true; generation: number; documentCount: number }>;
  /** Optional Lot 10 private historical backups (separate from user_documents). */
  listPrivateBackups?(userId: string): Promise<CloudPrivateBackupMeta[]>;
  putPrivateBackup?(
    userId: string,
    backup: CloudPrivateBackupRecord,
  ): Promise<CloudPrivateBackupMeta>;
  getPrivateBackup?(
    userId: string,
    backupId: string,
  ): Promise<CloudPrivateBackupRecord | null>;
  deletePrivateBackup?(userId: string, backupId: string): Promise<void>;
}

export type CloudSnapshot = {
  ownerId: string;
  docs: Record<string, string | null>;
};
