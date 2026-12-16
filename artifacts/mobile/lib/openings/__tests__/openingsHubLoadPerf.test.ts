/**
 * Openings hub load performance — shell paints without waiting on cloud sync,
 * full repertoire parse, stats ledger, tree, Stockfish or Vosk.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import type { CloudAuth, CloudRemote, CloudUser } from '../../cloud/types.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { translate } from '../../i18n/messages.ts';
import {
  markOpeningsHubPhase,
  measureOpeningsHubPhases,
  resetOpeningsHubMarks,
} from '../openingsHubLoadTiming.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('openings hub immediate shell', () => {
  const index = read('app/openings/index.tsx');
  const hook = read('hooks/useRepertoireLibrary.ts');

  it('does not gate the mode cards on sessionReady / full repertoire ready', () => {
    assert.doesNotMatch(index, /!ready\s*\|\|\s*!access\.ready/);
    assert.doesNotMatch(index, /if\s*\(\s*!ready/);
    assert.match(index, /openings-hub-mode-list/);
    assert.match(index, /showModeCards/);
    assert.match(index, /openings-hub-soft-loading/);
  });

  it('requires local workspace access for management, including verified guests', () => {
    assert.match(index, /if \(!access\.canManage\) \{\s*return base\.filter/);
    assert.doesNotMatch(index, /access\.signedIn/);
    assert.doesNotMatch(index, /access\.signedIn\s*\|\|\s*!access\.ready/);
    // Soft loading must not replace the mode list.
    assert.match(index, /openings-hub-soft-loading[\s\S]*openings-hub-review/);
  });

  it('keeps empty state only after repertoire is ready and folders are empty', () => {
    assert.match(index, /ready && folders\.length === 0/);
    assert.match(index, /OpeningEmptyState/);
  });

  it('does not import stats dashboard, tree, engines or mastery stores on the hub', () => {
    assert.doesNotMatch(index, /from ['"]@\/lib\/openingStats/);
    assert.doesNotMatch(index, /from ['"]@\/lib\/openingStatsDashboard/);
    assert.doesNotMatch(index, /from ['"]@\/lib\/openingTree/);
    assert.doesNotMatch(index, /from ['"]@\/lib\/engines/);
    assert.doesNotMatch(index, /stockfish|vosk/i);
    assert.doesNotMatch(index, /openingMasteryStore|rebuildLedger/);
  });

  it('seeds the repertoire hook from the in-memory snapshot when warm', () => {
    assert.match(hook, /peekSnapshot|hasCachedSnapshot|seedFromCache/);
    assert.match(hook, /refreshing/);
  });

  it('exposes FR/EN soft-loading copy', () => {
    assert.match(translate('fr', 'openings.hubLibraryLoading'), /répertoire/i);
    assert.match(translate('en', 'openings.hubLibraryLoading'), /repertoire/i);
  });
});

describe('repertoire cache reuse and dedupe', () => {
  it('peekSnapshot / hasCachedSnapshot avoid a second storage load', async () => {
    const kv = new MemoryKeyValueStorage();
    let loads = 0;
    const base = new AsyncStorageRepertoireStorage(kv);
    const storage = {
      async load() {
        loads += 1;
        return base.load();
      },
      async save(snap: Parameters<AsyncStorageRepertoireStorage['save']>[0]) {
        return base.save(snap);
      },
      async clear() {
        return base.clear();
      },
    };
    const svc = new RepertoireService(storage);
    assert.equal(svc.hasCachedSnapshot(), false);
    assert.equal(svc.peekSnapshot(), null);

    const first = await svc.ensureLoaded();
    assert.equal(loads, 1);
    assert.equal(svc.hasCachedSnapshot(), true);
    assert.equal(svc.peekSnapshot(), first);

    const second = await svc.ensureLoaded();
    assert.equal(loads, 1);
    assert.equal(second, first);

    const [a, b] = await Promise.all([svc.ensureLoaded(), svc.ensureLoaded()]);
    assert.equal(loads, 1);
    assert.equal(a, b);

    svc.discardCachedSnapshot();
    assert.equal(svc.hasCachedSnapshot(), false);
    assert.equal(svc.peekSnapshot(), null);
    await svc.ensureLoaded();
    assert.equal(loads, 2);
  });

  it('clears peekSnapshot on discard so account switches cannot reuse the prior cache', async () => {
    const kv = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(kv);
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    const folder = await svc.createFolder('Account A', 'white');
    assert.ok(svc.peekSnapshot()?.folders.some((f) => f.id === folder.id));

    // Simulate park/showOwner / libraryRevision invalidation.
    svc.discardCachedSnapshot();
    assert.equal(svc.peekSnapshot(), null);
    assert.equal(svc.hasCachedSnapshot(), false);

    // Swap underlying workspace (empty account) then reload.
    for (const key of await kv.getAllKeys()) await kv.removeItem(key);
    const empty = await svc.ensureLoaded();
    assert.equal(empty.folders.some((f) => f.id === folder.id), false);
  });
});

describe('hydrate unblocks session before remote sync finishes', () => {
  it('sets sessionReady while a slow remote sync is still in flight', async () => {
    const storage = new MemoryKeyValueStorage();
    const user: CloudUser = { id: 'u-hub', email: 'hub@anychess.test' };
    const listGateControl: { release: (() => void) | null } = { release: null };
    const listGate = new Promise<void>((resolve) => {
      listGateControl.release = resolve;
    });

    const auth: CloudAuth = {
      configured: true,
      token: () => 'token-hub',
      async hydrate() {
        return user;
      },
      async getUser() {
        return user;
      },
      async signUp() {
        return { ok: false, error: 'unexpected' };
      },
      async signIn() {
        return { ok: true, user };
      },
      async signOut() {},
      async resendSignupConfirmation() {
        return { ok: true };
      },
      async recoverPassword() {
        return { ok: true };
      },
    };

    const remote: CloudRemote = {
      async listDocuments() {
        await listGate;
        return [];
      },
      async upsertDocument() {},
    };

    await storage.setItem(StorageKeys.repertoires.key, JSON.stringify({
      version: 2,
      folders: [{
        id: 'f1',
        name: 'London',
        side: 'white',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }],
      files: [],
    }));

    const engine = new CloudSyncEngine(storage, auth, remote);
    assert.equal(engine.getState().sessionReady, false);

    const hydratePromise = engine.hydrate();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(engine.getState().sessionReady, true, 'sessionReady before remote sync');
    assert.equal(engine.getState().user?.id, user.id);

    listGateControl.release?.();
    const state = await hydratePromise;
    assert.equal(state.sessionReady, true);
  });
});

describe('openings hub timing helpers', () => {
  it('records phase durations without throwing', () => {
    resetOpeningsHubMarks();
    markOpeningsHubPhase('shell');
    markOpeningsHubPhase('local_repertoire');
    markOpeningsHubPhase('session_ready');
    const measured = measureOpeningsHubPhases();
    assert.ok(typeof measured.shellMs === 'number');
    assert.ok(typeof measured.localRepertoireMs === 'number');
    assert.ok(typeof measured.sessionReadyMs === 'number');
  });
});
