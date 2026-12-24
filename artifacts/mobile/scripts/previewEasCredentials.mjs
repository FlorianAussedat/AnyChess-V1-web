/**
 * Preview 0.1.0 signing for EAS CLI credentialsSource=local.
 * EAS CLI 28.2.0 reads credentials.json and injects the keystore into the worker.
 * The Gradle plugin only guards the resulting certificate.
 * Never log passwords, keystore bytes, or credentials.json contents.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PREVIEW } = require('../lib/app/androidIdentity.cjs');
const cert = require('../signing/next-preview-release-cert.json');

export const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CREDENTIALS_JSON = 'credentials.json';
export const KEYSTORE_RELATIVE = path.join('.signing', PREVIEW.signing.storeBasename);
export const EAS_CLI_VERSION = '28.2.0';
export const EAS_MISSING_CREDENTIALS = 'credentials.json does not exist in the project root directory';

function fail(message) {
  throw new Error(message);
}

export function resolveEasCredentialsReader(explicitRoot = process.env.EAS_CLI_ROOT) {
  const candidates = [
    explicitRoot,
    process.env.EAS_CLI_ROOT,
    path.join(MOBILE_ROOT, 'node_modules', 'eas-cli'),
    '/tmp/eas-cli-28/node_modules/eas-cli',
  ].filter(Boolean);
  for (const root of candidates) {
    const reader = path.join(root, 'build/credentials/credentialsJson/read.js');
    const manifest = path.join(root, 'package.json');
    if (fs.existsSync(reader) && fs.existsSync(manifest)) {
      const version = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
      return { root, reader, version };
    }
  }
  fail(`EAS CLI ${EAS_CLI_VERSION} credentials reader is not available`);
}

export function assertGitignored(relPath, cwd = MOBILE_ROOT) {
  const result = spawnSync('git', ['-C', cwd, 'check-ignore', '-q', '--', relPath], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    fail(`${relPath} must stay gitignored`);
  }
}

function keystoreSha256(storeFile, alias, storePassword) {
  const result = spawnSync(
    'keytool',
    ['-list', '-v', '-keystore', storeFile, '-alias', alias, '-storepass', storePassword],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    fail('Preview keystore could not be opened with the dedicated alias');
  }
  const match = String(result.stdout || '').match(/SHA256:\s*([0-9A-F:]+)/i);
  if (!match) fail('Preview keystore certificate fingerprint is unavailable');
  return match[1].toUpperCase();
}

export function writePreviewCredentials({
  projectDir = MOBILE_ROOT,
  keystoreBase64,
  storePassword,
  keyAlias = PREVIEW.signing.alias,
  keyPassword,
} = {}) {
  if (!keystoreBase64 || !storePassword || !keyPassword) {
    fail('Dedicated Preview signing secrets are missing');
  }
  if (keyAlias !== PREVIEW.signing.alias) {
    fail('Preview refuses a foreign signing alias');
  }
  const signingDir = path.join(projectDir, '.signing');
  const storeFile = path.join(projectDir, KEYSTORE_RELATIVE);
  fs.mkdirSync(signingDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(storeFile, Buffer.from(keystoreBase64, 'base64'), { mode: 0o600 });
  fs.chmodSync(storeFile, 0o600);
  const credentials = {
    android: {
      keystore: {
        keystorePath: KEYSTORE_RELATIVE.split(path.sep).join('/'),
        keystorePassword: storePassword,
        keyAlias,
        keyPassword,
      },
    },
  };
  const credentialsPath = path.join(projectDir, CREDENTIALS_JSON);
  fs.writeFileSync(credentialsPath, `${JSON.stringify(credentials)}\n`, { mode: 0o600 });
  fs.chmodSync(credentialsPath, 0o600);
  return { credentialsPath, storeFile };
}

export async function assertPreviewEasCredentials({
  projectDir = MOBILE_ROOT,
  easCliRoot,
  expectedCertSha256 = cert.certSha256,
} = {}) {
  assertGitignored(CREDENTIALS_JSON, projectDir === MOBILE_ROOT ? MOBILE_ROOT : projectDir);
  assertGitignored(KEYSTORE_RELATIVE, projectDir === MOBILE_ROOT ? MOBILE_ROOT : projectDir);
  const readerInfo = resolveEasCredentialsReader(easCliRoot);
  if (readerInfo.version !== EAS_CLI_VERSION) {
    fail(`EAS CLI ${readerInfo.version} != pinned ${EAS_CLI_VERSION}`);
  }
  const { readAndroidCredentialsAsync } = require(readerInfo.reader);
  let resolved;
  try {
    resolved = await readAndroidCredentialsAsync(projectDir);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'EAS local credentials could not be read');
  }
  const keystore = resolved?.keystore;
  if (!keystore?.keystore || !keystore.keystorePassword || !keystore.keyAlias || !keystore.keyPassword) {
    fail('EAS CLI did not resolve complete Preview credentials');
  }
  if (keystore.keyAlias !== PREVIEW.signing.alias) {
    fail('EAS CLI resolved a foreign Preview alias');
  }
  const raw = JSON.parse(fs.readFileSync(path.join(projectDir, CREDENTIALS_JSON), 'utf8'));
  const keystorePath = raw?.android?.keystore?.keystorePath;
  if (path.basename(String(keystorePath || '')) !== PREVIEW.signing.storeBasename) {
    fail('credentials.json must point at the dedicated Preview keystore');
  }
  const absolute = path.isAbsolute(keystorePath) ? keystorePath : path.join(projectDir, keystorePath);
  if (!fs.existsSync(absolute)) fail('Dedicated Preview keystore is missing');
  const fingerprint = keystoreSha256(absolute, keystore.keyAlias, keystore.keystorePassword);
  if (fingerprint !== String(expectedCertSha256).toUpperCase()) {
    fail('Preview keystore certificate does not match the public fingerprint');
  }
  return {
    easCliVersion: readerInfo.version,
    alias: keystore.keyAlias,
    certSha256: fingerprint,
    credentialsFile: CREDENTIALS_JSON,
  };
}

export function scrubPreviewSecrets(roots) {
  const removed = [];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const current = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.git') continue;
          stack.push(full);
          continue;
        }
        const name = entry.name;
        const secret =
          name === CREDENTIALS_JSON ||
          name.endsWith('.jks') ||
          name.endsWith('.keystore') ||
          name === 'next-preview-release.env' ||
          name === '.env';
        if (!secret) continue;
        fs.rmSync(full, { force: true });
        removed.push(full);
      }
    }
  }
  return removed.length;
}

export function makeTempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'anychess-preview-eas-'));
}
