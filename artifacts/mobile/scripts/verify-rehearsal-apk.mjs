#!/usr/bin/env node
/**
 * Consistency gate for Storage Rehearsal APKs before Pixel publication.
 * Inspects the binary itself: package, versionCode, cert, native/JS git SHA,
 * packed Hermes hash, and required bundle strings. Never prints secrets.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EXPECTED_CERT = require('../signing/rehearsal-release-cert.json');

export const REHEARSAL_DEFAULTS = {
  packageName: 'com.anychess.storage.rehearsal',
  versionName: '0.0.9',
  versionCode: 11,
  abi: 'arm64-v8a',
  certSha256: EXPECTED_CERT.certSha256,
  requiredBundleStrings: [
    'exportLiveLibrary',
    'listDeletedPage',
    'libraryCounts',
    'library_page_required|sqlite_handle_expired',
    'personal-backup-file-share',
    'create_artifact_integrity',
    'Barrière durable',
    'Détail récupération',
    'Aucune conservation ni restauration',
    'versionCode natif',
  ],
};

function bundleHasNeedle(bundleBuf, needle) {
  // ASCII survives as UTF-8. Hermes stores accented JS strings as UTF-16LE.
  return (
    bundleBuf.includes(Buffer.from(needle)) ||
    bundleBuf.includes(Buffer.from(needle, 'utf16le'))
  );
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { encoding: options.encoding ?? 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFail) {
    throw new Error(`${cmd} failed: ${String(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout;
}

function unzipText(apk, entry) {
  const result = spawnSync('unzip', ['-p', apk, entry], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) return null;
  const text = String(result.stdout || '').trim();
  return text || null;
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

export function normalizeCertSha(value) {
  return String(value)
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '')
    .match(/.{1,2}/g)
    ?.join(':');
}

export function normalizeFileSha256(value) {
  return String(value).trim().toLowerCase().replace(/[^0-9a-f]/g, '');
}

function parseArgs(argv) {
  const args = {
    apk: null,
    versionCode: REHEARSAL_DEFAULTS.versionCode,
    expectedGitSha: null,
    expectedSha256: null,
    abi: REHEARSAL_DEFAULTS.abi,
    requireBundleFix: true,
    allowDebuggable: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--version-code') args.versionCode = Number(argv[++i]);
    else if (a === '--expected-git-sha') args.expectedGitSha = String(argv[++i] || '').trim().toLowerCase();
    else if (a === '--expected-sha256') args.expectedSha256 = normalizeFileSha256(argv[++i] || '');
    else if (a === '--abi') args.abi = String(argv[++i] || '').trim();
    else if (a === '--skip-bundle-fix') args.requireBundleFix = false;
    else if (a === '--allow-debuggable') args.allowDebuggable = true;
    else if (a.startsWith('-')) throw new Error(`Unknown flag: ${a}`);
    else if (!args.apk) args.apk = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
  if (!args.apk) throw new Error('APK path required');
  if (!Number.isInteger(args.versionCode) || args.versionCode < 1) {
    throw new Error('Invalid --version-code');
  }
  if (args.expectedGitSha && !/^[0-9a-f]{40}$/.test(args.expectedGitSha)) {
    throw new Error('Invalid --expected-git-sha');
  }
  return args;
}

export function evaluateRehearsalApkFacts(facts, options = {}) {
  const expectedCode = options.versionCode ?? REHEARSAL_DEFAULTS.versionCode;
  const expectedGitSha = options.expectedGitSha
    ? String(options.expectedGitSha).trim().toLowerCase()
    : null;
  const expectedFileSha = options.expectedSha256
    ? normalizeFileSha256(options.expectedSha256)
    : null;
  const expectedAbi = options.abi ?? REHEARSAL_DEFAULTS.abi;
  const requireBundleFix = options.requireBundleFix ?? true;
  const errors = [];

  if (facts.packageName !== REHEARSAL_DEFAULTS.packageName) {
    errors.push(`package ${facts.packageName} != ${REHEARSAL_DEFAULTS.packageName}`);
  }
  if (facts.versionName !== REHEARSAL_DEFAULTS.versionName) {
    errors.push(`versionName ${facts.versionName} != ${REHEARSAL_DEFAULTS.versionName}`);
  }
  if (facts.versionCode !== expectedCode) {
    errors.push(`versionCode ${facts.versionCode} != ${expectedCode}`);
  }
  if (normalizeCertSha(facts.certSha256) !== normalizeCertSha(REHEARSAL_DEFAULTS.certSha256)) {
    errors.push('certificate SHA-256 does not match rehearsal keystore');
  }
  if (facts.debuggable && !(options.allowDebuggable ?? false)) {
    errors.push('APK is debuggable');
  }
  if (facts.allowBackup !== false) errors.push('allowBackup is not false');
  if (facts.updatesEnabled !== false) errors.push('expo.modules.updates.ENABLED is not false');
  const nativeCode = facts.nativeCode || [];
  if (!nativeCode.includes(expectedAbi) || nativeCode.length !== 1) {
    errors.push(`native-code ${nativeCode.join(',') || '(none)'} != ${expectedAbi} only`);
  }
  if (expectedFileSha && facts.fileSha256 !== expectedFileSha) {
    errors.push('APK file SHA-256 does not match expected digest');
  }

  const nativeGit = facts.nativeGitSha ? String(facts.nativeGitSha).trim().toLowerCase() : null;
  const configGit = facts.configGitSha ? String(facts.configGitSha).trim().toLowerCase() : null;
  if (!nativeGit) errors.push('assets/anychess-git-sha.txt missing');
  if (!configGit) errors.push('assets/app.config extra.gitSha missing');
  if (nativeGit && configGit && nativeGit !== configGit) {
    errors.push(`native gitSha ${nativeGit} != app.config gitSha ${configGit}`);
  }
  if (expectedGitSha) {
    if (nativeGit && nativeGit !== expectedGitSha) {
      errors.push(`native gitSha ${nativeGit} != expected ${expectedGitSha}`);
    }
    if (configGit && configGit !== expectedGitSha) {
      errors.push(`app.config gitSha ${configGit} != expected ${expectedGitSha}`);
    }
  }
  if (facts.configVersionCode !== expectedCode) {
    errors.push(`app.config versionCode ${facts.configVersionCode} != ${expectedCode}`);
  }
  if (facts.configUpdatesEnabled !== false) {
    errors.push('app.config updates.enabled is not false');
  }

  const packed = facts.packedBundleSha256
    ? normalizeFileSha256(facts.packedBundleSha256)
    : null;
  const assetHash = facts.bundleShaAsset ? normalizeFileSha256(facts.bundleShaAsset) : null;
  if (!packed) errors.push('assets/index.android.bundle missing');
  if (!assetHash) errors.push('assets/anychess-js-bundle-sha256.txt missing');
  if (packed && assetHash && packed !== assetHash) {
    errors.push(`packed JS bundle sha256 ${packed} != asset ${assetHash}`);
  }

  if (requireBundleFix) {
    const missing = (REHEARSAL_DEFAULTS.requiredBundleStrings || []).filter(
      (needle) => !(facts.bundleStrings || []).includes(needle),
    );
    if (missing.length) {
      errors.push(`Hermes bundle missing required strings: ${missing.join(', ')}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    packageName: facts.packageName,
    versionCode: facts.versionCode,
    nativeGitSha: nativeGit,
    configGitSha: configGit,
    packedBundleSha256: packed,
    fileSha256: facts.fileSha256,
  };
}

export function inspectRehearsalApk(apkPath) {
  const aapt = findTool(['aapt']);
  const apksigner = findTool(['apksigner']);
  if (!aapt) throw new Error('aapt not found');
  if (!apksigner) throw new Error('apksigner not found');

  const badging = String(run(aapt, ['dump', 'badging', apkPath]));
  const pkg = badging.match(/package: name='([^']+)'/);
  const vc = badging.match(/versionCode='([^']+)'/);
  const vn = badging.match(/versionName='([^']+)'/);
  const native = [...badging.matchAll(/native-code: '([^']+)'/g)].flatMap((m) =>
    m[1].split(/\s+/).filter(Boolean),
  );
  const xml = String(run(aapt, ['dump', 'xmltree', apkPath, 'AndroidManifest.xml']));
  const certOut = String(run(apksigner, ['verify', '--print-certs', apkPath]));
  const certMatch =
    certOut.match(/Signer\s+#1\s+certificate\s+SHA-256\s+digest:\s*([0-9a-fA-F:]+)/i) ||
    certOut.match(/SHA-256 digest:\s*([0-9a-fA-F:]+)/i);
  if (!certMatch) throw new Error('Could not parse APK certificate SHA-256');

  const fileSha256 = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
  const nativeGitSha = unzipText(apkPath, 'assets/anychess-git-sha.txt');
  const bundleShaAsset = unzipText(apkPath, 'assets/anychess-js-bundle-sha256.txt');
  const appConfigRaw = unzipText(apkPath, 'assets/app.config');
  const appConfig = appConfigRaw ? JSON.parse(appConfigRaw) : {};
  const bundle = spawnSync('unzip', ['-p', apkPath, 'assets/index.android.bundle'], {
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (bundle.status !== 0) throw new Error('unzip index.android.bundle failed');
  const bundleBuf = Buffer.isBuffer(bundle.stdout) ? bundle.stdout : Buffer.from(bundle.stdout || '');
  const packedBundleSha256 = crypto.createHash('sha256').update(bundleBuf).digest('hex');
  const bundleStrings = REHEARSAL_DEFAULTS.requiredBundleStrings.filter((needle) =>
    bundleHasNeedle(bundleBuf, needle),
  );

  const enabledBlock = xml.match(
    /expo\.modules\.updates\.ENABLED[\s\S]{0,180}android:value[^\n]*/,
  );
  const updatesEnabled = enabledBlock
    ? !/0x0|false/i.test(enabledBlock[0])
    : null;

  return {
    packageName: pkg?.[1] || null,
    versionCode: vc ? Number(vc[1]) : null,
    versionName: vn?.[1] || null,
    nativeCode: native,
    certSha256: normalizeCertSha(certMatch[1]),
    debuggable: /application-debuggable/.test(badging) || /android:debuggable[^\n]*0xffffffff/.test(xml),
    allowBackup: /android:allowBackup[^\n]*0xffffffff/.test(xml)
      ? true
      : /android:allowBackup[^\n]*0x0/.test(xml)
        ? false
        : null,
    updatesEnabled,
    fileSha256,
    nativeGitSha,
    configGitSha: appConfig?.extra?.gitSha != null ? String(appConfig.extra.gitSha) : null,
    configVersionCode:
      typeof appConfig?.android?.versionCode === 'number' ? appConfig.android.versionCode : null,
    configUpdatesEnabled: appConfig?.updates?.enabled === true,
    packedBundleSha256,
    bundleShaAsset,
    bundleStrings,
  };
}

export function verifyRehearsalApk(apkPath, options = {}) {
  const facts = inspectRehearsalApk(apkPath);
  return evaluateRehearsalApkFacts(facts, options);
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const summary = verifyRehearsalApk(args.apk, args);
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) {
      console.error(`[anychess] rehearsal APK consistency FAILED: ${summary.errors.join('; ')}`);
      process.exit(1);
    }
    console.log('[anychess] rehearsal APK consistency OK');
  } catch (error) {
    console.error(`[anychess] rehearsal APK consistency error: ${error.message || error}`);
    process.exit(1);
  }
}
