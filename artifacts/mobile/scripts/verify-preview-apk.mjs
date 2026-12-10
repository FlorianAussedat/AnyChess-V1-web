#!/usr/bin/env node
/**
 * Static Preview APK gate. Does not run a Pixel recipe.
 * Never prints keystore passwords, tokens, or private keys.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED = require('../signing/preview-release-cert.json');

const DEFAULTS = {
  packageName: 'com.anychess.preview',
  versionName: '0.0.8',
  versionCode: 28,
  abi: 'arm64-v8a',
  certSha256: EXPECTED.certSha256,
};

function usage() {
  console.error(
    'usage: node scripts/verify-preview-apk.mjs <apk> [--version-code N] [--require-native]',
  );
}

function parseArgs(argv) {
  const args = { apk: null, versionCode: DEFAULTS.versionCode, requireNative: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--version-code') {
      args.versionCode = Number(argv[++i]);
    } else if (a === '--require-native') {
      args.requireNative = true;
    } else if (a === '--skip-native') {
      args.requireNative = false;
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown flag: ${a}`);
    } else if (!args.apk) {
      args.apk = a;
    } else {
      throw new Error(`Unexpected argument: ${a}`);
    }
  }
  if (!args.apk) throw new Error('APK path required');
  if (!Number.isInteger(args.versionCode) || args.versionCode < 1) {
    throw new Error('Invalid --version-code');
  }
  return args;
}

function run(cmd, cmdArgs) {
  const result = spawnSync(cmd, cmdArgs, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return `${result.stdout || ''}${result.stderr || ''}`;
}

function findTool(names) {
  for (const name of names) {
    const which = spawnSync('bash', ['-lc', `command -v ${name}`], { encoding: 'utf8' });
    if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  }
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (home) {
    const buildTools = path.join(home, 'build-tools');
    if (fs.existsSync(buildTools)) {
      const versions = fs
        .readdirSync(buildTools)
        .filter((v) => fs.statSync(path.join(buildTools, v)).isDirectory())
        .sort()
        .reverse();
      for (const version of versions) {
        for (const name of names) {
          const candidate = path.join(buildTools, version, name);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  }
  return null;
}

function normalizeSha(value) {
  return String(value)
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '')
    .match(/.{1,2}/g)
    ?.join(':');
}

function readBadging(apk) {
  const aapt = findTool(['aapt2', 'aapt']);
  if (!aapt) throw new Error('aapt/aapt2 not found (install Android build-tools)');
  const out = run(aapt, ['dump', 'badging', apk]);
  const pkg = out.match(/package: name='([^']+)'/);
  const vc = out.match(/versionCode='([^']+)'/);
  const vn = out.match(/versionName='([^']+)'/);
  const native = [...out.matchAll(/native-code: '([^']+)'/g)].flatMap((m) =>
    m[1].split(/\s+/).filter(Boolean),
  );
  return {
    packageName: pkg?.[1] || null,
    versionCode: vc ? Number(vc[1]) : null,
    versionName: vn?.[1] || null,
    nativeCode: native,
    raw: out,
  };
}

function readCertSha256(apk) {
  const apksigner = findTool(['apksigner']);
  if (!apksigner) throw new Error('apksigner not found (install Android build-tools)');
  const out = run(apksigner, ['verify', '--print-certs', apk]);
  const match =
    out.match(/Signer\s+#1\s+certificate\s+SHA-256\s+digest:\s*([0-9a-fA-F:]+)/i) ||
    out.match(/SHA-256 digest:\s*([0-9a-fA-F:]+)/i);
  if (!match) throw new Error('Could not parse APK certificate SHA-256');
  return normalizeSha(match[1]);
}

function listZipEntries(apk) {
  const out = run('unzip', ['-Z1', apk]);
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

export function verifyPreviewApk(apkPath, options = {}) {
  const apk = path.resolve(apkPath);
  if (!fs.existsSync(apk)) throw new Error(`APK not found: ${apk}`);
  const expectedCode = options.versionCode ?? DEFAULTS.versionCode;
  const requireNative = options.requireNative ?? true;
  const badging = readBadging(apk);
  const certSha256 = readCertSha256(apk);
  const entries = listZipEntries(apk);
  const errors = [];

  if (badging.packageName !== DEFAULTS.packageName) {
    errors.push(`package ${badging.packageName} != ${DEFAULTS.packageName}`);
  }
  if (badging.versionName !== DEFAULTS.versionName) {
    errors.push(`versionName ${badging.versionName} != ${DEFAULTS.versionName}`);
  }
  if (badging.versionCode !== expectedCode) {
    errors.push(`versionCode ${badging.versionCode} != ${expectedCode}`);
  }
  if (certSha256 !== normalizeSha(DEFAULTS.certSha256)) {
    errors.push('certificate SHA-256 does not match historical Preview keystore');
  }
  if (requireNative) {
    const abiPrefix = `lib/${DEFAULTS.abi}/`;
    const hasStockfish = entries.some((e) => e === `${abiPrefix}libstockfish.so`);
    const hasVosk = entries.some((e) => e === `${abiPrefix}libvosk.so`);
    const hasFr = entries.some((e) => /assets\/.*vosk.*fr/i.test(e) || /assets\/vosk\/fr/i.test(e));
    const hasEn = entries.some((e) => /assets\/.*vosk.*en/i.test(e) || /assets\/vosk\/en/i.test(e));
    const hasBundle =
      entries.some((e) => e.includes('index.android.bundle')) ||
      entries.some((e) => /assets\/index\.android\./.test(e)) ||
      entries.some((e) => e.endsWith('.hbc'));
    if (badging.nativeCode.length && !badging.nativeCode.includes(DEFAULTS.abi)) {
      errors.push(`native-code missing ${DEFAULTS.abi}`);
    }
    if (!hasStockfish) errors.push('missing libstockfish.so (arm64-v8a)');
    if (!hasVosk) errors.push('missing libvosk.so (arm64-v8a)');
    if (!hasFr) errors.push('missing Vosk FR model asset');
    if (!hasEn) errors.push('missing Vosk EN model asset');
    if (!hasBundle) errors.push('missing embedded JS bundle');
  }

  const summary = {
    packageName: badging.packageName,
    versionName: badging.versionName,
    versionCode: badging.versionCode,
    certSha256,
    sizeBytes: fs.statSync(apk).size,
    ok: errors.length === 0,
    errors,
  };
  if (!summary.ok) {
    const err = new Error(`Preview APK verification failed: ${errors.join('; ')}`);
    err.summary = summary;
    throw err;
  }
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const summary = verifyPreviewApk(args.apk, {
      versionCode: args.versionCode,
      requireNative: args.requireNative,
    });
    console.log('[anychess preview] APK verification OK');
    console.log(
      JSON.stringify(
        {
          packageName: summary.packageName,
          versionName: summary.versionName,
          versionCode: summary.versionCode,
          certSha256: summary.certSha256,
          sizeBytes: summary.sizeBytes,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
