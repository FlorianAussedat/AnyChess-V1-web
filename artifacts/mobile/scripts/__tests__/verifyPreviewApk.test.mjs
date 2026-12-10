import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  DEFAULTS,
  evaluatePreviewApkFacts,
  normalizeSha,
  verifyPreviewApk,
} from '../verify-preview-apk.mjs';
import {
  PROVENANCE_SCHEMA_VERSION,
  assertProvenanceMatchesApk,
  buildProvenance,
  validateProvenanceShape,
} from '../verify-preview-provenance.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cert = require('../../signing/preview-release-cert.json');

const GOOD_ENTRIES = [
  DEFAULTS.stockfishPath,
  DEFAULTS.voskLibPath,
  DEFAULTS.voskFrAsset,
  DEFAULTS.voskEnAsset,
  'assets/index.android.bundle',
];

const APP_SHA = 'daa0c97cfacd62d0aa819051a493508f6021ffb2';
const WORKFLOW_SHA = '51ab8e0afae7a07cb4b5cfbde8a8832028d13c53';
const APK_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function goodFacts(overrides = {}) {
  return {
    packageName: DEFAULTS.packageName,
    versionName: DEFAULTS.versionName,
    versionCode: 28,
    certSha256: DEFAULTS.certSha256,
    nativeCode: [DEFAULTS.abi],
    entries: [...GOOD_ENTRIES],
    fileSha256: APK_SHA,
    sizeBytes: 210_000_000,
    ...overrides,
  };
}

function goodProvenance(overrides = {}) {
  return buildProvenance({
    versionCode: 28,
    appSha: APP_SHA,
    workflowSha: WORKFLOW_SHA,
    apkSha256: APK_SHA,
    certSha256: DEFAULTS.certSha256,
    githubRunId: '123456789',
    githubRepository: 'FlorianAussedat/AnyChess-V1-web',
    ...overrides,
  });
}

test('preview release cert fixture matches historical Preview fingerprint', () => {
  assert.equal(cert.package, 'com.anychess.preview');
  assert.equal(cert.keystoreId, 'iojq1fDJAw');
  assert.equal(cert.certSha256, DEFAULTS.certSha256);
  assert.equal(normalizeSha(cert.certSha256), DEFAULTS.certSha256);
});

test('accepts a complete Preview APK fact set', () => {
  const summary = evaluatePreviewApkFacts(goodFacts(), { versionCode: 28, requireNative: true });
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.errors, []);
});

test('rejects wrong certificate fingerprint', () => {
  const summary = evaluatePreviewApkFacts(
    goodFacts({
      certSha256:
        '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF',
    }),
    { versionCode: 28 },
  );
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /certificate SHA-256/);
});

test('rejects wrong package name', () => {
  const summary = evaluatePreviewApkFacts(goodFacts({ packageName: 'com.anychess.app' }), {
    versionCode: 28,
  });
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /package /);
});

test('rejects wrong versionCode', () => {
  const summary = evaluatePreviewApkFacts(goodFacts({ versionCode: 27 }), { versionCode: 28 });
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /versionCode 27 != 28/);
});

test('rejects missing native Stockfish / Vosk / models / bundle', () => {
  const summary = evaluatePreviewApkFacts(goodFacts({ entries: [] }), {
    versionCode: 28,
    requireNative: true,
  });
  assert.equal(summary.ok, false);
  const joined = summary.errors.join('; ');
  assert.match(joined, /libstockfish\.so/);
  assert.match(joined, /libvosk\.so/);
  assert.match(joined, /fr\.model\.zip/);
  assert.match(joined, /en\.model\.zip/);
  assert.match(joined, /embedded JS bundle/);
});

test('rejects mismatched provenance file SHA-256', () => {
  const summary = evaluatePreviewApkFacts(goodFacts(), {
    versionCode: 28,
    expectedSha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  });
  assert.equal(summary.ok, false);
  assert.match(summary.errors.join('; '), /provenance digest/);
});

test('verifyPreviewApk uses injectable readers and throws with summary', () => {
  assert.throws(
    () =>
      verifyPreviewApk(
        '/tmp/fake.apk',
        { versionCode: 28 },
        {
          exists: () => true,
          statSize: () => 10,
          readBadging: () => ({
            packageName: 'com.evil',
            versionName: '0.0.8',
            versionCode: 28,
            nativeCode: ['arm64-v8a'],
          }),
          readCertSha256: () => DEFAULTS.certSha256,
          listZipEntries: () => GOOD_ENTRIES,
          fileSha256: () => APK_SHA,
        },
      ),
    (err) => {
      assert.match(err.message, /verification failed/);
      assert.equal(err.summary.ok, false);
      assert.match(err.summary.errors.join('; '), /package /);
      return true;
    },
  );
});

test('buildProvenance requires schema fields and historical cert', () => {
  const p = goodProvenance();
  assert.equal(p.schemaVersion, PROVENANCE_SCHEMA_VERSION);
  assert.equal(p.appSha, APP_SHA);
  validateProvenanceShape(p);
  assert.throws(() => buildProvenance({ ...p, appSha: 'not-a-sha' }), /invalid appSha/);
  assert.throws(
    () =>
      buildProvenance({
        ...p,
        certSha256:
          '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
      }),
    /certSha256/,
  );
});

test('assertProvenanceMatchesApk detects drift from workflow head_sha mistakes', () => {
  const p = goodProvenance();
  assertProvenanceMatchesApk(p, {
    packageName: DEFAULTS.packageName,
    versionCode: 28,
    fileSha256: APK_SHA,
    certSha256: DEFAULTS.certSha256,
  });
  assert.throws(
    () =>
      assertProvenanceMatchesApk(p, {
        packageName: DEFAULTS.packageName,
        versionCode: 28,
        fileSha256: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        certSha256: DEFAULTS.certSha256,
      }),
    /apkSha256/,
  );
  // Publishing against a different "head" digest must fail when provenance is authoritative.
  assert.notEqual(p.appSha, WORKFLOW_SHA);
});

test('verify scripts document secret-safe gates and real Vosk paths', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/verify-preview-apk.mjs'), 'utf8');
  assert.match(script, /Never prints keystore passwords/);
  assert.match(script, /assets\/vosk\/fr\.model\.zip/);
  assert.match(script, /assets\/vosk\/en\.model\.zip/);
  assert.match(script, /lib\/arm64-v8a\/libstockfish\.so/);
  const prov = fs.readFileSync(path.join(root, 'scripts/verify-preview-provenance.mjs'), 'utf8');
  assert.match(prov, /appSha/);
  assert.match(prov, /workflowSha/);
  assert.match(prov, /githubRunId/);
});
