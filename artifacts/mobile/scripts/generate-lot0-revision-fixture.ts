/**
 * Build a persistent rehearsal fixture with the code of the checked-out revision.
 *
 * Run from artifacts/mobile of vc10 or vc11:
 *   node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *     /path/to/generate-lot0-revision-fixture.ts <vc10|vc10-sealed|vc11> <outDir>
 *
 * The recovery, backup and mutation code executed here is the old revision.
 * This script only sequences that code and writes the durable files.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const revision = process.argv[2];
const outDir = process.argv[3];
if ((revision !== 'vc10' && revision !== 'vc10-sealed' && revision !== 'vc11') || !outDir) {
  throw new Error('usage: generate-lot0-revision-fixture.ts <vc10|vc10-sealed|vc11> <outDir>');
}

const mobile = process.cwd();
const expectedHead =
  revision === 'vc11'
    ? 'c954aa3a604db928238ed7bb62fb4c6f061c5115'
    : '6e587308e503809bc928bcff43bd73cf51256fbf';
const gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: mobile, encoding: 'utf8' }).trim();
if (gitHead !== expectedHead) {
  throw new Error(`unexpected_revision head=${gitHead} expected=${expectedHead}`);
}
const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: mobile, encoding: 'utf8' });
if (gitStatus.trim()) {
  throw new Error(`dirty_source\n${gitStatus}`);
}
const generatorPath = fileURLToPath(import.meta.url);
const generatorSha256 = createHash('sha256').update(readFileSync(generatorPath)).digest('hex');
const command = [
  'node',
  '--experimental-strip-types',
  '--import',
  './scripts/register-tsx-loader.mjs',
  generatorPath,
  revision,
  outDir,
].join(' ');
const load = (rel: string) => import(pathToFileURL(join(mobile, rel)).href);

mkdirSync(outDir, { recursive: true });
const dbPath = join(outDir, 'corpus.db');
const scoreDir = join(outDir, 'score');
mkdirSync(scoreDir, { recursive: true });

const { lab } = await load('lib/gameLibrary/sqlite/__tests__/lab02c.ts');
const { __setProductRehearsalRuntimeForTests } = await load('lib/gameLibrary/sqlite/isolatedRuntime.ts');
const { createPublishedStorageBundle } = await load('lib/storage/productStorageServices.ts');
const { getActiveGameLibraryStore, setActiveGameLibraryStore } = await load(
  'lib/gameLibrary/activeLibraryStore.ts',
);
const { MemoryKeyValueStorage } = await load('lib/storage/KeyValueStorage.ts');
const { pixelVc2PreferenceFixtures } = await load('lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts');
const {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} = await load('lib/gameLibrary/sqlite/workspaceRecovery.ts');
const { restorePersonalBackup } = await load('lib/personalBackup/restoreBackup.ts');
const { OpeningsCorpusKeyValueStorage } = await load(
  'lib/openingsSqlite/OpeningsCorpusKeyValueStorage.ts',
);
const { __setProductRehearsalPortForTests, clearProductRehearsalSession } = await load(
  'lib/gameLibrary/sqlite/productRehearsalSession.ts',
);
const { ExpoOpeningsSqlDatabase } = await load('lib/openingsSqlite/ExpoOpeningsSqlDatabase.ts');
const { NodeOpeningsSqlDatabase } = await load('lib/openingsSqlite/NodeOpeningsSqlDatabase.ts');
const { control } = await load('lib/gameLibrary/sqlite/recoveryBlobs.ts');
const score = await load('lib/openingScore/store.ts');
const { buildOpeningLineIdentity } = await load('lib/openingStats/identity.ts');
const { rawAsyncKeyValueStorage } = await load('lib/storage/AsyncKeyValueStorage.ts');

class AsyncLikeKeyValueStorage {
  private readonly inner: InstanceType<typeof MemoryKeyValueStorage>;
  constructor() {
    this.inner = new MemoryKeyValueStorage();
  }
  getItem(key: string) {
    return this.inner.getItem(key);
  }
  setItem(key: string, value: string) {
    return this.inner.setItem(key, value);
  }
  removeItem(key: string) {
    return this.inner.removeItem(key);
  }
  updateItem(key: string, update: (current: string | null) => string | null) {
    return this.inner.updateItem(key, update);
  }
  multiRemove(keys: string[]) {
    return this.inner.multiRemove(keys);
  }
  getAllKeys() {
    return this.inner.getAllKeys();
  }
  static async from(seed: {
    getAllKeys?: () => Promise<readonly string[]>;
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
  }) {
    const wrap = new AsyncLikeKeyValueStorage();
    const keys = seed.getAllKeys ? await seed.getAllKeys() : [];
    for (const key of keys) {
      const value = await seed.getItem(key);
      if (value != null) await wrap.setItem(key, value);
    }
    return wrap;
  }
}

const openedScore = new Map<string, { usable?: boolean; close: () => Promise<void> }>();
const originalOpen = ExpoOpeningsSqlDatabase.open;
function installScoreOpen() {
  ExpoOpeningsSqlDatabase.open = async (filename?: string) => {
    const key = String(filename ?? 'score');
    const live = openedScore.get(key);
    if (live?.usable) return live;
    const path = join(scoreDir, key.replace(/[^\w.-]+/g, '_'));
    const db = NodeOpeningsSqlDatabase.open(path);
    openedScore.set(key, db);
    return db;
  };
}

function sha256File(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

__setProductRehearsalRuntimeForTests(true);
const d = await lab(1001);
await d.run();
installScoreOpen();
d.kv.locked = false;
for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
  await d.kv.inject(key, value);
}
const kv = await AsyncLikeKeyValueStorage.from(d.kv);
const port = Object.assign(d, {
  owner: 'guest' as const,
  kv,
  score: {
    snapshot: score.snapshotScoreForBackup,
    stage: score.stageScoreRestore,
    commit: score.commitScoreRestore,
  },
});

await score.appendScoreEvent(
  {
    episodeId: 'lot0-ep',
    attemptId: 'lot0-a',
    sequence: 0,
    rulesVersion: 1,
    at: 1,
    mode: 'play',
    kind: 'wrong',
    line: buildOpeningLineIdentity({ fileId: 'p', pathId: 'path' }),
  },
  'guest',
);

__setProductRehearsalPortForTests(port);
let bundle = await createPublishedStorageBundle(port, 'rehearsal');
let library = getActiveGameLibraryStore();

async function rebind() {
  bundle.invalidate();
  setActiveGameLibraryStore(null);
  bundle = await createPublishedStorageBundle(port, 'rehearsal');
  library = getActiveGameLibraryStore();
}

async function rename(id: string, name: string) {
  const renamed = await library.renameGame(id, name);
  if (renamed?.displayName !== name) {
    throw new Error(`rename_not_applied:${id}`);
  }
}

// Six completed restores leave generation 7, matching the Pixel sample's source generation.
for (let i = 0; i < 6; i++) {
  await rename('g0', `Gen-${i}-target`);
  const target = await workspaceBackup(port);
  await rename('g0', `Gen-${i}-drift`);
  const safety = await workspaceBackup(port);
  await prepareWorkspaceRestore(port, target.fileText, safety);
  await resumeWorkspaceRestore(port);
  await rebind();
}
const generationBefore = await control(d.db, 'guest', 'active_generation');
if (generationBefore !== '7') throw new Error(`expected_generation_7_got_${generationBefore}`);

await rename('g0', 'Lot0-Target-Title');
const target = await workspaceBackup(port);
const targetTitle = 'Lot0-Target-Title';
await rename('g0', 'Lot0-Drift-Title');
const safety = await workspaceBackup(port);
const driftDigest = createHash('sha256').update(safety.fileText).digest('hex');
const targetDigest = createHash('sha256').update(target.fileText).digest('hex');
if (driftDigest === targetDigest) throw new Error('rename_digest_unchanged');

clearProductRehearsalSession();
bundle.invalidate();
setActiveGameLibraryStore(null);
__setProductRehearsalPortForTests(port);

let restoreError: string | null = null;
if (revision === 'vc10') {
  const corpus = new OpeningsCorpusKeyValueStorage(kv, async () => d.db);
  try {
    await restorePersonalBackup({
      storage: corpus,
      raw: target.fileText,
      expectedOwnerId: 'guest',
    });
  } catch (error) {
    restoreError = error instanceof Error ? error.message : String(error);
  }
} else if (revision === 'vc10-sealed') {
  try {
    await prepareWorkspaceRestore(
      {
        ...port,
        point: async (stage: string) => {
          if (stage === 'sealed') throw new Error('sealed_cut');
        },
      },
      target.fileText,
      safety,
    );
  } catch (error) {
    restoreError = error instanceof Error ? error.message : String(error);
  }
} else {
  await prepareWorkspaceRestore(port, target.fileText, safety);
  try {
    await resumeWorkspaceRestore({
      ...port,
      point: async (stage: string, cursor: number) => {
        if (stage === 'after_commit' && cursor >= 500) throw new Error('interrupted');
      },
    });
  } catch (error) {
    restoreError = error instanceof Error ? error.message : String(error);
  }
}

const status = await workspaceRestoreStatus(port);
const intent = await control(d.db, 'guest', 'restore_intent');
const generation = await control(d.db, 'guest', 'active_generation');
const gamesG7 = await d.db.getFirst(
  "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=7",
);
const gamesG8 = await d.db.getFirst(
  "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=8",
);
const title = await d.db.getFirst(
  "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
);
const journal = await d.db.getFirst(
  "SELECT state, progress_cursor AS cursor FROM migration_operations WHERE owner_id='guest' AND target_generation=8",
);
const scoreEvents = (await score.snapshotScoreForBackup('guest')).length;

const kvDump: Record<string, string> = {};
for (const key of await kv.getAllKeys()) {
  const value = await kv.getItem(key);
  if (value != null) kvDump[key] = value;
}
writeFileSync(join(outDir, 'kv.json'), JSON.stringify(kvDump));

const shimDump: Record<string, string> = {};
for (const key of await rawAsyncKeyValueStorage.getAllKeys()) {
  const value = await rawAsyncKeyValueStorage.getItem(key);
  if (value != null) shimDump[key] = value;
}
writeFileSync(join(outDir, 'async-storage.json'), JSON.stringify(shimDump));

await d.db.close();
copyFileSync(d.path, dbPath);
for (const extra of ['-wal', '-shm', '-journal']) {
  if (existsSync(d.path + extra)) copyFileSync(d.path + extra, dbPath + extra);
}
for (const db of openedScore.values()) {
  try {
    await db.close();
  } catch {
    /* already closed */
  }
}
ExpoOpeningsSqlDatabase.open = originalOpen;

const files = ['corpus.db', 'kv.json', 'async-storage.json'];
for (const extra of ['corpus.db-wal', 'corpus.db-shm', 'corpus.db-journal']) {
  if (existsSync(join(outDir, extra))) files.push(extra);
}
const scoreFiles: string[] = [];
const scoreName = 'anychess-opening-score-67-75-65-73-74.db';
const scorePath = join(scoreDir, scoreName);
if (existsSync(scorePath)) {
  copyFileSync(scorePath, join(outDir, 'score.db'));
  scoreFiles.push('score.db');
  for (const extra of ['-wal', '-shm', '-journal']) {
    if (existsSync(scorePath + extra)) {
      copyFileSync(scorePath + extra, join(outDir, 'score.db' + extra));
      scoreFiles.push('score.db' + extra);
    }
  }
}

const state = {
  revision,
  generatorCwd: mobile,
  restoreError,
  intentPresent: Boolean(intent),
  status,
  generation,
  gamesG7: gamesG7?.n ?? null,
  gamesG8: gamesG8?.n ?? null,
  sourceTitle: title?.name ?? null,
  targetTitle,
  targetDigest,
  driftDigest,
  journalState: journal?.state ?? null,
  journalCursor: journal?.cursor ?? null,
  scoreEvents,
};
writeFileSync(join(outDir, 'state.json'), JSON.stringify(state, null, 2));

const manifest = {
  revision,
  sourceRevision: expectedHead,
  gitHead,
  gitStatus: gitStatus.trim(),
  generator: 'artifacts/mobile/scripts/generate-lot0-revision-fixture.ts',
  generatorPath,
  generatorSha256,
  command,
  cwd: mobile,
  files: Object.fromEntries(
    [...files, ...scoreFiles, 'state.json'].map((name) => [name, sha256File(join(outDir, name))]),
  ),
  state,
};
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
