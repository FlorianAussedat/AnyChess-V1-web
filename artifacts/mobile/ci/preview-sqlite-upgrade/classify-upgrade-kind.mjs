#!/usr/bin/env node
/**
 * Classify an APK as Preview-compatible upgrade vs rehearsal simulation.
 * Public certificate fingerprints only — never private keys.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const previewCert = require('../../signing/preview-release-cert.json');
const rehearsalCert = require('../../signing/rehearsal-release-cert.json');

function normalizeCertSha(value) {
  return String(value)
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '')
    .match(/.{1,2}/g)
    ?.join(':');
}

function findApksigner() {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!home) return null;
  const buildTools = path.join(home, 'build-tools');
  if (!fs.existsSync(buildTools)) return null;
  const versions = fs
    .readdirSync(buildTools)
    .filter((v) => fs.statSync(path.join(buildTools, v)).isDirectory())
    .sort()
    .reverse();
  for (const version of versions) {
    const candidate = path.join(buildTools, version, 'apksigner');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function readApkCertSha256(apkPath) {
  const apksigner = findApksigner();
  assert.ok(apksigner, 'apksigner required to classify upgrade kind');
  const out = spawnSync(apksigner, ['verify', '--print-certs', apkPath], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(out.status, 0, `apksigner failed: ${out.stderr || out.stdout}`);
  const match = String(out.stdout).match(/SHA-256 digest:\s*([0-9a-f:]+)/i);
  assert.ok(match, 'SHA-256 digest not found in apksigner output');
  return normalizeCertSha(match[1]);
}

function readPackage(apkPath) {
  const aapt = (() => {
    const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
    if (!home) return null;
    const buildTools = path.join(home, 'build-tools');
    const versions = fs
      .readdirSync(buildTools)
      .filter((v) => fs.statSync(path.join(buildTools, v)).isDirectory())
      .sort()
      .reverse();
    for (const version of versions) {
      for (const name of ['aapt2', 'aapt']) {
        const candidate = path.join(buildTools, version, name);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return null;
  })();
  assert.ok(aapt, 'aapt/aapt2 required');
  const out = spawnSync(aapt, ['dump', 'badging', apkPath], { encoding: 'utf8' });
  assert.equal(out.status, 0, `aapt failed: ${out.stderr || out.stdout}`);
  const pkg = String(out.stdout).match(/package: name='([^']+)'/);
  const vc = String(out.stdout).match(/versionCode='([^']+)'/);
  assert.ok(pkg && vc, 'package/versionCode missing');
  return { packageName: pkg[1], versionCode: Number(vc[1]) };
}

assert.notEqual(
  normalizeCertSha(previewCert.certSha256),
  normalizeCertSha(rehearsalCert.certSha256),
  'Preview and Rehearsal certificates must differ',
);
assert.notEqual(previewCert.package, rehearsalCert.package);

const apkPath = process.argv[2];
assert.ok(apkPath && fs.existsSync(apkPath), 'usage: classify-upgrade-kind.mjs <apk>');

const cert = readApkCertSha256(apkPath);
const meta = readPackage(apkPath);
const previewMatch =
  cert === normalizeCertSha(previewCert.certSha256) && meta.packageName === previewCert.package;
const rehearsalMatch =
  cert === normalizeCertSha(rehearsalCert.certSha256) &&
  meta.packageName === rehearsalCert.package;

let upgradeKind;
if (previewMatch) upgradeKind = 'preview_compatible';
else if (rehearsalMatch) upgradeKind = 'simulation_rehearsal';
else upgradeKind = 'unknown_or_untrusted';

const report = {
  kind: 'anychess.preview-sqlite-upgrade-class.v1',
  upgradeKind,
  packageName: meta.packageName,
  versionCode: meta.versionCode,
  certSha256: cert,
  previewCertSha256: normalizeCertSha(previewCert.certSha256),
  rehearsalCertSha256: normalizeCertSha(rehearsalCert.certSha256),
  previewCompatible: previewMatch,
  simulationOnly: upgradeKind === 'simulation_rehearsal',
  notes:
    upgradeKind === 'preview_compatible'
      ? 'Same package + Preview release certificate — in-place upgrade compatible with distributed Preview.'
      : upgradeKind === 'simulation_rehearsal'
        ? 'Rehearsal package/certificate — valid CI simulation only; NOT a Preview-distributed upgrade.'
        : 'Certificate/package do not match Preview or Rehearsal release pins.',
};

const outPath = process.env.UPGRADE_CLASS_OUT || '';
if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
}
console.log(JSON.stringify(report));
assert.notEqual(upgradeKind, 'unknown_or_untrusted', 'APK certificate/package not recognized');
