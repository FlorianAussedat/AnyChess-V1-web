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
  private readonly unconfirmed = new Set<string>();

  /** Marks a pending address as confirmed, the same transition as opening the email link. */
  confirmEmail(email: string): void {
    this.unconfirmed.delete(email.trim().toLowerCase());
  }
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

  probeAccount?: () => Promise<'exists' | 'gone' | 'unknown'>;

  async signUp(email: string, password: string): Promise<CloudAuthResult> {
    const key = email.trim().toLowerCase();
    if (password.length < 6) return { ok: false, error: 'weak_password' };
    if (this.users.has(key)) return { ok: false, error: 'email_taken' };
    const user = this.seed(key, password);
    if (this.confirmEmails) {
      this.unconfirmed.add(user.email);
      return { ok: false, error: 'confirm_email', email: user.email, pendingUserId: user.id };
    }
    this.current = user;
    return { ok: true, user };
  }

  async signIn(email: string, password: string): Promise<CloudAuthResult> {
    const row = this.users.get(email.trim().toLowerCase());
    if (!row || row.password !== password) return { ok: false, error: 'invalid_credentials' };
    if (this.unconfirmed.has(row.email)) return { ok: false, error: 'email_not_confirmed' };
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

  /**
   * In-memory atomic replace (Lot 10 tests). Mirrors the prepared SQL RPC:
   * one synchronous bucket swap — never a sequential upsert storm.
   */
  async replaceWorkspaceAtomic(
    userId: string,
    input: {
      documents: Array<{
        docKey: string;
        payload: string | null;
        deletedAt: string | null;
        updatedAt: string;
      }>;
      generationDocKey: string;
      generationPayload: string;
      newGeneration: number;
    },
  ): Promise<{ ok: true; generation: number; documentCount: number }> {
    const bucket = this.bucket(userId);
    const existingGen = bucket.get(input.generationDocKey);
    let remoteGen = 0;
    if (existingGen?.payload) {
      try {
        const parsed = JSON.parse(existingGen.payload) as { generation?: number };
        if (typeof parsed.generation === 'number') remoteGen = parsed.generation;
      } catch {
        remoteGen = 0;
      }
    }
    if (input.newGeneration <= remoteGen) {
      throw new Error('generation_not_strictly_greater');
    }
    const next = new Map<string, CloudDocument>();
    const stamp = new Date().toISOString();
    for (const [key, doc] of bucket) {
      if (!doc.deletedAt) {
        next.set(key, {
          ...doc,
          payload: null,
          deletedAt: stamp,
          updatedAt: stamp,
          revision: (doc.revision ?? 0) + 1,
        });
      } else {
        next.set(key, { ...doc });
      }
    }
    for (const doc of input.documents) {
      const prev = next.get(doc.docKey);
      next.set(doc.docKey, {
        docKey: doc.docKey,
        payload: doc.payload,
        deletedAt: doc.deletedAt,
        updatedAt: doc.updatedAt,
        revision: (prev?.revision ?? 0) + 1,
      });
    }
    const genPrev = next.get(input.generationDocKey);
    next.set(input.generationDocKey, {
      docKey: input.generationDocKey,
      payload: input.generationPayload,
      deletedAt: null,
      updatedAt: stamp,
      revision: (genPrev?.revision ?? 0) + 1,
    });
    this.docs.set(userId, next);
    return {
      ok: true,
      generation: input.newGeneration,
      documentCount: input.documents.length,
    };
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
