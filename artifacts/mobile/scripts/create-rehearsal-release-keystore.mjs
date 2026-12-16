/**
 * Create the product-rehearsal release keystore once (gitignored).
 * Stable fingerprint enables in-place rehearsal updates without uninstall.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIGNING_DIR = path.join(MOBILE_ROOT, '.signing');
const STORE_PATH = path.join(SIGNING_DIR, 'rehearsal-release.keystore');
const ENV_PATH = path.join(SIGNING_DIR, 'rehearsal-release.env');
const CERT_PATH = path.join(MOBILE_ROOT, 'signing', 'rehearsal-release-cert.json');
const ALIAS = 'anychess-rehearsal';

function randomSecret() {
  return crypto.randomBytes(24).toString('base64url');
}

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function listSha256(storeFile, storePassword, keyAlias) {
  const result = spawnSync(
    'keytool',
    ['-list', '-v', '-keystore', storeFile, '-storepass', storePassword, '-alias', keyAlias],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error('keytool could not read the rehearsal keystore');
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const m = text.match(/SHA256:\s*([0-9A-Fa-f:]+)/);
  if (!m) throw new Error('keytool printed no SHA-256 fingerprint');
  return m[1].toUpperCase();
}

function readEnv() {
  if (!fs.existsSync(ENV_PATH)) return null;
  const map = new Map();
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match) map.set(match[1], match[2]);
  }
  return {
    storeFile: map.get('ANYCHESS_REHEARSAL_STORE_FILE'),
    storePassword: map.get('ANYCHESS_REHEARSAL_STORE_PASSWORD'),
    keyAlias: map.get('ANYCHESS_REHEARSAL_KEY_ALIAS') ?? ALIAS,
    keyPassword: map.get('ANYCHESS_REHEARSAL_KEY_PASSWORD'),
  };
}

function writeEnv(storePassword, keyPassword) {
  writePrivate(
    ENV_PATH,
    [
      `ANYCHESS_REHEARSAL_STORE_FILE=.signing/rehearsal-release.keystore`,
      `ANYCHESS_REHEARSAL_STORE_PASSWORD=${storePassword}`,
      `ANYCHESS_REHEARSAL_KEY_ALIAS=${ALIAS}`,
      `ANYCHESS_REHEARSAL_KEY_PASSWORD=${keyPassword}`,
      '',
    ].join('\n'),
  );
}

function writeCert(sha256) {
  fs.mkdirSync(path.dirname(CERT_PATH), { recursive: true });
  fs.writeFileSync(
    CERT_PATH,
    `${JSON.stringify(
      {
        package: 'com.anychess.storage.rehearsal',
        alias: ALIAS,
        certSha256: sha256,
        purpose: 'AnyChess Storage Rehearsal release. Public certificate only.',
      },
      null,
      2,
    )}\n`,
  );
}

const existing = readEnv();
if (fs.existsSync(STORE_PATH) && existing?.storePassword && existing?.keyPassword) {
  const sha = listSha256(STORE_PATH, existing.storePassword, existing.keyAlias);
  writeCert(sha);
  console.log(`[anychess] rehearsal keystore kept SHA-256 ${sha}`);
  process.exit(0);
}

// PKCS12 (Java 9+ keytool default) requires store and key passwords to match
// for Android Gradle signing; mismatched passwords fail at packageRelease.
const storePassword = randomSecret();
const keyPassword = storePassword;
fs.mkdirSync(SIGNING_DIR, { recursive: true, mode: 0o700 });
const created = spawnSync(
  'keytool',
  [
    '-genkeypair',
    '-v',
    '-storetype',
    'PKCS12',
    '-keystore',
    STORE_PATH,
    '-storepass',
    storePassword,
    '-alias',
    ALIAS,
    '-keypass',
    keyPassword,
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-dname',
    'CN=AnyChess Storage Rehearsal, OU=Rehearsal, O=AnyChess, L=Paris, ST=IDF, C=FR',
  ],
  { encoding: 'utf8' },
);
if (created.status !== 0) {
  console.error(created.stderr || created.stdout);
  throw new Error('keytool failed to create rehearsal keystore');
}
fs.chmodSync(STORE_PATH, 0o600);
writeEnv(storePassword, keyPassword);
const sha = listSha256(STORE_PATH, storePassword, ALIAS);
writeCert(sha);
console.log(`[anychess] rehearsal keystore created SHA-256 ${sha}`);
