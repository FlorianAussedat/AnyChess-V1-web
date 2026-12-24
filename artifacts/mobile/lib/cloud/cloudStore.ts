import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  defaultKeyValueStorage,
  subscribeKeyValueErrors,
  subscribeKeyValueWrites,
} from '../storage/AsyncKeyValueStorage.ts';
import { CloudSyncEngine } from './CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from './MemoryCloud.ts';
import { SupabaseCloudAuth, SupabaseCloudRemote } from './SupabaseCloud.ts';
import { isSupabaseConfigured, logMissingSupabaseConfig } from './supabaseConfig.ts';
import { CLOUD_SESSION_KEY, isSyncableStorageKey } from './syncableKeys.ts';
import type { CloudAuth, CloudRemote, CloudSession } from './types.ts';

class UnconfiguredAuth implements CloudAuth {
  readonly configured = false;
  async getUser() {
    return null;
  }
  async signUp() {
    return { ok: false as const, error: 'unconfigured' as const };
  }
  async signIn() {
    return { ok: false as const, error: 'unconfigured' as const };
  }
  async signOut() {}
  async recoverPassword() {
    return { ok: false, error: 'unconfigured' as const };
  }
  async resendSignupConfirmation() {
    return { ok: false, error: 'unconfigured' as const };
  }
}

export function createCloudEngine(
  storage: KeyValueStorage = defaultKeyValueStorage,
  deps?: { auth?: CloudAuth; remote?: CloudRemote },
): CloudSyncEngine {
  if (deps?.auth && deps.remote) {
    return new CloudSyncEngine(storage, deps.auth, deps.remote);
  }
  if (!isSupabaseConfigured()) logMissingSupabaseConfig();
  if (isSupabaseConfigured()) {
    const auth = new SupabaseCloudAuth({
      async load() {
        const { isSqlitePreviewRuntime } = await import('../sqlitePreview/runtime.ts');
        if (isSqlitePreviewRuntime()) {
          const { loadAuthSession } = await import('../sqlitePreview/authSessionStore.ts');
          return loadAuthSession();
        }
        const raw = await storage.getItem(CLOUD_SESSION_KEY);
        if (!raw) return null;
        try {
          return JSON.parse(raw) as CloudSession;
        } catch {
          return null;
        }
      },
      async save(session) {
        const { isSqlitePreviewRuntime } = await import('../sqlitePreview/runtime.ts');
        if (isSqlitePreviewRuntime()) {
          const { saveAuthSession } = await import('../sqlitePreview/authSessionStore.ts');
          await saveAuthSession(session);
          return;
        }
        if (!session) await storage.removeItem(CLOUD_SESSION_KEY);
        else await storage.setItem(CLOUD_SESSION_KEY, JSON.stringify(session));
      },
    });
    return new CloudSyncEngine(storage, auth, new SupabaseCloudRemote(auth));
  }
  return new CloudSyncEngine(storage, new UnconfiguredAuth(), new MemoryCloudRemote());
}

export const cloudSyncEngine = createCloudEngine();

let engineForTests: CloudSyncEngine | null = null;

/** UI tests render against a memory engine. Production always uses the singleton. */
export function setCloudEngineForTests(engine: CloudSyncEngine | null): void {
  engineForTests = engine;
}

export function getActiveCloudEngine(): CloudSyncEngine {
  return engineForTests ?? cloudSyncEngine;
}

subscribeKeyValueWrites((key, source) => {
  if (source !== 'cloud' && isSyncableStorageKey(key)) cloudSyncEngine.notifyLocalMutation(key);
});

subscribeKeyValueErrors((key) => {
  if (isSyncableStorageKey(key)) cloudSyncEngine.noteLocalSaveFailure(key);
});

export async function hydrateCloudSession(): Promise<void> {
  if (isSupabaseConfigured() && cloudSyncEngine.getState().status === 'unconfigured') {
    // Engine was created before env was available in some tests; hydrate still reports unconfigured.
  }
  await cloudSyncEngine.hydrate();
}
