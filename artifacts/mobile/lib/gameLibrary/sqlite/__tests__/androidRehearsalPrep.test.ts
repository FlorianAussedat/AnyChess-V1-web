import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  ANDROID_PRODUCT_REHEARSAL,
} from '../isolatedRuntime.ts';
import {
  assertNoPublicActivationSurface,
  FORBIDDEN_PUBLIC_ACTIVATION_KEYS,
  inspectAndroidRehearsalPrep,
} from '../androidRehearsalPrep.ts';

const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../../app/androidVariants.cjs');

test('android rehearsal prep stays inactive and documents isolation', () => {
  assert.equal(ANDROID_PRODUCT_REHEARSAL, false);
  const wired =
    resolveAndroidVariant('rehearsal').expo.extra?.productRehearsal === true;
  const report = inspectAndroidRehearsalPrep({ expoVariantWired: wired });
  assert.equal(report.activationCompiled, false);
  assert.equal(report.apkBuilt, false);
  assert.equal(report.storageLabUntouched, true);
  assert.equal(report.supabaseSyncDisabled, true);
  assert.equal(report.expoVariantWired, true);
  assert.ok(report.blockers.length >= 1);
  assert.ok(FORBIDDEN_PUBLIC_ACTIVATION_KEYS.length >= 2);
  assert.doesNotThrow(() => assertNoPublicActivationSurface('product-build'));
  const runtime = readFileSync(fileURLToPath(new URL('../isolatedRuntime.ts', import.meta.url).href), 'utf8');
  assert.match(runtime, /ANDROID_PRODUCT_REHEARSAL:\s*boolean\s*=\s*false/);
});
