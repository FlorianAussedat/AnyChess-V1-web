import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import {
  REHEARSAL_DEFAULTS,
  evaluateRehearsalApkFacts,
} from '../verify-rehearsal-apk.mjs';

const require = createRequire(import.meta.url);
const cert = require('../../signing/rehearsal-release-cert.json');
const GIT = '3fdb770cec2c3e60a596c7003fee56b36e28eac4';
const BUNDLE = '7777afc0ad0964b552310b1694f51f156d4bb0a903171a37b3eb036320c9abe4';

function goodFacts(overrides = {}) {
  return {
    packageName: 'com.anychess.storage.rehearsal',
    versionName: '0.0.9',
    versionCode: 10,
    nativeCode: ['arm64-v8a'],
    certSha256: cert.certSha256,
    debuggable: false,
    allowBackup: false,
    updatesEnabled: false,
    fileSha256: 'aa'.repeat(32),
    nativeGitSha: GIT,
    configGitSha: GIT,
    configVersionCode: 10,
    configUpdatesEnabled: false,
    packedBundleSha256: BUNDLE,
    bundleShaAsset: BUNDLE,
    bundleStrings: [...REHEARSAL_DEFAULTS.requiredBundleStrings],
    ...overrides,
  };
}

test('accepts a coherent rehearsal APK identity', () => {
  const summary = evaluateRehearsalApkFacts(goodFacts(), {
    versionCode: 10,
    expectedGitSha: GIT,
    abi: 'arm64-v8a',
  });
  assert.equal(summary.ok, true);
});

test('rejects vc7 SHA baked into a claimed later APK', () => {
  const summary = evaluateRehearsalApkFacts(
    goodFacts({
      nativeGitSha: '78fd1dfd69881b86c850498b8efe093a1d99e010',
      configGitSha: '78fd1dfd69881b86c850498b8efe093a1d99e010',
    }),
    { versionCode: 10, expectedGitSha: GIT },
  );
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /78fd1dfd69881b86c850498b8efe093a1d99e010/);
});

test('rejects native/config SHA split and stale Hermes hash', () => {
  const split = evaluateRehearsalApkFacts(
    goodFacts({ configGitSha: '78fd1dfd69881b86c850498b8efe093a1d99e010' }),
    { versionCode: 10, expectedGitSha: GIT },
  );
  assert.equal(split.ok, false);
  assert.match(split.errors.join('; '), /native gitSha/);

  const stale = evaluateRehearsalApkFacts(
    goodFacts({ packedBundleSha256: '11'.repeat(32) }),
    { versionCode: 10, expectedGitSha: GIT },
  );
  assert.equal(stale.ok, false);
  assert.match(stale.errors.join('; '), /packed JS bundle sha256/);
});

test('rejects missing paginated-export strings in the Hermes bundle', () => {
  const summary = evaluateRehearsalApkFacts(goodFacts({ bundleStrings: ['libraryCounts'] }), {
    versionCode: 10,
    expectedGitSha: GIT,
  });
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /exportLiveLibrary/);
});
