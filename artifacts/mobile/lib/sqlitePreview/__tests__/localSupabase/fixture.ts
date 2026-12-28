import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializeReaderGamePgn } from '../../../analysis/exportEnrichedPgn.ts';
import { readMainLineComments } from '../../../gameLibrary/mainLineComments.ts';
import { libraryReaderGame } from '../../../gameLibrary/saveReaderGameToLibrary.ts';
import { readerTreeSignature } from '../../../gameReader/readerEdits.ts';
import { validateGuestSnapshot } from '../../guestSnapshotValidate.ts';
import { assertSyncFoundationScope } from '../../sync/migrate.ts';
import { SyncTransportError, type RemoteAppId, type SyncRequestScope, type SyncTransport } from '../../sync/remote/contract.ts';
import type { SyncCycleReport } from '../../sync/remote/session.ts';
import type { SupabaseSyncTransportOptions } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';
import { createAccount, deleteAccount, entities, FaultProxy, meter, signIn, space, type Account, type Session } from './stack.ts';

export class Installation extends Device {
  session!: Session;
  proxy!: FaultProxy;
  meter = meter();
  app: RemoteAppId = 'preview';

  connect(extra: Partial<SupabaseSyncTransportOptions> = {}) {
    this.use(this.session.transport({ url: this.proxy.url, appId: this.app, observe: this.meter.observe, ...extra }));
  }
}

export type LocalWorld = {
  dir: string;
  account: () => Promise<Account>;
  install: (account: Account, options?: { armed?: boolean; app?: RemoteAppId; session?: Session }) => Promise<Installation>;
};

export async function localWorld(run: (w: LocalWorld) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'lot05d2a-'));
  const accounts: Account[] = [];
  const installs: Installation[] = [];
  try {
    await run({
      dir,
      account: async () => {
        const a = await createAccount();
        accounts.push(a);
        return a;
      },
      install: async (account, options = {}) => {
        const n = installs.length;
        const session = options.session ?? (await signIn(account));
        const proxy = await FaultProxy.start();
        const app = options.app ?? 'preview';
        const d = new Installation(join(dir, `install-${n}.db`), account.id, `space-${n}`, session.transport({ url: proxy.url, appId: app }));
        d.session = session;
        d.proxy = proxy;
        d.app = app;
        installs.push(d);
        await d.open(options.armed ?? true);
        d.connect();
        return d;
      },
    });
    for (const d of installs) if (d.app === 'preview') await assertSyncFoundationScope(d.db, d.owner);
  } finally {
    for (const d of installs) {
      await d.db?.close().catch(() => undefined);
      await d.proxy.close();
    }
    for (const a of accounts) deleteAccount(a);
    await removeSqlitePreviewTempRoot(dir);
  }
}

export async function trio(w: LocalWorld) {
  const account = await w.account();
  const a = await w.install(account);
  const b = await w.install(account);
  const c = await w.install(account);
  for (const d of [a, b, c]) await d.sync();
  return { account, a, b, c, all: [a, b, c] };
}

export async function settle(devices: Device[], extra: Parameters<Device['sync']>[0] = {}, rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devices) await d.sync(extra);
}

/** Full business convergence, checked against the server and against an idle cycle. */
export async function converged(devices: Device[]) {
  const [first] = devices;
  const expected = await first!.entities();
  const remote = Object.fromEntries(
    entities(first!.user).filter((e) => !e.deleted).map((e) => [`${e.entityKind}/${e.entityId}`, e.payload]),
  );
  assert.deepEqual({ ...expected }, remote);
  const content = await first!.content();
  for (const d of devices) {
    assert.deepEqual(await d.entities(), expected);
    const other = await d.content();
    assert.deepEqual(other.folders, content.folders);
    assert.deepEqual(other.games.map((g) => g.moves), content.games.map((g) => g.moves));
    for (const g of other.games) {
      const game = (await d.store.getGame(g.id))!;
      const ref = libraryReaderGame((await first!.store.getGame(g.id))!);
      const tree = libraryReaderGame(game);
      assert.equal(readerTreeSignature(tree, { mainComments: true }), readerTreeSignature(ref, { mainComments: true }));
      assert.equal(serializeReaderGamePgn(tree), serializeReaderGamePgn(ref));
      if (game.source.rawPgn) assert.deepEqual(readMainLineComments(game.source.rawPgn), game.moves.map((m) => (m.comment ?? '').trim()));
    }
    await validateGuestSnapshot(d.db, d.space, '1', d.owner);
    assert.deepEqual(await d.pending(), []);
    assert.deepEqual(await d.conflicts(), []);
  }
  const head = space(first!.user)!.head;
  for (const d of devices) assertIdle(await d.sync({}));
  assert.equal(space(first!.user)!.head, head);
}

export function assertIdle(r: SyncCycleReport) {
  assert.deepEqual([r.pushed, r.pulled, r.conflicts, r.rejected, r.dependencies, r.waiting, r.deferred, r.awaitingConfirmation], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(r.verification, 'complete');
}

export const code = (expected: string) => (error: unknown) => {
  assert.ok(error instanceof SyncTransportError, String(error));
  assert.equal(error.code, expected);
  return true;
};

/** A protocol-level installation driven directly through the transport. */
export async function rawInstall(t: SyncTransport, user: string, appId: RemoteAppId = 'preview', installId = 'raw') {
  const scope: SyncRequestScope = { protocol: 2, expectedUserId: user, appId, installId };
  const opened = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const generation = opened.generation;
  let page: string | null = null;
  let cursor = '';
  do {
    const snap = await t.snapshot({ ...scope, generation, page, limit: 200 });
    cursor = snap.resumeCursor;
    page = snap.nextPage;
  } while (page);
  await t.completeReconcile({ ...scope, generation, cursor, settledSeq: 0 });
  return { t, scope, generation, cursor, at: { ...scope, generation } };
}

export const pgn = (i: number, comment = '') =>
  `[Event "Partie ${i}"]\n[White "W${i}"]\n[Black "B${i}"]\n[Result "*"]\n\n1. e4${comment ? ` {${comment}}` : ''} e5 2. Nf3 Nc6 *\n`;
