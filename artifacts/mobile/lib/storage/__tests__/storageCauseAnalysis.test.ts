import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyStorageCause,
  familyBytesFromKeyMap,
  isOpeningStatsBatchStorageKey,
  isRepertoireBodyStorageKey,
  PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
} from '../storageCauseAnalysis.ts';
import { inspectStorage } from '../storageDiagnostics.ts';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { storageReportText } from '../storageReportText.ts';
import type { MessageKey } from '../../i18n/messages.ts';

describe('storageCauseAnalysis', () => {
  it('classifies near-full AsyncStorage DB without exposing key contents', () => {
    const snap = classifyStorageCause({
      measuredPhysicalValueBytes: Math.floor(PREVIEW_ASYNC_STORAGE_CEILING_BYTES * 0.92),
      backupPhysicalBytes: 2 * 1024 * 1024,
      unreferencedCandidateBytes: 100_000,
      repertoireBodyShards: { count: 40, bytes: 8 * 1024 * 1024 },
      statsBatchShards: { count: 12, bytes: 1 * 1024 * 1024 },
      lastFailure: {
        stage: 'storage.pool.block_write',
        kind: 'local_quota',
        category: 0,
        requestedBytes: 200_000,
      },
    });
    assert.equal(snap.hypothesis, 'async_storage_db_near_full');
    assert.equal(snap.hypothesisCode, 'async_storage_db_near_full');
    assert.ok((snap.fillRatioApprox ?? 0) > 0.9);
  });

  it('classifies per-row CursorWindow refusals separately from global quota', () => {
    const snap = classifyStorageCause({
      measuredPhysicalValueBytes: 1_000_000,
      backupPhysicalBytes: 0,
      unreferencedCandidateBytes: 0,
      repertoireBodyShards: { count: 0, bytes: 0 },
      statsBatchShards: { count: 0, bytes: 0 },
      lastFailure: {
        stage: 'storage.setItem',
        kind: 'local_size_limit',
        category: 0,
        requestedBytes: 3_000_000,
      },
    });
    assert.equal(snap.hypothesis, 'per_row_too_large');
  });

  it('aggregates body/stats families without retaining keys', () => {
    const map = new Map<string, number>([
      ['anychess.repertoire.body.pgn_SECRET.v1', 1200],
      ['anychess.repertoire.body.pgn_OTHER.v1', 800],
      ['anychess.openingStats.batch.2026-01.p0.v1', 500],
      ['anychess.repertoire.v2', 90],
    ]);
    const bodies = familyBytesFromKeyMap(map, isRepertoireBodyStorageKey);
    const stats = familyBytesFromKeyMap(map, isOpeningStatsBatchStorageKey);
    assert.deepEqual(bodies, { count: 2, bytes: 2000 });
    assert.deepEqual(stats, { count: 1, bytes: 500 });
    assert.doesNotMatch(JSON.stringify(bodies), /SECRET|OTHER|pgn_/);
  });

  it('inspectStorage attaches anonymous cause; report text has no PII', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.repertoire.body.file_PRIVATE123.v1', 'X'.repeat(4000));
    await raw.setItem('anychess.openingStats.batch.2026-03.p0.v1', 'Y'.repeat(2000));
    const report = await inspectStorage(raw);
    assert.ok(report.cause);
    assert.equal(report.cause!.repertoireBodyShards.count, 1);
    assert.equal(report.cause!.statsBatchShards.count, 1);
    assert.equal(report.cause!.hypothesis, 'no_recent_failure');
    const text = storageReportText(report, (key: MessageKey, vars) => {
      const bits = vars
        ? Object.entries(vars)
            .map(([k, v]) => `${k}=${v}`)
            .join(',')
        : '';
      return `${key}:{${bits}}`;
    });
    assert.match(text, /storage\.causeHypothesis/);
    assert.match(text, /storage\.causeBodies/);
    assert.doesNotMatch(text, /PRIVATE123|XXXX|YYYY/);
  });
});
