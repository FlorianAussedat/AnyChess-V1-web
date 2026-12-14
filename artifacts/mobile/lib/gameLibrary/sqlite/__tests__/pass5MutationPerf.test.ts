import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lab } from './lab02c.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { workspaceBackup } from '../workspaceRecovery.ts';
import { sourceKey } from '../migrationSource.ts';

test('pass5: targeted edits stay on one generation and avoid full-library copy growth', async () => {
  const d = await lab(50);
  try {
    await d.run();
    const beforeSql = d.metrics.sql;
    const beforeFile = d.metrics.peakFile;
    const gen0 = await d.db.getFirst<{ value: string }>(
      "SELECT value FROM game_library_meta WHERE key='active_generation' AND workspace_id=?",
      [d.owner],
    );
    const store = await GameLibraryStore.forWorkspaceRehearsal(d);
    const folder = await store.createFolder('Perf');
    await store.renameFolder(folder.id, 'Perf2');
    await store.moveGame('g0', folder.id);
    await store.renameGame('g1', 'Renamed once');
    for (let i = 0; i < 10; i++) {
      await store.renameGame('g2', 'Edit ' + i);
    }
    const gen1 = await d.db.getFirst<{ value: string }>(
      "SELECT value FROM game_library_meta WHERE key='active_generation' AND workspace_id=?",
      [d.owner],
    );
    assert.equal(gen1?.value, gen0?.value, 'ordinary edits must not publish a new generation');
    const seals = await d.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM game_library_meta
       WHERE workspace_id=? AND generation=0 AND key GLOB 'mutation.*'`,
      [d.owner],
    );
    assert.ok((seals?.n ?? 0) >= 3);
    const archives = await d.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM game_library_meta
       WHERE workspace_id=? AND generation=? AND key GLOB 'archive.*'`,
      [d.owner, Number(gen0!.value)],
    );
    assert.ok((archives?.n ?? 0) > 0, 'historical archives must remain');
    const sqlDelta = d.metrics.sql - beforeSql;
    // Full-generation restore for 50 games was thousands of statements; targeted path stays bounded.
    assert.ok(sqlDelta < 2500, `sql statements too high: ${sqlDelta}`);
    const backup = await workspaceBackup(d);
    const doc = JSON.parse(backup.envelope.docs[sourceKey]!);
    assert.equal(doc.games.find((g: { id: string }) => g.id === 'g1')?.displayName, 'Renamed once');
    assert.equal(doc.games.find((g: { id: string }) => g.id === 'g0')?.folderId, folder.id);
    assert.ok(d.metrics.peakFile - beforeFile < 2_000_000);
  } finally {
    await d.db.close();
  }
});
