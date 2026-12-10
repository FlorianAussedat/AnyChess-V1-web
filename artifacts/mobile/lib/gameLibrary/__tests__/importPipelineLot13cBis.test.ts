/**
 * Lot 13C bis import follow-up — verified persist + wiring (not Android proof).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { GameLibraryStore } from '../GameLibraryStore.ts';
import { UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import {
  createFailingKeyValueStorage,
  createPartialRereadKeyValueStorage,
  describeGameLibraryStorageBackend,
  formatImportPipelineReport,
  persistPgnImportVerified,
} from '../importPipeline.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const SAMPLE = `[Event "Test"]
[White "Ozzda"]
[Black "Opponent"]
[Result "1-0"]
[Date "2024.01.15"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
`;

const SAMPLE2 = `[Event "Second"]
[White "Ozzda"]
[Black "Other"]
[Result "0-1"]
[Date "2024.02.01"]

1. d4 d5 2. c4 e6 0-1
`;

describe('importPipeline verified persist', () => {
  it('saves one PGN and cold-rereads it from a fresh store instance', async () => {
    const memory = new MemoryKeyValueStorage();
    const store = new GameLibraryStore(memory);
    const outcome = await persistPgnImportVerified({
      store,
      pgnText: SAMPLE,
      fileName: 'ozzda.pgn',
      source: 'pgn-file',
      receivedCount: 1,
    });
    assert.equal(outcome.verifiedIds.length, 1);
    assert.equal(outcome.report.expectedSaved, 1);
    assert.equal(outcome.report.saved, 1);
    assert.equal(outcome.report.rereadOk, true);
    assert.equal(outcome.result.imported[0]?.folderId, UNFILED_GAME_FOLDER_ID);
    assert.ok(outcome.report.storageBackend);
    assert.match(outcome.report.storageBackend!, /AsyncStorage/);

    const cold = new GameLibraryStore(memory);
    const again = await cold.getSnapshot();
    assert.ok(again.games.some((g) => g.id === outcome.verifiedIds[0]));
    assert.equal((await cold.listGames(null)).length, 0);
    assert.equal((await cold.listGames(UNFILED_GAME_FOLDER_ID)).length, 1);
  });

  it('imports ten joined games (Chess.com batch shape) into À classer', async () => {
    const store = new GameLibraryStore(new MemoryKeyValueStorage());
    const games = Array.from({ length: 10 }, (_, i) =>
      SAMPLE.replace('Test', `G${i}`).replace('Opponent', `Opp${i}`),
    );
    // Distinct fingerprints via different Black names.
    const outcome = await persistPgnImportVerified({
      store,
      pgnText: games.join('\n\n'),
      fileName: 'ozzda-chesscom.pgn',
      source: 'chesscom',
      receivedCount: 10,
    });
    assert.equal(outcome.verifiedIds.length, 10);
    assert.equal(outcome.report.expectedSaved, 10);
    assert.equal(outcome.report.saved, 10);
    assert.equal(
      (await store.listGames(UNFILED_GAME_FOLDER_ID)).length,
      10,
    );
  });

  it('reports duplicates and keeps the existing id openable', async () => {
    const store = new GameLibraryStore(new MemoryKeyValueStorage());
    const first = await persistPgnImportVerified({
      store,
      pgnText: SAMPLE,
      fileName: 'a.pgn',
      source: 'pgn-paste',
    });
    const second = await persistPgnImportVerified({
      store,
      pgnText: SAMPLE,
      fileName: 'a-again.pgn',
      source: 'pgn-paste',
    });
    assert.equal(second.verifiedIds.length, 0);
    assert.equal(second.result.skippedDuplicates, 1);
    assert.ok(
      second.existingByFingerprint.has(first.result.imported[0]!.fingerprint),
    );
  });

  it('surfaces a simulated persistence failure without false success', async () => {
    const memory = new MemoryKeyValueStorage();
    const failing = createFailingKeyValueStorage(memory, {
      failMessage: 'local_quota',
    });
    const store = new GameLibraryStore(failing);
    await assert.rejects(
      () =>
        persistPgnImportVerified({
          store,
          pgnText: SAMPLE,
          fileName: 'fail.pgn',
          source: 'lichess',
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        const report = (err as {
          importReport?: {
            failedStep?: string;
            saved?: number;
            storageBackend?: string;
          };
        }).importReport;
        assert.equal(report?.failedStep, 'persist');
        assert.equal(report?.saved ?? 0, 0);
        assert.ok(report?.storageBackend);
        assert.match(report!.storageBackend!, /AsyncStorage/);
        return true;
      },
    );
    // Nothing durable for a cold reader.
    const cold = new GameLibraryStore(memory);
    assert.equal((await cold.listGames(UNFILED_GAME_FOLDER_ID)).length, 0);
  });

  it('rejects partial cold re-read as reread failure (not full success)', async () => {
    const memory = new MemoryKeyValueStorage();
    const partial = createPartialRereadKeyValueStorage(memory, {
      keepImportedCount: 1,
    });
    const store = new GameLibraryStore(partial);
    await assert.rejects(
      () =>
        persistPgnImportVerified({
          store,
          pgnText: `${SAMPLE}\n\n${SAMPLE2}`,
          fileName: 'partial.pgn',
          source: 'pgn-file',
          receivedCount: 2,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        const report = (err as {
          importReport?: {
            failedStep?: string;
            errorKind?: string;
            expectedSaved?: number;
            saved?: number;
            missingIds?: string[];
            rereadOk?: boolean;
          };
        }).importReport;
        assert.equal(report?.failedStep, 'reread');
        assert.equal(report?.errorKind, 'reread_partial');
        assert.equal(report?.expectedSaved, 2);
        assert.equal(report?.saved, 1);
        assert.equal(report?.rereadOk, false);
        assert.equal(report?.missingIds?.length, 1);
        return true;
      },
    );
  });

  it('rejects full cold re-read miss as reread_mismatch', async () => {
    const memory = new MemoryKeyValueStorage();
    const emptyAfter = createPartialRereadKeyValueStorage(memory, {
      keepImportedCount: 0,
    });
    const store = new GameLibraryStore(emptyAfter);
    await assert.rejects(
      () =>
        persistPgnImportVerified({
          store,
          pgnText: SAMPLE,
          fileName: 'gone.pgn',
          source: 'pgn-paste',
          receivedCount: 1,
        }),
      (err: unknown) => {
        const report = (err as {
          importReport?: { failedStep?: string; errorKind?: string; saved?: number };
        }).importReport;
        assert.equal(report?.failedStep, 'reread');
        assert.equal(report?.errorKind, 'reread_mismatch');
        assert.equal(report?.saved, 0);
        return true;
      },
    );
  });

  it('formats a Pixel-copyable report with backend and step labels', () => {
    const backend = describeGameLibraryStorageBackend();
    assert.match(backend, /AsyncStorage/);

    const ok = formatImportPipelineReport({
      source: 'chesscom',
      received: 10,
      valid: 10,
      duplicates: 0,
      invalid: 0,
      expectedSaved: 10,
      saved: 10,
      rereadOk: true,
      ids: ['id-1', 'id-2'],
      navigation: 'parties/unfiled:id-1',
      errorMessage: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb leaked',
      storageBackend: backend,
    });
    assert.match(ok, /source=chesscom/);
    assert.match(ok, /expectedSaved=10/);
    assert.match(ok, /saved=10/);
    assert.match(ok, /storageBackend=.*AsyncStorage/);
    assert.doesNotMatch(ok, /eyJhbGci/);
    assert.match(ok, /\[redacted/);

    const persistFail = formatImportPipelineReport({
      source: 'lichess',
      received: 1,
      valid: 0,
      duplicates: 0,
      invalid: 0,
      expectedSaved: 0,
      saved: 0,
      rereadOk: false,
      ids: [],
      failedStep: 'persist',
      errorKind: 'local_quota',
      storageBackend: backend,
    });
    assert.match(persistFail, /failedStep=persist \(write failed\)/);

    const rereadFail = formatImportPipelineReport({
      source: 'pgn-file',
      received: 2,
      valid: 2,
      duplicates: 0,
      invalid: 0,
      expectedSaved: 2,
      saved: 1,
      rereadOk: false,
      ids: ['kept'],
      missingIds: ['lost'],
      failedStep: 'reread',
      errorKind: 'reread_partial',
      storageBackend: backend,
    });
    assert.match(rereadFail, /failedStep=reread \(cold verify failed\)/);
    assert.match(rereadFail, /missingIds=lost/);

    const navigateFail = formatImportPipelineReport({
      source: 'pgn-paste',
      received: 1,
      valid: 1,
      duplicates: 0,
      invalid: 0,
      expectedSaved: 1,
      saved: 1,
      rereadOk: true,
      ids: ['ok'],
      failedStep: 'navigate',
      errorKind: 'navigate_failed',
      storageBackend: backend,
    });
    assert.match(navigateFail, /failedStep=navigate \(route after save failed\)/);
  });

  it('imports SAMPLE2 alongside SAMPLE without collapsing path-like ids', async () => {
    const store = new GameLibraryStore(new MemoryKeyValueStorage());
    await persistPgnImportVerified({
      store,
      pgnText: `${SAMPLE}\n\n${SAMPLE2}`,
      fileName: 'multi.pgn',
      source: 'pgn-file',
      receivedCount: 2,
    });
    assert.equal((await store.listGames(UNFILED_GAME_FOLDER_ID)).length, 2);
  });
});

describe('import UI wiring (PersonalGameImport / PgnImportPanel)', () => {
  it('awaits commitGames and does not fire-and-forget void commitGames', () => {
    const panel = read('components/library/PgnImportPanel.tsx');
    assert.doesNotMatch(panel, /void commitGames\(/);
    assert.match(panel, /await commitGames\(/);
    assert.match(panel, /runAutoCommit/);
    assert.match(panel, /importFileTab/);
    // Only one full CTA label key for the pick button.
    assert.equal(
      [...panel.matchAll(/parties\.importFilePgn/g)].length,
      1,
    );
  });

  it('uses verified persist + shows errors while fetched list is visible', () => {
    const ui = read('components/library/PersonalGameImport.tsx');
    assert.match(ui, /persistPgnImportVerified/);
    assert.match(ui, /parties-import-status-inline/);
    assert.match(ui, /parties-import-diagnostic/);
    assert.match(ui, /discardCachedSnapshot|persistPgnImportVerified/);
    assert.match(ui, /saveLock/);
    assert.match(ui, /describeGameLibraryStorageBackend/);
    assert.match(ui, /failedStep: 'navigate'/);
  });
});
