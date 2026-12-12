import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { DatabaseSync } from 'node:sqlite';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { ensureOpeningsSchema } from '../../openingsSqlite/openingsCorpus.ts';
import { OpeningsCorpusKeyValueStorage } from '../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { runStorageMigrations } from '../runStorageMigrations.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import { SqliteRepertoireStorage } from '../../repertoire/storage/SqliteRepertoireStorage.ts';
import { OpeningMasteryStore } from '../../repertoire/OpeningMasteryStore.ts';
import { OpeningStatsStore } from '../../openingStats/OpeningStatsStore.ts';
import { GameLibraryStore } from '../../gameLibrary/GameLibraryStore.ts';
import { persistPgnImportVerified } from '../../gameLibrary/importPipeline.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';

export class FixtureKV extends MemoryKeyValueStorage {
  reads = 0;
  compressed = 0;
  saturated = false;
  async getItem(key: string) {
    this.reads++;
    const value = await super.getItem(key);
    if (value?.startsWith('@deflate/1:')) this.compressed++;
    return value;
  }
  async getAllKeys() {
    this.reads++;
    return super.getAllKeys();
  }
  async updateItem(key: string, fn: (raw: string | null) => string | null) {
    if (this.saturated) throw Error('quota');
    return super.updateItem(key, fn);
  }
}

export async function device(path = ':memory:', raw = new FixtureKV()) {
  const sqlite = new DatabaseSync(path);
  const metrics = { queries: 0, failRollback: false };
  const db = await ExpoOpeningsSqlDatabase.connect({
    async execAsync(q) {
      metrics.queries++;
      if (metrics.failRollback && q === 'ROLLBACK') throw Error('rollback failed');
      sqlite.exec(q);
    },
    async runAsync(q, p = []) {
      metrics.queries++;
      return sqlite.prepare(q).run(...(p as []));
    },
    async getFirstAsync<T>(q: string, p = []) {
      metrics.queries++;
      return (sqlite.prepare(q).get(...p) ?? null) as T;
    },
    async getAllAsync<T>(q: string, p = []) {
      metrics.queries++;
      return sqlite.prepare(q).all(...p) as T[];
    },
    async closeAsync() {
      sqlite.close();
    },
  });
  await ensureOpeningsSchema(db);
  const provider = async () => db;
  const store = new OpeningsCorpusKeyValueStorage(new AsyncKeyValueStorage(raw), provider);
  return {
    db,
    provider,
    raw,
    metrics,
    store,
    ...freshStores({ provider, store }),
    inspect: () => runStorageMigrations(raw, provider),
  };
}

export function freshStores({
  provider,
  store,
}: {
  provider: () => Promise<ExpoOpeningsSqlDatabase>;
  store: OpeningsCorpusKeyValueStorage;
}) {
  const repertoire = new RepertoireService(new SqliteRepertoireStorage(provider, store));
  const games = new GameLibraryStore(store);
  const stats = new OpeningStatsStore(store);
  const mastery = new OpeningMasteryStore(store);
  return { repertoire, games, stats, mastery };
}

export type Device = Awaited<ReturnType<typeof device>>;

export function pgn(label: string) {
  return (
    '[Event "' +
    label +
    '"]\n[White "Local"]\n[Black "Synthetic"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *'
  );
}
function makeEvent(
  i: number,
  monthDay = '2024-06-01',
  extra?: Partial<OpeningMoveAttemptEvent>,
): OpeningMoveAttemptEvent {
  const iso = `${monthDay}T10:00:00.000Z`;
  return {
    id: `e${i}`,
    sessionId: `s${Math.floor(i / 10)}`,
    line: {
      fileId: 'f',
      pathId: `p${i % 50}`,
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    plyIndex: i % 20,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: 'e4',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: 300,
    outcome: 'correct-first-try',
    atMs: Date.parse(iso) + i,
    atIso: new Date(Date.parse(iso) + i).toISOString(),
    ...extra,
  };
}

function makeSession(id: string, eventIds: string[], day = '2024-06-01'): OpeningTrainingSession {
  return {
    id,
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: `${day}T10:00:00.000Z`,
    endedAtIso: `${day}T10:05:00.000Z`,
    activeDurationMs: 60_000,
    expectedUserMoves: eventIds.length,
    presentedUserMoves: eventIds.length,
    resolvedUserMoves: eventIds.length,
    firstTryCorrect: eventIds.length,
    autonomousCorrect: eventIds.length,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds,
    lineIds: ['p0'],
    fileIds: ['f'],
  };
}

export async function revise(d: Device, id: string, i: number) {
  const sessionId = 's-' + id + '-' + i;
  const event = makeEvent(i, '2024-06-01', { id: 'e-' + id + '-' + i, sessionId });
  event.line.fileId = id;
  const session = makeSession(sessionId, [event.id]);
  session.fileIds = [id];
  session.lineIds = [event.line.pathId];
  await d.stats.appendSession(session, [event]);
  await d.mastery.recordResult(id, event.line.pathId, 'success', event.atIso, event.id);
  return { event, session };
}

export async function populate(d: Device, label: string) {
  const folder = await d.repertoire.createFolder(label, 'white');
  const file = await d.repertoire.importPgn(folder.id, label + '.pgn', pgn(label));
  const game = await persistPgnImportVerified({
    store: d.games,
    pgnText: pgn(label),
    fileName: label + '.pgn',
  });
  if (game.verifiedIds.length !== 1) throw Error('fixture game not saved');
  const revision = await revise(d, file.id, 0);
  return { folder, file, game, revision };
}

import { StorageKeys } from '../StorageKeys.ts';
import {
  loadRepertoireSnapshot,
  replaceRepertoireSnapshot,
} from '../../openingsSqlite/openingsCorpus.ts';
export async function large(d: Device, count: number) {
  const snap = await loadRepertoireSnapshot(d.db);
  const first = snap.files[0];
  snap.files = Array.from({ length: count }, (_, i) =>
    i ? { ...first, id: 'file-' + i, filename: i + '.pgn', pgnText: pgn(String(i)) } : first,
  );
  await replaceRepertoireSnapshot(d.db, snap);
  const key = StorageKeys.gameLibrary.key;
  const library = JSON.parse((await d.store.getItem(key))!);
  const game = library.games[0];
  library.games = Array.from({ length: 2000 }, (_, i) => ({
    ...game,
    id: 'game-' + i,
    fingerprint: game.fingerprint + '-' + i,
    displayName: 'game ' + i,
  }));
  const text = JSON.stringify(library);
  await d.store.setItem(key, text);
  return text;
}
