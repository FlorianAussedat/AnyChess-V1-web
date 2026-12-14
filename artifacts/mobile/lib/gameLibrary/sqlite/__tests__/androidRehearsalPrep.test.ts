import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  ANDROID_PRODUCT_REHEARSAL,
} from '../isolatedRuntime.ts';
import {
  assertNoPublicActivationSurface,
  FORBIDDEN_PUBLIC_ACTIVATION_KEYS,
  inspectAndroidRehearsalPrep,
} from '../androidRehearsalPrep.ts';

test('android rehearsal prep stays inactive and documents isolation', () => {
  assert.equal(ANDROID_PRODUCT_REHEARSAL, false);
  const report = inspectAndroidRehearsalPrep();
  assert.equal(report.activationCompiled, false);
  assert.equal(report.apkBuilt, false);
  assert.equal(report.storageLabUntouched, true);
  assert.equal(report.supabaseSyncDisabled, true);
  assert.ok(report.blockers.length >= 1);
  assert.ok(FORBIDDEN_PUBLIC_ACTIVATION_KEYS.length >= 2);
  assert.doesNotThrow(() => assertNoPublicActivationSurface('product-build'));
  const runtime = readFileSync(new URL('../isolatedRuntime.ts', import.meta.url), 'utf8');
  assert.match(runtime, /ANDROID_PRODUCT_REHEARSAL:\s*boolean\s*=\s*false/);
});
