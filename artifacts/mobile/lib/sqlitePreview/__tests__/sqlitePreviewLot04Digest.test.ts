import assert from 'node:assert/strict';
import { it } from 'node:test';
import { GAME_LIBRARY_SCHEMA_SQL } from '../../gameLibrary/sqlite/schema.ts';
import { OPENINGS_SQLITE_SCHEMA_SQL } from '../../openingsSqlite/schema.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';

it('classifies every table and detects each of the 91 vc5 column mutations', async () => {
  const db = NodeOpeningsSqlDatabase.open();
  const digest = () => sqliteCloudLogicalDigest(db);
  try {
    await db.exec(OPENINGS_SQLITE_SCHEMA_SQL + GAME_LIBRARY_SCHEMA_SQL);
    // Independent synthetic values isolate each key, including foreign keys.
    await db.exec('PRAGMA foreign_keys=OFF');
    const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'");
    let count = 0;
    for (const { name } of tables) {
      const columns = await db.getAll<{ name: string; type: string }>(`PRAGMA table_xinfo("${name}")`);
      const values = columns.map((c) => (c.type === 'INTEGER' ? '1' : "'a'"));
      await db.exec(`INSERT INTO "${name}" VALUES (${values.join(',')})`);
      const before = await digest();
      assert.ok(before, 'Unclassified schema: update projections or justify exclusions');
      for (const column of columns) {
        const next = column.type === 'INTEGER' ? '2' : "'b'";
        await db.exec(`SAVEPOINT probe; UPDATE "${name}" SET "${column.name}"=${next}`);
        assert.notEqual(await digest(), before, name + '.' + column.name);
        await db.exec('ROLLBACK TO probe; RELEASE probe');
        count++;
      }
    }
    assert.equal(tables.length, 12);
    assert.equal(count, 91);
    // Generated independently from 843350dc on the same fixture.
    assert.equal(await digest(), 'ae7aeecc4468d9d184577077d89fcacf7c8d1ee9eb09c776a0222c2f40fd9a45');
    await db.exec('UPDATE folders SET side=NULL');
    const nullValue = await digest();
    await db.exec("UPDATE folders SET side='null'");
    assert.notEqual(await digest(), nullValue);
    for (let i = 0; i < 201; i++) await db.run("INSERT INTO kv_docs VALUES (?, 'v')", ['k' + i]);
    const ordered = await digest();
    await db.exec(
      'CREATE TEMP TABLE tmp AS SELECT * FROM kv_docs ORDER BY key DESC; DELETE FROM kv_docs; INSERT INTO kv_docs SELECT * FROM tmp',
    );
    assert.equal(await digest(), ordered);
    await db.exec('CREATE TABLE future_outbox (id TEXT)');
    assert.equal(await digest(), null);
    await db.exec('DROP TABLE future_outbox; ALTER TABLE kv_docs ADD COLUMN future TEXT');
    assert.equal(await digest(), null);
  } finally {
    await db.close();
  }
});
