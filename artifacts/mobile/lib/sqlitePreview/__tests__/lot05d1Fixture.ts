import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryReaderGame, updateReaderGameInLibrary } from '../../gameLibrary/saveReaderGameToLibrary.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import type { ReaderGame } from '../../gameReader/types.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace, openAccountSpace } from '../accountSpace.ts';
import { createDetachedGuestGameLibraryStoreForTests, type GuestLibraryStore } from '../guestLibraryStore.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { assertSyncFoundationScope } from '../sync/migrate.ts';
import { armLocalSyncFoundation, type SyncConflictVersion, type SyncOutboxRow } from '../sync/outbox.ts';
import type { SyncTransport } from '../sync/remote/contract.ts';
import { LibrarySyncClient } from '../sync/remote/libraryClient.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

export const USER_A = '01234567-89ab-4def-8123-456789abcdef';
export const USER_B = 'fedcba98-7654-4321-8fed-cba987654321';

export const RICH_PGN = `[Event "Tournoi de Lyon"]
[Site "Lyon FRA"]
[Date "2026.11.14"]
[Round "3"]
[White "Durand, Léa"]
[Black "Martin, Hugo"]
[Result "1-0"]
[WhiteElo "2140"]
[BlackElo "2085"]
[TimeControl "5400+30"]
[ECO "C65"]
[Opening "Ruy Lopez"]
[Variation "Berlin Defense"]
[Annotator "Club"]

{ Partie commentée } 1. e4 { [%clk 1:29:50] [%eval 0.25] Le centre } e5 $1 2. Nf3 Nc6 3. Bb5 Nf6
(3... a6 4. Ba4 Nf6 (4... d6 { Steinitz } 5. O-O (5. c3 Bd7)) 5. O-O Be7)
4. O-O Nxe4 5. d4 Nd6 6. Bxc6 dxc6 7. dxe5 Nf5 8. Qxd8+ Kxd8 { [%cal Ge1e8,Rd1d7] [%csl Yd5] Finale berlinoise } 1-0
`;

export const FEN_PGN = `[Event "Étude"]
[White "Blancs"]
[Black "Noirs"]
[Result "1/2-1/2"]
[SetUp "1"]
[FEN "8/5k2/8/8/8/8/4P3/4K3 w - - 0 40"]

40. Kd2 { Roi actif } Ke6 (40... Kf6 41. Kd3) 41. Kd3 1/2-1/2
`;

export const PLAIN_PGN = `[Event "Rapide"]
[White "A"]
[Black "B"]
[Result "*"]

1. d4 d5 2. c4 e6 *
`;

export class Device {
  db!: NodeOpeningsSqlDatabase;
  store!: GuestLibraryStore;
  client!: LibrarySyncClient;
  transport: SyncTransport;
  readonly path: string;
  readonly user: string;
  readonly owner: string;
  readonly space: string;

  constructor(path: string, user: string, space: string, transport: SyncTransport) {
    this.path = path;
    this.user = user;
    this.owner = ownerIdFromSupabaseUser(user);
    this.space = space;
    this.transport = transport;
  }

  private bind() {
    this.store = createDetachedGuestGameLibraryStoreForTests(this.db, this.owner, this.space);
    this.client = new LibrarySyncClient({ db: this.db, ownerId: this.owner, transport: this.transport });
  }

  async open(armed = true) {
    this.db = NodeOpeningsSqlDatabase.open(this.path);
    await createAccountSpace(this.db, this.owner, this.space);
    if (armed) await armLocalSyncFoundation(this.db);
    this.bind();
    await this.store.ensureUnfiledFolder();
    return this;
  }

  async restart() {
    await this.db.close();
    this.db = NodeOpeningsSqlDatabase.open(this.path);
    await openAccountSpace(this.db, this.owner);
    this.bind();
  }

  use(transport: SyncTransport) {
    this.transport = transport;
    this.bind();
  }

  sync(extra: Parameters<LibrarySyncClient['sync']>[0] = { initialPublication: 'grant' }) {
    return this.client.sync(extra);
  }

  async import(pgn: string, folderId?: string, fileName = 'partie.pgn') {
    const result = await this.store.importPgnText(pgn, fileName, { folderId: folderId ?? null });
    if (result.imported.length !== 1) throw new Error(`import failed: ${result.errors.join(', ')}`);
    return (await this.store.getGame(result.imported[0]!.id))!;
  }

  ops() {
    return this.db.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq');
  }

  async pending() {
    return (await this.ops()).filter((op) => op.status !== 'acked');
  }

  conflicts() {
    return this.db.getAll<SyncConflictVersion>('SELECT * FROM sync_conflicts ORDER BY entity_kind, entity_id, revision');
  }

  /** Business content as the application reads it, without local timestamps. */
  async content() {
    const snap = await this.store.getSnapshot();
    return {
      folders: snap.folders
        .filter((f) => f.systemKey !== 'unfiled')
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
      games: snap.games
        .map(({ updatedAt: _u, ...g }) => ({ ...g, moves: g.moves.map((m) => JSON.parse(JSON.stringify(m))) }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
    };
  }

  async entities() {
    const list = await this.client.adapter.list(this.db);
    return Object.fromEntries(list.map((e) => [`${e.entityKind}/${e.entityId}`, e.payload]).sort(([a], [b]) => (a! < b! ? -1 : 1)));
  }
}

export type World = { server: MemorySyncServer; dir: string; device: (user?: string, armed?: boolean) => Promise<Device> };

let backend: (() => Promise<MemorySyncServer>) | null = null;

/** Lets the local Supabase suite replay these scenarios against a real server. */
export function useWorldBackend(create: () => Promise<MemorySyncServer>) {
  backend = create;
}

export async function world(run: (w: World) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'lot05d1-'));
  const server = backend ? await backend() : new MemorySyncServer();
  const devices: Device[] = [];
  try {
    await run({
      server,
      dir,
      device: async (user = USER_A, armed = true) => {
        const n = devices.length;
        const d = await new Device(join(dir, `client-${n}.db`), user, `space-${n}`, server.transport(user)).open(armed);
        devices.push(d);
        return d;
      },
    });
    for (const d of devices) await assertSyncFoundationScope(d.db, d.owner);
  } finally {
    for (const d of devices) await d.db.close().catch(() => undefined);
    await removeSqlitePreviewTempRoot(dir);
  }
}

export async function replaceLine(d: Device, id: string, pgn: string) {
  const current = libraryReaderGame((await d.store.getGame(id))!);
  const parsed = parseReaderPgn(pgn, { id });
  assert.ok(parsed.ok);
  const next: ReaderGame = { ...parsed.game, headers: current.headers, result: current.result, libraryStamp: current.libraryStamp, libraryBase: current.libraryBase };
  await updateReaderGameInLibrary({ gameId: id, game: next, store: d.store });
}
