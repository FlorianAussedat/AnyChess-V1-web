/** Independent SQLite installations talking to the staging project over HTTP. */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializeReaderGamePgn } from '../../../analysis/exportEnrichedPgn.ts';
import { libraryReaderGame } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { readerTreeSignature } from '../../../gameReader/readerEdits.ts';
import { SupabaseCloudAuth } from '../../../cloud/SupabaseCloud.ts';
import type { CloudSession } from '../../../cloud/types.ts';
import type { RemoteAppId, SyncTransport } from '../../sync/remote/contract.ts';
import { createSupabaseSyncTransport } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';
import { bindStagingPublicEnv, stagingAccount, stagingConfig, type StagingAccount } from './env.ts';
import { StagingFaultProxy } from './proxy.ts';

export class StagingSession {
  auth: SupabaseCloudAuth;
  saved: CloudSession | null = null;
  userId = '';
  readonly account: StagingAccount;

  constructor(account: StagingAccount) {
    this.account = account;
    this.auth = this.client();
  }

  private client() {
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

  connect(extraUrl?: string) {
    this.use(this.session.transport(this.app, extraUrl ?? this.proxy.url));
  }
}

export type StagingWorld = {
  dir: string;
  session: (label: 'A' | 'B') => Promise<StagingSession>;
  install: (session: StagingSession, options?: { app?: RemoteAppId; armed?: boolean }) => Promise<StagingInstall>;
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
      install: async (session, options = {}) => {
        const n = installs.length;
        const proxy = await new StagingFaultProxy(url).start();
        const app = options.app ?? 'preview';
        const device = new StagingInstall(join(dir, `install-${n}.db`), session.userId, `space-${n}`, session.transport(app, proxy.url));
        device.session = session;
        device.proxy = proxy;
        device.app = app;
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
    await removeSqlitePreviewTempRoot(dir);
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
