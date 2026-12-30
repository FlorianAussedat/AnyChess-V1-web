/** Independent SQLite installations talking to the staging project over HTTP. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializeReaderGamePgn } from '../../../analysis/exportEnrichedPgn.ts';
import { libraryReaderGame } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { readerTreeSignature } from '../../../gameReader/readerEdits.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SupabaseCloudAuth } from '../../../cloud/SupabaseCloud.ts';
import type { CloudSession } from '../../../cloud/types.ts';
import { openAccountSpace } from '../../accountSpace.ts';
import { armLocalSyncFoundation, readSyncAppId, readSyncInstallId } from '../../sync/outbox.ts';
import type { RemoteAppId, SyncTransport } from '../../sync/remote/contract.ts';
import { createSupabaseSyncTransport } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { bindStagingPublicEnv, stagingAccount, stagingConfig, type StagingAccount } from './env.ts';
import { StagingFaultProxy } from './proxy.ts';
import { blockedQuota, rememberInstallId, reserveSlot, slotMode } from './registry.ts';

let currentApp: RemoteAppId | null = null;
let active = 0;
let gate: Promise<void> = Promise.resolve();
let idleWaiters: Array<() => void> = [];

function applyApp(app: RemoteAppId) {
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = app;
  process.env.EXPO_PUBLIC_APP_CLIENT = app;
  process.env.ANYCHESS_VARIANT = app;
  currentApp = app;
}

function notifyIdle() {
  if (active !== 0) return;
  const waiters = idleWaiters;
  idleWaiters = [];
  for (const waiter of waiters) waiter();
}

/** Same variant may overlap. A different variant waits until the current one is idle. */
export async function withApp<T>(app: RemoteAppId, run: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = gate;
  gate = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  while (currentApp !== null && currentApp !== app && active > 0) {
    release();
    await new Promise<void>((resolve) => idleWaiters.push(resolve));
    const again = gate;
    gate = new Promise<void>((resolve) => { release = resolve; });
    await again;
  }
  if (currentApp !== app) applyApp(app);
  active += 1;
  release();
  try {
    return await run();
  } finally {
    active -= 1;
    notifyIdle();
  }
}

export class StagingSession {
  auth: SupabaseCloudAuth;
  saved: CloudSession | null = null;
  userId = '';
  readonly account: StagingAccount;

  constructor(account: StagingAccount) {
    this.account = account;
    this.auth = this.client();
  }

  client() {
    return new SupabaseCloudAuth({ load: async () => this.saved, save: async (s) => void (this.saved = s) });
  }

  async signIn() {
    const result = await this.auth.signIn(this.account.email, this.account.password);
    if (!result.ok) throw new Error(`staging sign-in failed: ${result.error}`);
    this.userId = result.user.id;
    return this;
  }

  async signOut() {
    await this.auth.signOut();
    this.saved = null;
  }

  transport(appId: RemoteAppId = 'preview', url = stagingConfig().url): SyncTransport {
    const { key } = stagingConfig();
    return createSupabaseSyncTransport({
      url, apiKey: key, auth: this.auth, userId: this.userId, appId, harness: true,
      staging: url.startsWith('https://') ? { kind: 'staging-qualification', projectRef: 'ovpjzkkqoecqrrvxpygf' } : undefined,
    });
  }
}

export class StagingInstall extends Device {
  session!: StagingSession;
  proxy!: StagingFaultProxy;
  app: RemoteAppId = 'preview';
  slot = '';
  reused = false;
  mode: 'virgin-local' | 'resume' = 'virgin-local';

  connect(extraUrl?: string) {
    this.use(this.session.transport(this.app, extraUrl ?? this.proxy.url));
  }

  private async verifyIdentity() {
    const id = await readSyncInstallId(this.db);
    assert.equal(await readSyncAppId(this.db), this.app);
    if (!id) throw new Error('missing SQLite installation identity');
    rememberInstallId(this.slot, id);
  }

  async open(armed = true) {
    return withApp(this.app, async () => {
      if (this.reused) {
        if (this.db) await this.db.close().catch(() => undefined);
        this.db = NodeOpeningsSqlDatabase.open(this.path);
        const identity = await openAccountSpace(this.db, this.owner);
        assert.equal(identity.spaceId, this.space);
        await this.verifyIdentity();
        if (armed) await armLocalSyncFoundation(this.db);
        this.use(this.transport);
        await this.store.ensureUnfiledFolder();
        return this;
      }
      await super.open(armed);
      await this.verifyIdentity();
      this.reused = true;
      return this;
    });
  }

  async restart() {
    return withApp(this.app, () => super.restart());
  }

  async sync(extra: Parameters<Device['sync']>[0] = { initialPublication: 'grant' }) {
    try {
      await this.verifyIdentity();
      const report = await withApp(this.app, () => super.sync(extra));
      return report;
    } catch (error) {
      if (blockedQuota(error)) {
        throw Object.assign(
          new Error(`blocked: quota_exceeded for ${this.session.account.label} ${this.app}; reuse the SQLite file of slot ${this.slot} or obtain a separate decision on synthetic installs`),
          { blocked: true },
        );
      }
      throw error;
    }
  }
}

export type StagingWorld = {
  dir: string;
  session: (label: 'A' | 'B') => Promise<StagingSession>;
  install: (session: StagingSession, options: { slot: number; app?: RemoteAppId; armed?: boolean }) => Promise<StagingInstall>;
};

export async function stagingWorld(run: (w: StagingWorld) => Promise<void>) {
  bindStagingPublicEnv();
  const { url } = stagingConfig();
  const dir = await mkdtemp(join(tmpdir(), 'lot05d2b-'));
  const sessions = new Map<string, StagingSession>();
  const installs: StagingInstall[] = [];
  try {
    await run({
      dir,
      session: async (label) => {
        const existing = sessions.get(label);
        if (existing) return existing;
        const session = await new StagingSession(stagingAccount(label)).signIn();
        sessions.set(label, session);
        return session;
      },
      install: async (session, options) => {
        const app = options.app ?? 'preview';
        const reserved = reserveSlot(session.account.label, app, options.slot);
        const already = installs.find((d) => d.slot === reserved.key);
        if (already) return already;
        if (existsSync(reserved.path) && !reserved.installId) throw new Error('database lacks registry identity');
        const proxy = await new StagingFaultProxy(url).start();
        const device = new StagingInstall(reserved.path, session.userId, `space-${reserved.key}`, session.transport(app, proxy.url));
        device.session = session;
        device.proxy = proxy;
        device.app = app;
        device.slot = reserved.key;
        device.mode = slotMode(reserved.path);
        device.reused = existsSync(reserved.path);
        installs.push(device);
        await device.open(options.armed ?? true);
        device.connect();
        return device;
      },
    });
  } finally {
    for (const d of installs) {
      await d.db?.close().catch(() => undefined);
      await d.proxy.close().catch(() => undefined);
    }
  }
}

export async function settle(devices: Device[], extra: Parameters<Device['sync']>[0] = {}, rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devices) await d.sync(extra);
}

export async function converged(devices: Device[]) {
  const [first] = devices;
  const expected = await first!.entities();
  const content = await first!.content();
  for (const d of devices) {
    assert.deepEqual(await d.entities(), expected);
    const other = await d.content();
    assert.deepEqual(other.folders, content.folders);
    assert.deepEqual(other.games.map((g) => g.moves), content.games.map((g) => g.moves));
    for (const g of other.games) {
      const tree = libraryReaderGame((await d.store.getGame(g.id))!);
      const ref = libraryReaderGame((await first!.store.getGame(g.id))!);
      assert.equal(readerTreeSignature(tree, { mainComments: true }), readerTreeSignature(ref, { mainComments: true }));
      assert.equal(serializeReaderGamePgn(tree), serializeReaderGamePgn(ref));
    }
    assert.deepEqual(await d.pending(), []);
  }
}

export async function remoteRpc(path: string, init: { key: string; token?: string; body?: unknown }) {
  const { url } = stagingConfig();
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      apikey: init.key,
      Authorization: `Bearer ${init.token ?? init.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(init.body ?? {}),
  });
  return { status: response.status, text: await response.text() };
}
