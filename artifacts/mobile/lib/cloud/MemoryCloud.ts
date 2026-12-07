import type {
  CloudAuth,
  CloudAuthResult,
  CloudDocument,
  CloudPrivateBackupMeta,
  CloudPrivateBackupRecord,
  CloudRemote,
  CloudUser,
} from './types.ts';

type MemoryUser = CloudUser & { password: string };

export class MemoryCloudAuth implements CloudAuth {
  readonly configured = true;
  /** When set, sign-up does not open a session (same as Supabase confirm-email). */
  confirmEmails = false;
  private current: CloudUser | null = null;
  private readonly users = new Map<string, MemoryUser>();
  recoveries: string[] = [];
  resent: string[] = [];

  seed(email: string, password: string, id = `user_${this.users.size + 1}`): CloudUser {
    const user = { id, email: email.trim().toLowerCase(), password };
    this.users.set(user.email, user);
    return { id: user.id, email: user.email };
  }

  async getUser(): Promise<CloudUser | null> {
    return this.current;
  }

  async signUp(email: string, password: string): Promise<CloudAuthResult> {
    const key = email.trim().toLowerCase();
    if (password.length < 6) return { ok: false, error: 'weak_password' };
    if (this.users.has(key)) return { ok: false, error: 'email_taken' };
    const user = this.seed(key, password);
    if (this.confirmEmails) {
      return { ok: false, error: 'confirm_email', email: user.email, pendingUserId: user.id };
    }
    this.current = user;
    return { ok: true, user };
  }

  async signIn(email: string, password: string): Promise<CloudAuthResult> {
    const row = this.users.get(email.trim().toLowerCase());
    if (!row || row.password !== password) return { ok: false, error: 'invalid_credentials' };
    this.current = { id: row.id, email: row.email };
    return { ok: true, user: this.current };
  }

  async signOut(): Promise<void> {
    this.current = null;
  }

  async resendSignupConfirmation(email: string): Promise<{ ok: boolean }> {
    this.resent.push(email.trim().toLowerCase());
    return { ok: true };
  }

  async recoverPassword(email: string): Promise<{ ok: boolean }> {
    this.recoveries.push(email.trim().toLowerCase());
    return { ok: true };
  }
}

export class MemoryCloudRemote implements CloudRemote {
  private readonly docs = new Map<string, Map<string, CloudDocument>>();
  private readonly privateBackups = new Map<
    string,
    Map<string, CloudPrivateBackupRecord>
  >();

  private bucket(userId: string): Map<string, CloudDocument> {
    let row = this.docs.get(userId);
    if (!row) {
      row = new Map();
      this.docs.set(userId, row);
    }
    return row;
  }

  private backupBucket(userId: string): Map<string, CloudPrivateBackupRecord> {
    let row = this.privateBackups.get(userId);
    if (!row) {
      row = new Map();
      this.privateBackups.set(userId, row);
    }
    return row;
  }

  async listDocuments(userId: string): Promise<CloudDocument[]> {
    // Include tombstones so deletes reconcile and revision floors stay accurate.
    return [...this.bucket(userId).values()].map((doc) => ({ ...doc }));
  }

  async upsertDocument(userId: string, doc: CloudDocument): Promise<void> {
    this.bucket(userId).set(doc.docKey, { ...doc });
  }

  peek(userId: string, docKey: string): CloudDocument | undefined {
    return this.docs.get(userId)?.get(docKey);
  }

  async listPrivateBackups(userId: string): Promise<CloudPrivateBackupMeta[]> {
    return [...this.backupBucket(userId).values()].map(
      ({ fileText: _f, ...meta }) => meta,
    );
  }

  async putPrivateBackup(
    userId: string,
    backup: CloudPrivateBackupRecord,
  ): Promise<CloudPrivateBackupMeta> {
    const bucket = this.backupBucket(userId);
    for (const existing of bucket.values()) {
      if (existing.contentSha256 === backup.contentSha256) {
        const { fileText: _f, ...meta } = existing;
        return meta;
      }
    }
    bucket.set(backup.id, { ...backup });
    const { fileText: _f, ...meta } = backup;
    return meta;
  }

  async getPrivateBackup(
    userId: string,
    backupId: string,
  ): Promise<CloudPrivateBackupRecord | null> {
    return this.backupBucket(userId).get(backupId) ?? null;
  }

  async deletePrivateBackup(userId: string, backupId: string): Promise<void> {
    this.backupBucket(userId).delete(backupId);
  }
}
