#!/usr/bin/env node
/**
 * Consistency gate for the experimental SQLite Essai APK.
 * Inspects package isolation, merged manifest, signature, backup rules,
 * git provenance, and the exclusive JS bundle. Never prints secrets.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EXPECTED_CERT = require('../signing/sqlitepreview-release-cert.json');

export const SQLITEPREVIEW_DEFAULTS = {
  packageName: 'com.anychess.sqlitepreview',
  versionName: '0.0.9',
  versionCode: 2,
  abi: 'arm64-v8a',
  label: 'AnyChess SQLite Essai',
  scheme: 'anychesssqlitepreview',
  certSha256: EXPECTED_CERT.certSha256,
  requiredBundleStrings: [
    'com.anychess.sqlitepreview',
    'AnyChess SQLite Essai',
    'sqlitepreview-guest.db',
    'native_blank_v1',
    'creation.intent.json',
    'space.validated.json',
    "La base n’est ni recréée ni remplacée par l’ancien stockage.",
  ],
  forbiddenBundleStrings: [
    'expo-router/entry',
    'zqfxnzwtptepulmgpxhb',
    'com.anychess.preview',
  ],
  residualBundleStrings: [
    'bindPreviewPublishedLibrary',
    'sparkly-paprenjak-65f499.netlify.app',
    'com.anychess.storage.rehearsal',
    'com.anychess.storagelab',
    '@react-native-async-storage/async-storage',
  ],
  forbiddenCertSha256: [
    'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C',
    'F2:64:A3:FE:D2:0A:8E:43:0A:DD:2D:0A:49:2B:6E:75:F2:A9:27:27:B4:59:66:36:66:C1:60:CD:D4:FF:CC:80',
  ],
};

function bundleHasNeedle(bundleBuf, needle) {
  return (
    bundleBuf.includes(Buffer.from(needle)) ||
    bundleBuf.includes(Buffer.from(needle, 'utf16le'))
  );
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    encoding: options.encoding ?? 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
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
    versionCode: SQLITEPREVIEW_DEFAULTS.versionCode,
    expectedGitSha: null,
    expectedSha256: null,
    abi: SQLITEPREVIEW_DEFAULTS.abi,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--version-code') args.versionCode = Number(argv[++i]);
    else if (a === '--expected-git-sha') args.expectedGitSha = String(argv[++i] || '').trim().toLowerCase();
    else if (a === '--expected-sha256') args.expectedSha256 = normalizeFileSha256(argv[++i] || '');
    else if (a === '--abi') args.abi = String(argv[++i] || '').trim();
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

export function evaluateSqlitePreviewApkFacts(facts, options = {}) {
  const expectedCode = options.versionCode ?? SQLITEPREVIEW_DEFAULTS.versionCode;
  const expectedGitSha = options.expectedGitSha
    ? String(options.expectedGitSha).trim().toLowerCase()
    : null;
  const expectedFileSha = options.expectedSha256
    ? normalizeFileSha256(options.expectedSha256)
    : null;
  const expectedAbi = options.abi ?? SQLITEPREVIEW_DEFAULTS.abi;
  const errors = [];

  if (facts.packageName !== SQLITEPREVIEW_DEFAULTS.packageName) {
    errors.push(`package ${facts.packageName} != ${SQLITEPREVIEW_DEFAULTS.packageName}`);
  }
  if (facts.versionName !== SQLITEPREVIEW_DEFAULTS.versionName) {
    errors.push(`versionName ${facts.versionName} != ${SQLITEPREVIEW_DEFAULTS.versionName}`);
  }
  if (facts.versionCode !== expectedCode) {
    errors.push(`versionCode ${facts.versionCode} != ${expectedCode}`);
  }
  if (facts.label && facts.label !== SQLITEPREVIEW_DEFAULTS.label) {
    errors.push(`label ${facts.label} != ${SQLITEPREVIEW_DEFAULTS.label}`);
  }
  const schemes = facts.schemes || (facts.scheme ? [facts.scheme] : []);
  if (!schemes.includes(SQLITEPREVIEW_DEFAULTS.scheme)) {
    errors.push(`scheme ${SQLITEPREVIEW_DEFAULTS.scheme} missing`);
  }
  for (const foreign of ['anychesspreview', 'anychessstoragelab', 'anychessstoragerehearsal', 'anychessdev']) {
    if (schemes.includes(foreign)) errors.push(`foreign scheme ${foreign}`);
  }
  const cert = normalizeCertSha(facts.certSha256);
  if (cert !== normalizeCertSha(SQLITEPREVIEW_DEFAULTS.certSha256)) {
    errors.push('certificate SHA-256 does not match sqlitepreview keystore');
  }
  for (const foreign of SQLITEPREVIEW_DEFAULTS.forbiddenCertSha256) {
    if (cert === normalizeCertSha(foreign)) {
      errors.push('certificate matches a historical AnyChess key');
    }
  }
  if (facts.debuggable) errors.push('APK is debuggable');
  if (facts.allowBackup !== false) errors.push('allowBackup is not false');
  if (facts.fullBackupContent !== false) errors.push('fullBackupContent is not false');
  if (!facts.dataExtractionRules) errors.push('dataExtractionRules missing');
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
  if (facts.configPackage && facts.configPackage !== SQLITEPREVIEW_DEFAULTS.packageName) {
    errors.push(`app.config package ${facts.configPackage} != ${SQLITEPREVIEW_DEFAULTS.packageName}`);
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

  const missing = (SQLITEPREVIEW_DEFAULTS.requiredBundleStrings || []).filter(
    (needle) => !(facts.bundleStrings || []).includes(needle),
  );
  if (missing.length) {
    errors.push(`Hermes bundle missing required strings: ${missing.join(', ')}`);
  }
  const leaked = (facts.forbiddenBundleHits || []).filter(Boolean);
  if (leaked.length) {
    errors.push(`Hermes bundle contains forbidden strings: ${leaked.join(', ')}`);
  }
  if (facts.extractionExcludesComplete !== true) {
    errors.push('data extraction rules do not exclude every storage domain');
  }

  return {
    ok: errors.length === 0,
    errors,
    packageName: facts.packageName,
    versionCode: facts.versionCode,
    certSha256: cert,
    nativeGitSha: nativeGit,
    configGitSha: configGit,
    packedBundleSha256: packed,
    fileSha256: facts.fileSha256,
    allowBackup: facts.allowBackup,
    dataExtractionRules: facts.dataExtractionRules,
    residualBundleStrings: facts.residualBundleHits || [],
  };
}

export function inspectSqlitePreviewApk(apkPath) {
  const aapt = findTool(['aapt']);
  const apksigner = findTool(['apksigner']);
  if (!aapt) throw new Error('aapt not found');
  if (!apksigner) throw new Error('apksigner not found');

  const badging = String(run(aapt, ['dump', 'badging', apkPath]));
  const pkg = badging.match(/package: name='([^']+)'/);
  const vc = badging.match(/versionCode='([^']+)'/);
  const vn = badging.match(/versionName='([^']+)'/);
  const label = badging.match(/application-label:'([^']+)'/);
  const native = [...badging.matchAll(/native-code: '([^']+)'/g)].flatMap((m) =>
    m[1].split(/\s+/).filter(Boolean),
  );
  const xml = String(run(aapt, ['dump', 'xmltree', apkPath, 'AndroidManifest.xml']));
  const schemes = [...xml.matchAll(/android:scheme\([^)]*\)="([^"]+)"/g)].map((m) => m[1]);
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
  const bundleStrings = SQLITEPREVIEW_DEFAULTS.requiredBundleStrings.filter((needle) =>
    bundleHasNeedle(bundleBuf, needle),
  );
  const forbiddenBundleHits = SQLITEPREVIEW_DEFAULTS.forbiddenBundleStrings.filter((needle) =>
    bundleHasNeedle(bundleBuf, needle),
  );
  const residualBundleHits = SQLITEPREVIEW_DEFAULTS.residualBundleStrings.filter((needle) =>
    bundleHasNeedle(bundleBuf, needle),
  );

  const resources = String(run(aapt, ['dump', '--values', 'resources', apkPath]));
  const extractionPath = resources.match(
    /xml\/anychess_sqlitepreview_data_extraction:[\s\S]{0,180}\(string8\) "([^"]+)"/,
  )?.[1];
  const extraction = extractionPath
    ? String(run(aapt, ['dump', 'xmltree', apkPath, extractionPath]))
    : '';
  const extractionExcludesComplete = ['root', 'file', 'database', 'sharedpref', 'external'].every(
    (domain) =>
      extraction.includes(`domain="${domain}"`) &&
      extraction.includes('cloud-backup') &&
      extraction.includes('device-transfer'),
  );

  const enabledBlock = xml.match(
    /expo\.modules\.updates\.ENABLED[\s\S]{0,180}android:value[^\n]*/,
  );
  const updatesEnabled = enabledBlock ? !/0x0|false/i.test(enabledBlock[0]) : null;
  const rulesMatch = xml.match(/android:dataExtractionRules[^\n]*@([^\s]+)|dataExtractionRules[^\n]*/);

  return {
    packageName: pkg?.[1] || null,
    versionCode: vc ? Number(vc[1]) : null,
    versionName: vn?.[1] || null,
    label: label?.[1] || null,
    scheme: schemes.includes(SQLITEPREVIEW_DEFAULTS.scheme) ? SQLITEPREVIEW_DEFAULTS.scheme : schemes[0] || null,
    schemes,
    nativeCode: native,
    certSha256: normalizeCertSha(certMatch[1]),
    debuggable: /application-debuggable/.test(badging) || /android:debuggable[^\n]*0xffffffff/.test(xml),
    allowBackup: /android:allowBackup[^\n]*0xffffffff/.test(xml)
      ? true
      : /android:allowBackup[^\n]*0x0/.test(xml)
        ? false
        : null,
    fullBackupContent: /android:fullBackupContent[^\n]*0xffffffff/.test(xml)
      ? true
      : /android:fullBackupContent[^\n]*0x0|android:fullBackupContent[^\n]*false/.test(xml)
        ? false
        : null,
    dataExtractionRules: /dataExtractionRules/.test(xml) ? rulesMatch?.[0] || 'present' : null,
    extractionExcludesComplete,
    updatesEnabled,
    fileSha256,
    nativeGitSha,
    configGitSha: appConfig?.extra?.gitSha != null ? String(appConfig.extra.gitSha) : null,
    configVersionCode:
      typeof appConfig?.android?.versionCode === 'number' ? appConfig.android.versionCode : null,
    configPackage: appConfig?.android?.package ? String(appConfig.android.package) : null,
    configUpdatesEnabled: appConfig?.updates?.enabled === true,
    packedBundleSha256,
    bundleShaAsset,
    bundleStrings,
    forbiddenBundleHits,
    residualBundleHits,
    manifestXml: xml,
  };
}

export function verifySqlitePreviewApk(apkPath, options = {}) {
  const facts = inspectSqlitePreviewApk(apkPath);
  return { ...evaluateSqlitePreviewApkFacts(facts, options), facts };
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const summary = verifySqlitePreviewApk(args.apk, args);
    const printable = { ...summary };
    delete printable.facts;
    console.log(JSON.stringify(printable, null, 2));
    if (!summary.ok) {
      console.error(`[anychess] sqlitepreview APK consistency FAILED: ${summary.errors.join('; ')}`);
      process.exit(1);
    }
    console.log('[anychess] sqlitepreview APK consistency OK');
  } catch (error) {
    console.error(`[anychess] sqlitepreview APK consistency error: ${error.message || error}`);
    process.exit(1);
  }
}
