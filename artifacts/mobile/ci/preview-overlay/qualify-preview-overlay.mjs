#!/usr/bin/env node
/**
 * Preview overlay gate: two distinct APKs, Preview package, compatible
 * signatures, monotonic versionCode. Same-APK reinstall is a hard failure.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) {
    throw new Error(`missing ${name}`);
  }
  return process.argv[index + 1];
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function findTool(name) {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
  const candidates = [
    name,
    home ? `${home}/build-tools/36.0.0/${name}` : '',
    `/home/ubuntu/android-sdk/build-tools/36.0.0/${name}`,
  ].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (!probe.error) return candidate;
  }
  return name;
}

function badging(apk) {
  const aapt = findTool('aapt');
  const result = spawnSync(aapt, ['dump', 'badging', apk], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`aapt failed for ${apk}: ${result.stderr || result.stdout}`);
  }
  const pkg = result.stdout.match(/package: name='([^']+)'/);
  const vc = result.stdout.match(/versionCode='([^']+)'/);
  const vn = result.stdout.match(/versionName='([^']+)'/);
  return {
    packageName: pkg?.[1] ?? null,
    versionCode: vc ? Number(vc[1]) : null,
    versionName: vn?.[1] ?? null,
  };
}

function cert(apk) {
  const apksigner = findTool('apksigner');
  const result = spawnSync(apksigner, ['verify', '--print-certs', apk], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`apksigner failed for ${apk}`);
  }
  const match =
    result.stdout.match(/SHA-256 digest:\s*([0-9a-fA-F:]+)/i) ||
    result.stderr.match(/SHA-256 digest:\s*([0-9a-fA-F:]+)/i);
  if (!match) throw new Error(`certificate missing for ${apk}`);
  return match[1].replace(/:/g, '').toLowerCase();
}

export function qualifyPreviewOverlay(before, after, expected = {}) {
  const errors = [];
  if (before.sha256 === after.sha256) {
    errors.push('APK binaries are identical; same-APK reinstall is not an upgrade');
  }
  if (before.packageName !== 'com.anychess.preview' || after.packageName !== 'com.anychess.preview') {
    errors.push('both APKs must use package com.anychess.preview');
  }
  if (!before.versionCode || !after.versionCode || after.versionCode <= before.versionCode) {
    errors.push('versionCode must increase across the overlay');
  }
  if (expected.fromVersionCode && before.versionCode !== expected.fromVersionCode) {
    errors.push(`baseline versionCode ${before.versionCode} != ${expected.fromVersionCode}`);
  }
  if (expected.toVersionCode && after.versionCode !== expected.toVersionCode) {
    errors.push(`overlay versionCode ${after.versionCode} != ${expected.toVersionCode}`);
  }
  if (!before.certSha256 || before.certSha256 !== after.certSha256) {
    errors.push('signatures are not compatible');
  }
  if (expected.certSha256 && before.certSha256 !== expected.certSha256.replace(/:/g, '').toLowerCase()) {
    errors.push('certificate is not the historical Preview certificate');
  }
  return { ok: errors.length === 0, errors, before, after };
}

function inspect(apk) {
  const identity = badging(apk);
  return {
    path: apk,
    sha256: sha256(apk),
    certSha256: cert(apk),
    ...identity,
  };
}

const isMain = process.argv[1] && process.argv[1].endsWith('qualify-preview-overlay.mjs');
if (isMain) {
  const before = inspect(arg('--from'));
  const after = inspect(arg('--to'));
  const report = qualifyPreviewOverlay(before, after, {
    fromVersionCode: process.argv.includes('--from-vc')
      ? Number(arg('--from-vc'))
      : undefined,
    toVersionCode: process.argv.includes('--to-vc') ? Number(arg('--to-vc')) : undefined,
    certSha256: process.argv.includes('--cert') ? arg('--cert') : undefined,
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}
