import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { LIBRARY_SIZES } from '../constants.ts';
import {
  isLibrarySize,
  requiresLargeVolumeConfirm,
  resolveExactMatrixSizes,
} from '../sizes.ts';
import { evaluateVolumePreflight, VOLUME_BUDGETS } from '../budgets.ts';
import { detectCursorWindowLimit } from '../memoryProbe.ts';
import {
  buildConsolidatedReport,
  buildReport,
  remainingValidations,
  reportToText,
} from '../report.ts';
import { createLabMetrics } from '../metrics.ts';
import { emptyResults } from '../scenarios.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('Storage Lab vc7 size selection (non-regression)', () => {
  it('resolves each selectable size exactly — never remaps to [0,100]', () => {
    for (const n of LIBRARY_SIZES) {
      assert.deepEqual(resolveExactMatrixSizes(n), [n]);
      assert.equal(isLibrarySize(n), true);
    }
    // The vc6 bug: size >= 1000 silently became [0, 100].
    assert.notDeepEqual(resolveExactMatrixSizes(1000), [0, 100]);
    assert.notDeepEqual(resolveExactMatrixSizes(10000), [0, 100]);
    assert.notDeepEqual(resolveExactMatrixSizes(50000), [0, 100]);
  });

  it('requires confirmation only for large volumes', () => {
    assert.equal(requiresLargeVolumeConfirm(0), false);
    assert.equal(requiresLargeVolumeConfirm(100), false);
    assert.equal(requiresLargeVolumeConfirm(1000), true);
    assert.equal(requiresLargeVolumeConfirm(5000), true);
    assert.equal(requiresLargeVolumeConfirm(10000), true);
    assert.equal(requiresLargeVolumeConfirm(50000), true);
  });

  it('defines budgets for all selectable sizes and blocks large volumes without PSS', () => {
    for (const n of LIBRARY_SIZES) {
      assert.ok(VOLUME_BUDGETS[n]);
      assert.equal(VOLUME_BUDGETS[n].size, n);
    }
    const blocked = evaluateVolumePreflight({
      size: 10000,
      freeDiskBytes: 10 * 1024 * 1024 * 1024,
      memoryProbeAvailable: false,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.memoryValidation, 'failed');
    assert.ok(blocked.reasons.includes('memory_probe_required_unavailable'));

    const smoke = evaluateVolumePreflight({
      size: 100,
      freeDiskBytes: 128 * 1024 * 1024,
      memoryProbeAvailable: false,
    });
    assert.equal(smoke.ok, true);
    assert.equal(smoke.memoryValidation, 'not_run');
  });

  it('detects CursorWindow limit messages without claiming a memory peak', () => {
    assert.equal(detectCursorWindowLimit('CursorWindow allocation failed').suspected, true);
    assert.equal(detectCursorWindowLimit('ok').suspected, false);
  });

  it('keeps memoryRecipeValidated false by default in reports', () => {
    const text = reportToText(
      buildReport({ scenarios: emptyResults(), metrics: createLabMetrics() }),
    );
    assert.match(text, /PSS Android: unavailable/);
    assert.match(text, /recette mémoire validée: false/);
  });

  it('builds a consolidated report that includes forced-close gaps', () => {
    const consolidated = buildConsolidatedReport({
      gitSha: 'abc',
      environment: null,
      matrix: null,
      forcedClose: null,
    });
    assert.equal(consolidated.kind, 'anychess.storage_lab.consolidated.v1');
    assert.ok(consolidated.remainingValidations.includes('environment_probe'));
    assert.ok(consolidated.remainingValidations.includes('automated_matrix'));
    assert.ok(consolidated.remainingValidations.includes('physical_force_stop_resume'));
    const left = remainingValidations({
      matrix: null,
      forcedClose: null,
      envProbe: null,
    });
    assert.ok(left.length >= 3);
  });

  it('UI and runner never silently remap sizes ≥1000 to [0,100]', () => {
    const screen = readFileSync(
      join(mobileRoot, 'components/storageLab/StorageLabScreen.tsx'),
      'utf8',
    );
    const runner = readFileSync(join(mobileRoot, 'lib/storageLab/nativeRunner.ts'), 'utf8');
    assert.doesNotMatch(screen, /size\s*>=\s*1000\s*\?\s*\[0,\s*100\]/);
    assert.match(screen, /resolveExactMatrixSizes/);
    assert.match(screen, /selectedSize:\s*size/);
    assert.match(screen, /forcedReport|readForcedCloseReport/);
    assert.match(screen, /buildConsolidatedReport/);
    assert.match(runner, /selectedSize/);
    assert.match(runner, /incomplete_source/);
    assert.match(runner, /owner_switch_aba/);
    assert.match(runner, /consumer_suspended_under_lock/);
    assert.match(runner, /synthetic_backup_roundtrip/);
    assert.match(runner, /startMemorySampling|StorageLabMemory|androidPss/);
  });

  it('forcedClose never outer-reads DB from in-TX point stages (source contract)', () => {
    const src = readFileSync(join(mobileRoot, 'lib/storageLab/forcedClose.ts'), 'utf8');
    // Handler must classify stages; raw readOperationSnapshot must not sit
    // unconditionally in the point callback body.
    assert.match(src, /createForcedClosePointHandler/);
    assert.match(src, /pointIsInsideTransaction|pointAllowsOuterDbRead/);
    assert.match(src, /pointIsPostClose/);
    assert.doesNotMatch(
      src,
      /point:\s*async\s*\([^)]*\)\s*=>\s*\{[^}]*readOperationSnapshot\(session\.db\)/s,
    );
  });


  it('ships the StorageLabMemory native module for PSS sampling', () => {
    const kt = readFileSync(
      join(
        mobileRoot,
        'modules/storage-lab-memory/android/src/main/java/expo/modules/storagelabmemory/StorageLabMemoryModule.kt',
      ),
      'utf8',
    );
    assert.match(kt, /getProcessMemoryInfo|totalPss/);
    assert.match(kt, /Name\("StorageLabMemory"\)/);
  });
});
