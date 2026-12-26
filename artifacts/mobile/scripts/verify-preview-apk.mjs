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
const EXPECTED = require('../signing/next-preview-release-cert.json');

export const DEFAULTS = {
  packageName: 'com.anychess.next.preview',
  versionName: '0.1.0',
  versionCode: 2,
  abi: 'arm64-v8a',
  certSha256: EXPECTED.certSha256,
  stockfishPath: 'lib/arm64-v8a/libstockfish.so',
  voskLibPath: 'lib/arm64-v8a/libvosk.so',
  voskFrAsset: 'assets/vosk/fr.model.zip',
  voskEnAsset: 'assets/vosk/en.model.zip',
};

function parseArgs(argv) {
  const args = {
    apk: null,
    versionCode: DEFAULTS.versionCode,
    requireNative: true,
    expectedSha256: null,
    expectedGitSha: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--version-code') {
      args.versionCode = Number(argv[++i]);
    } else if (a === '--require-native') {
      args.requireNative = true;
    } else if (a === '--skip-native') {
      args.requireNative = false;
    } else if (a === '--expected-sha256') {
      args.expectedSha256 = String(argv[++i] || '').trim().toLowerCase();
    } else if (a === '--expected-git-sha') {
      args.expectedGitSha = String(argv[++i] || '').trim().toLowerCase();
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
  if (args.expectedGitSha && !/^[0-9a-f]{40}$/.test(args.expectedGitSha)) {
    throw new Error('Invalid --expected-git-sha (want 40 hex chars)');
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
    const direct = spawnSync('which', [name], { encoding: 'utf8' });
    if (direct.status === 0 && direct.stdout.trim()) return direct.stdout.trim();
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

export function normalizeSha(value) {
  return String(value)
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '')
    .match(/.{1,2}/g)
    ?.join(':');
}

export function normalizeFileSha256(value) {
  return String(value).trim().toLowerCase().replace(/[^0-9a-f]/g, '');
}

function defaultReadBadging(apk) {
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
  };
}

function defaultReadCertSha256(apk) {
  const apksigner = findTool(['apksigner']);
  if (!apksigner) throw new Error('apksigner not found (install Android build-tools)');
  const out = run(apksigner, ['verify', '--print-certs', apk]);
  const match =
    out.match(/Signer\s+#1\s+certificate\s+SHA-256\s+digest:\s*([0-9a-fA-F:]+)/i) ||
    out.match(/SHA-256 digest:\s*([0-9a-fA-F:]+)/i);
  if (!match) throw new Error('Could not parse APK certificate SHA-256');
  return normalizeSha(match[1]);
}

function defaultListZipEntries(apk) {
  const out = run('unzip', ['-Z1', apk]);
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

function defaultFileSha256(apk) {
  const out = run('sha256sum', [apk]).trim();
  return normalizeFileSha256(out.split(/\s+/)[0] || '');
}

function defaultReadZipEntry(apk, entry) {
  const result = spawnSync('unzip', ['-p', apk, entry], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`unzip -p failed for ${entry}: ${(result.stderr || Buffer.alloc(0)).toString('utf8').trim()}`);
  }
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout || '');
}

/**
 * Read provenance gitSha from the APK. Prefer the dedicated asset written at prebuild,
 * then expo-constants `assets/app.config` JSON. Never prints secrets.
 */
export function extractEmbeddedGitSha(apkPath, deps = {}) {
  const listZipEntries = deps.listZipEntries || defaultListZipEntries;
  const readZipEntry = deps.readZipEntry || defaultReadZipEntry;
  const entries = listZipEntries(apkPath);

  const shaAsset = entries.find(
    (e) => e === 'assets/anychess-git-sha.txt' || e.endsWith('/anychess-git-sha.txt'),
  );
  if (shaAsset) {
    const text = readZipEntry(apkPath, shaAsset).toString('utf8').trim();
    return { source: shaAsset, gitSha: text || null };
  }

  const configEntry = entries.find((e) => e === 'assets/app.config' || e.endsWith('/app.config'));
  if (configEntry) {
    try {
      const json = JSON.parse(readZipEntry(apkPath, configEntry).toString('utf8'));
      const gitSha = json?.extra?.gitSha != null ? String(json.extra.gitSha) : null;
      return { source: configEntry, gitSha };
    } catch (error) {
      return { source: configEntry, gitSha: null, parseError: String(error.message || error) };
    }
  }

  return { source: null, gitSha: null };
}

/** Pure evaluation over already-collected APK facts (unit-testable). */
export function evaluatePreviewApkFacts(facts, options = {}) {
  const expectedCode = options.versionCode ?? DEFAULTS.versionCode;
  const requireNative = options.requireNative ?? true;
  const expectedFileSha = options.expectedSha256
    ? normalizeFileSha256(options.expectedSha256)
    : null;
  const expectedGitSha = options.expectedGitSha
    ? String(options.expectedGitSha).trim().toLowerCase()
    : null;
  const errors = [];

  if (facts.packageName !== DEFAULTS.packageName) {
    errors.push(`package ${facts.packageName} != ${DEFAULTS.packageName}`);
  }
  if (facts.versionName !== DEFAULTS.versionName) {
    errors.push(`versionName ${facts.versionName} != ${DEFAULTS.versionName}`);
  }
  if (facts.versionCode !== expectedCode) {
    errors.push(`versionCode ${facts.versionCode} != ${expectedCode}`);
  }
  if (normalizeSha(facts.certSha256) !== normalizeSha(DEFAULTS.certSha256)) {
    errors.push('certificate SHA-256 does not match the dedicated Preview 0.1.0 keystore');
  }
  if (expectedFileSha) {
    if (!facts.fileSha256 || facts.fileSha256 !== expectedFileSha) {
      errors.push('APK file SHA-256 does not match expected provenance digest');
    }
  }
  if (expectedGitSha) {
    const embedded = facts.embeddedGitSha != null ? String(facts.embeddedGitSha).trim().toLowerCase() : null;
    if (!embedded) {
      errors.push(`embedded gitSha missing (expected app commit ${expectedGitSha})`);
    } else if (embedded !== expectedGitSha) {
      errors.push(
        `embedded gitSha ${embedded} != expected app commit ${expectedGitSha}` +
          (facts.embeddedGitShaSource ? ` (from ${facts.embeddedGitShaSource})` : ''),
      );
    }
  }
  if (requireNative) {
    const entries = facts.entries || [];
    const nativeCode = facts.nativeCode || [];
    if (nativeCode.length && !nativeCode.includes(DEFAULTS.abi)) {
      errors.push(`native-code missing ${DEFAULTS.abi}`);
    }
    if (!entries.includes(DEFAULTS.stockfishPath)) {
      errors.push(`missing ${DEFAULTS.stockfishPath}`);
    }
    if (!entries.includes(DEFAULTS.voskLibPath)) {
      errors.push(`missing ${DEFAULTS.voskLibPath}`);
    }
    if (!entries.includes(DEFAULTS.voskFrAsset)) {
      errors.push(`missing ${DEFAULTS.voskFrAsset}`);
    }
    if (!entries.includes(DEFAULTS.voskEnAsset)) {
      errors.push(`missing ${DEFAULTS.voskEnAsset}`);
    }
    const hasBundle =
      entries.some((e) => e.includes('index.android.bundle')) ||
      entries.some((e) => /assets\/index\.android\./.test(e)) ||
      entries.some((e) => e.endsWith('.hbc'));
    if (!hasBundle) errors.push('missing embedded JS bundle');
  }

  return {
    packageName: facts.packageName,
    versionName: facts.versionName,
    versionCode: facts.versionCode,
    certSha256: normalizeSha(facts.certSha256),
    fileSha256: facts.fileSha256 || null,
    sizeBytes: facts.sizeBytes ?? null,
    embeddedGitSha: facts.embeddedGitSha || null,
    embeddedGitShaSource: facts.embeddedGitShaSource || null,
    ok: errors.length === 0,
    errors,
  };
}

export function verifyPreviewApk(apkPath, options = {}, deps = {}) {
  const apk = path.resolve(apkPath);
  const readBadging = deps.readBadging || defaultReadBadging;
  const readCertSha256 = deps.readCertSha256 || defaultReadCertSha256;
  const listZipEntries = deps.listZipEntries || defaultListZipEntries;
  const fileSha256Fn = deps.fileSha256 || defaultFileSha256;
  const extractGitSha = deps.extractEmbeddedGitSha || extractEmbeddedGitSha;
  const exists = deps.exists || ((p) => fs.existsSync(p));
  const statSize = deps.statSize || ((p) => fs.statSync(p).size);

  if (!exists(apk)) throw new Error(`APK not found: ${apk}`);
  const badging = readBadging(apk);
  const embedded = options.expectedGitSha
    ? extractGitSha(apk, { listZipEntries, readZipEntry: deps.readZipEntry })
    : { source: null, gitSha: null };
  const summary = evaluatePreviewApkFacts(
    {
      packageName: badging.packageName,
      versionName: badging.versionName,
      versionCode: badging.versionCode,
      nativeCode: badging.nativeCode,
      certSha256: readCertSha256(apk),
      entries: listZipEntries(apk),
      fileSha256: fileSha256Fn(apk),
      sizeBytes: statSize(apk),
      embeddedGitSha: embedded.gitSha,
      embeddedGitShaSource: embedded.source,
    },
    options,
  );
  if (!summary.ok) {
    const err = new Error(`Preview APK verification failed: ${summary.errors.join('; ')}`);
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
      expectedSha256: args.expectedSha256,
      expectedGitSha: args.expectedGitSha,
    });
    console.log('[anychess preview] APK verification OK');
    console.log(
      JSON.stringify(
        {
          packageName: summary.packageName,
          versionName: summary.versionName,
          versionCode: summary.versionCode,
          certSha256: summary.certSha256,
          fileSha256: summary.fileSha256,
          sizeBytes: summary.sizeBytes,
          embeddedGitSha: summary.embeddedGitSha,
          embeddedGitShaSource: summary.embeddedGitShaSource,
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
