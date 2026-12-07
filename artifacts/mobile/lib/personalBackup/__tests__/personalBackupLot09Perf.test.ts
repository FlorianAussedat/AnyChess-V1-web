/**
 * Lot 09 — backup size / duration benches (100 / 1k / 5k lines).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } from '../../cloud/syncableKeys.ts';
import { createPersonalBackup } from '../createBackup.ts';
import { decodeAndValidateBackup } from '../format.ts';
import { restorePersonalBackup } from '../restoreBackup.ts';

function lineSans(n: number): string[] {
  // Alternate legal-ish short Sicilian-like prefixes; uniqueness via ply padding comments avoided —
  // use distinct black 5th moves from a fixed stem when possible, else duplicate paths with
  // different file ids (line count = files × 1 path each for bench clarity).
  return ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', n % 2 === 0 ? 'a6' : 'g6'];
}

async function seedLines(storage: MemoryKeyValueStorage, lineCount: number) {
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID);
  const folders = [
    {
      id: 'f',
      name: 'Bench',
      parentId: null,
      side: 'black' as const,
      enabled: true,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
    },
  ];
  const files = [];
  for (let i = 0; i < lineCount; i += 1) {
    const sans = lineSans(i);
    const moves = sans
      .map((s, idx) => {
        const num = Math.floor(idx / 2) + 1;
        return idx % 2 === 0 ? `${num}. ${s}` : s;
      })
      .join(' ');
    files.push({
      id: `file-${i}`,
      folderId: 'f',
      filename: `l${i}.pgn`,
      importedAt: '2024-01-01T00:00:00.000Z',
      pgnText: `[White "W"]\n[Black "B"]\n\n${moves} *`,
      summary: {
        gameCount: 1,
        positionCount: sans.length,
        branchCount: 1,
        parseSucceeded: true,
        errors: [],
        warnings: [],
      },
      enabled: true,
    });
  }
  await storage.setItem(
    StorageKeys.repertoires.key,
    JSON.stringify({ version: 2, folders, files }),
  );
  await storage.setItem(
    StorageKeys.userPreferences.key,
    JSON.stringify({
      version: 1,
      language: 'fr',
      chessNotation: 'fr',
      voiceEnabled: true,
      coordinatesEnabled: true,
      voiceSpeed: 5,
      updatedAt: '2024-01-01T00:00:00.000Z',
    }),
  );
}

describe('Lot 09 performance benches', () => {
  for (const n of [100, 1000, 5000]) {
    it(`create+validate backup for ~${n} files/lines`, async () => {
      const storage = new MemoryKeyValueStorage();
      await seedLines(storage, n);
      const t0 = performance.now();
      const created = await createPersonalBackup({
        storage,
        compression: 'gzip',
      });
      const createMs = performance.now() - t0;
      const decoded = await decodeAndValidateBackup(created.fileText);
      assert.equal(decoded.ok, true);
      const t1 = performance.now();
      const ctrl = {
        beginHold: () => {},
        releaseHold: () => {},
        currentOwnerId: async () => GUEST_OWNER_ID,
      };
      const report = await restorePersonalBackup({
        raw: created.fileText,
        storage,
        syncControl: ctrl,
      });
      const restoreMs = performance.now() - t1;
      assert.equal(report.ok, true);
      // Soft ceilings — document Pixel verification in lot 13.
      const createCap = n <= 100 ? 5_000 : n <= 1000 ? 20_000 : 90_000;
      const restoreCap = n <= 100 ? 5_000 : n <= 1000 ? 25_000 : 120_000;
      assert.ok(createMs < createCap, `create ${createMs}ms for ${n}`);
      assert.ok(restoreMs < restoreCap, `restore ${restoreMs}ms for ${n}`);
      console.log(
        `[lot09-bench] lines≈${n} create=${createMs.toFixed(0)}ms restore=${restoreMs.toFixed(0)}ms bytes=${created.byteSize}`,
      );
    });
  }
});
