/**
 * Produce a published library with the Lot 0 mutation sealer.
 * Usage:
 *   node ... scripts/lot1b-produce-legacy.mjs <old-mobile-root> <output-dir>
 */
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const oldRoot = process.argv[2];
const out = process.argv[3];
if (!oldRoot || !out) throw new Error('legacy_producer_arguments');
const load = (rel) => import(pathToFileURL(join(oldRoot, rel)).href);

const { __setProductRehearsalRuntimeForTests } = await load('lib/gameLibrary/sqlite/isolatedRuntime.ts');
const { lab } = await load('lib/gameLibrary/sqlite/__tests__/lab02c.ts');
const { createPublishedStorageBundle } = await load('lib/storage/productStorageServices.ts');
const { applyRehearsalEdit } = await load('lib/gameLibrary/sqlite/rehearsalEdits.ts');
const { pixelVc2PreferenceFixtures } = await load('lib/gameLibrary/sqlite/rehearsalPreferenceKeys.ts');
const { setActiveGameLibraryStore } = await load('lib/gameLibrary/activeLibraryStore.ts');
const { clearProductRehearsalSession } = await load('lib/gameLibrary/sqlite/productRehearsalSession.ts');

mkdirSync(out, { recursive: true });
__setProductRehearsalRuntimeForTests(true);
const d = await lab(8);
await d.run();
d.kv.locked = false;
for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
  await d.kv.inject(key, value);
}
const port = Object.assign(d, { owner: 'guest' });
const bundle = await createPublishedStorageBundle(port, 'rehearsal');
try {
  await applyRehearsalEdit(port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
  await applyRehearsalEdit(port, { kind: 'move', id: 'g2', folderId: 'root' }, async () => {});
  await applyRehearsalEdit(
    port,
    {
      kind: 'annotate',
      id: 'g3',
      annotations: [{ kind: 'board', updatedAt: 4, payload: { comment: 'legacy' } }],
    },
    async () => {},
  );
  const generation = (
    await d.db.getFirst(
      "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='active_generation'",
    )
  )?.value;
  const seals = await d.db.getAll(
    "SELECT key, value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB 'mutation.*' ORDER BY key",
  );
  const revision = await d.db.getFirst(
    "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='mutation_revision'",
  );
  const generationRevision = await d.db.getFirst(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    ['guest', 'mutation_revision.' + generation],
  );
  const kv = {};
  for (const key of await d.kv.getAllKeys()) kv[key] = await d.kv.getItem(key);
  writeFileSync(out + '/kv.json', JSON.stringify(kv));
  writeFileSync(
    out + '/legacy.json',
    JSON.stringify(
      {
        producer: 'c219d2971683f373ca16f7535417f8043eb84f5d',
        generation,
        seals,
        mutationRevision: revision?.value ?? null,
        generationRevision: generationRevision?.value ?? null,
      },
      null,
      2,
    ),
  );
} finally {
  bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (d.db.usable) await d.db.close();
}
copyFileSync(d.path, out + '/corpus.db');
console.log('legacy library written', out);
