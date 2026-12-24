import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatSqliteProductDiagnostic,
  readSqliteProductDiagnostic,
} from '../productDiagnostic.ts';

describe('SQLite product diagnostic', () => {
  it('reports measured sizes and names unavailable values instead of zero', async () => {
    const report = await readSqliteProductDiagnostic({
      now: (() => {
        let tick = 1_000;
        return () => {
          tick += 5;
          return tick;
        };
      })(),
      databaseNames: ['sqlitepreview-guest.db'],
      statFile: async (name) => {
        if (name === 'sqlitepreview-guest.db') {
          return { present: true, bytes: 4096, readable: true, presence: 'present' };
        }
        if (name === 'sqlitepreview-guest.db-wal') {
          return { present: true, bytes: 128, readable: true, presence: 'present' };
        }
        return { present: false, bytes: null, readable: false, presence: 'unknown' };
      },
      freeDiskBytes: async () => null,
      readInventory: async () => ({
        libraryFolderCount: 1,
        folderCount: 2,
        fileCount: 3,
        gameCount: 4,
        documentCount: 5,
        preferencesIncluded: true,
      }),
      readIntegrity: async () => 'ok',
      readConnection: () => ({ owner: 'guest', lifecycle: 'active', openCount: 1 }),
    });

    assert.equal(report.files[0]?.database.status, 'measured');
    assert.equal(report.files[0]?.database.status === 'measured' ? report.files[0].database.value : null, 4096);
    assert.equal(report.files[0]?.wal.status === 'measured' ? report.files[0].wal.value : null, 128);
    assert.equal(report.files[0]?.shm.status, 'unavailable');
    assert.equal(report.freeDiskBytes.status, 'unavailable');
    assert.equal(report.inventory.status, 'measured');
    assert.equal(report.integrity.status === 'measured' ? report.integrity.value : null, 'ok');
    assert.equal(report.backups.status, 'unavailable');
    const text = formatSqliteProductDiagnostic(report);
    assert.match(text, /db=4096/);
    assert.match(text, /wal=128/);
    assert.match(text, /shm=unavailable:file_unreadable/);
    assert.match(text, /freeDiskBytes=unavailable:free_disk_unavailable/);
    assert.match(text, /backups=unavailable:backups_unavailable/);
    assert.doesNotMatch(text, /shm=0/);
    assert.doesNotMatch(text, /AsyncStorage|RKStorage|blocks=/);
  });
});
