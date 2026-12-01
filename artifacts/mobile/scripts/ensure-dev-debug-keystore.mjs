/**
 * Restore the historical AnyChess Dev debug keystore (SHA-256 FA:C6:17…).
 *
 * Source of truth: the public Expo bare-minimum template
 * (`expo-template-bare-minimum` → `android/app/debug.keystore`).
 * This is not a private secret — it is the same certificate shipped with
 * Expo/RN debug builds and used by every compatible AnyChess Dev APK.
 *
 * Never prints private key material. Never commits the keystore.
 *
 * Usage:
 *   node scripts/ensure-dev-debug-keystore.mjs
 *   node scripts/ensure-dev-debug-keystore.mjs --install-android-app
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprintsMatch, normalizeSha256, sha256FromKeytoolOutput } from './verify-release-keystore.mjs';

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CERT_PATH = path.join(MOBILE_ROOT, 'signing', 'dev-debug-cert.json');
const SIGNING_DIR = path.join(MOBILE_ROOT, '.signing');
const LOCAL_COPY = path.join(SIGNING_DIR, 'dev-debug.keystore');
const HOME_DEBUG = path.join(os.homedir(), '.android', 'debug.keystore');
const ANDROID_APP_DEBUG = path.join(MOBILE_ROOT, 'android', 'app', 'debug.keystore');

/** Pinned template known to carry FA:C6:17… (verified 2026-12-01). */
const EXPO_TEMPLATE_SPEC = 'expo-template-bare-minimum@58.0.36';
const STORE_PASS = 'android';

export function loadDevDebugCertificate(text) {
  const cert = JSON.parse(text ?? fs.readFileSync(CERT_PATH, 'utf8'));
  if (normalizeSha256(cert.certSha256).length !== 64) {
    throw new Error('dev-debug-cert.json has no usable certSha256');
  }
  if (cert.package !== 'com.anychess.dev') {
    throw new Error('dev-debug-cert.json package must be com.anychess.dev');
  }
  return cert;
}

export function fingerprintOfKeystore(keystorePath) {
  if (!fs.existsSync(keystorePath)) return null;
  const result = spawnSync(
    'keytool',
    ['-list', '-v', '-keystore', keystorePath, '-storepass', STORE_PASS, '-alias', 'androiddebugkey'],
    { encoding: 'utf8' },
  );
  const out = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0) return null;
  return sha256FromKeytoolOutput(out);
}

function installCopy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  fs.copyFileSync(src, dest);
  fs.chmodSync(dest, 0o600);
}

function resolveMatchingSource(expectedSha256) {
  const candidates = [LOCAL_COPY, HOME_DEBUG, ANDROID_APP_DEBUG];
  for (const candidate of candidates) {
    const sha = fingerprintOfKeystore(candidate);
    if (fingerprintsMatch(sha, expectedSha256)) {
      return candidate;
    }
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anychess-dev-ks-src-'));
  const pack = spawnSync('npm', ['pack', EXPO_TEMPLATE_SPEC, '--pack-destination', tmp], {
    encoding: 'utf8',
  });
  if (pack.status !== 0) {
    throw new Error(`npm pack ${EXPO_TEMPLATE_SPEC} failed: ${pack.stderr || pack.stdout}`);
  }
  const tgz = fs.readdirSync(tmp).find((name) => name.endsWith('.tgz'));
  if (!tgz) throw new Error('npm pack produced no tarball');
  const extract = spawnSync('tar', ['-xzf', path.join(tmp, tgz), '-C', tmp], { encoding: 'utf8' });
  if (extract.status !== 0) throw new Error('tar extract of expo template failed');
  const candidate = path.join(tmp, 'package', 'android', 'app', 'debug.keystore');
  const sha = fingerprintOfKeystore(candidate);
  if (!fingerprintsMatch(sha, expectedSha256)) {
    throw new Error(
      `expo template keystore SHA-256 mismatch (got ${sha}, expected ${expectedSha256})`,
    );
  }
  return candidate;
}

export function ensureDevDebugKeystore(options = {}) {
  const cert = loadDevDebugCertificate();
  const expected = cert.certSha256;
  const source = resolveMatchingSource(expected);
  installCopy(source, LOCAL_COPY);
  installCopy(source, HOME_DEBUG);
  if (options.installAndroidApp || process.argv.includes('--install-android-app')) {
    if (!fs.existsSync(path.dirname(ANDROID_APP_DEBUG))) {
      throw new Error(
        'android/app is missing — run expo prebuild first, then re-run with --install-android-app',
      );
    }
    installCopy(source, ANDROID_APP_DEBUG);
  }
  const verified = fingerprintOfKeystore(LOCAL_COPY);
  if (!fingerprintsMatch(verified, expected)) {
    throw new Error('installed Dev debug keystore failed fingerprint check');
  }
  return {
    expectedSha256: expected,
    actualSha256: verified,
    localCopy: LOCAL_COPY,
    homeCopy: HOME_DEBUG,
    source,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const result = ensureDevDebugKeystore({
      installAndroidApp: process.argv.includes('--install-android-app'),
    });
    console.log(
      `[anychess] Dev debug keystore ready SHA-256 ${result.actualSha256} → ${result.localCopy}`,
    );
  } catch (error) {
    console.error(`[anychess] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
