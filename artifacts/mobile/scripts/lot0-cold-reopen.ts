/**
 * Second-process reopen of a restored corpus. This process does not receive
 * the parent memoryOverride, the parent session, or a rebuilt bundle.
 *
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
 *   scripts/lot0-cold-reopen.ts <spec.json>
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { canonicalBusinessDigest } from '../lib/gameLibrary/sqlite/__tests__/lot0Assertions.ts';

const specPath = process.argv[2];
if (!specPath) throw new Error('usage: lot0-cold-reopen.ts <spec.json>');
const spec = JSON.parse(readFileSync(specPath, 'utf8')) as {
  corpus: string;
  generation: string;
  title: string;
  gameCount: number;
  businessDigest: string;
  score?: string;
  scoreDigest?: string;
  scoreCount?: number;
};

const db = new DatabaseSync(spec.corpus);
const generation = db
  .prepare(
    "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='active_generation'",
  )
  .get() as { value?: string } | undefined;
const intent = db
  .prepare(
    "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='restore_intent'",
  )
  .get() as { value?: string } | undefined;
const title = db
  .prepare(
    'SELECT display_name AS name FROM games WHERE workspace_id=? AND generation=? AND id=?',
  )
  .get('guest', Number(spec.generation), 'g0') as { name?: string } | undefined;
const games = db
  .prepare('SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?')
  .get('guest', Number(spec.generation)) as { n?: number } | undefined;
const gameRows = db
  .prepare(
    `SELECT id, folder_id, display_name, moves_json
     FROM games WHERE workspace_id='guest' AND generation=? ORDER BY id`,
  )
  .all(Number(spec.generation)) as Array<{
  id: string;
  folder_id: string | null;
  display_name: string | null;
  moves_json: string;
}>;
const annotations = db
  .prepare(
    `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
     WHERE workspace_id='guest' AND generation=? ORDER BY game_id, kind`,
  )
  .all(Number(spec.generation)) as Array<{
  game_id: string;
  kind: string;
  payload_json: string;
  updated_at: number;
}>;
const byGame = new Map<string, Array<{ kind: string; updatedAt: number; payload: unknown }>>();
for (const row of annotations) {
  const list = byGame.get(row.game_id) ?? [];
  list.push({ kind: row.kind, updatedAt: row.updated_at, payload: JSON.parse(row.payload_json) });
  byGame.set(row.game_id, list);
}
const businessDigest = canonicalBusinessDigest(
  gameRows.map((game) => ({
    id: game.id,
    folderId: game.folder_id,
    displayName: game.display_name,
    moves: JSON.parse(game.moves_json),
    annotations: byGame.get(game.id) ?? [],
  })),
);
db.close();

let scoreDigest: string | null = null;
let scoreCount: number | null = null;
if (spec.score) {
  const score = new DatabaseSync(spec.score);
  const rows = score
    .prepare('SELECT payload FROM score_events ORDER BY attempt_id, sequence')
    .all() as Array<{ payload: string }>;
  const events = rows.map((row) => JSON.parse(row.payload));
  scoreCount = events.length;
  scoreDigest = createHash('sha256').update(JSON.stringify(events)).digest('hex');
  score.close();
}

const result = {
  generation: generation?.value ?? null,
  intent: intent?.value ?? '',
  title: title?.name ?? null,
  gameCount: games?.n ?? null,
  businessDigest,
  scoreDigest,
  scoreCount,
};
console.log(JSON.stringify(result));
if (result.generation !== spec.generation) process.exit(2);
if (result.intent) process.exit(3);
if (result.title !== spec.title) process.exit(4);
if (result.gameCount !== spec.gameCount) process.exit(5);
if (result.businessDigest !== spec.businessDigest) process.exit(6);
if (spec.scoreDigest && result.scoreDigest !== spec.scoreDigest) process.exit(7);
if (spec.scoreCount != null && result.scoreCount !== spec.scoreCount) process.exit(8);
