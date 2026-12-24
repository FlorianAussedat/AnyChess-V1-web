/**
 * Create one dedicated AnyChess 0.1.0 Android keystore.
 * Existing stores are kept. Passwords and private keys stay gitignored
 * and are never printed. Historical keystores are not modified.
 *
 * Usage: node scripts/create-next-variant-keystore.mjs preview|development
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { identityForVariant } = require('../lib/app/androidIdentity.cjs');

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function randomSecret() {
  return crypto.randomBytes(24).toString('base64url');
}

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function sha256FromKeytool(text) {
  const match = String(text).match(/SHA256:\s*([0-9A-Fa-f:]+)/);
  return match ? match[1].toUpperCase() : null;
}

function listSha256(storeFile, storePassword, keyAlias) {
  const result = spawnSync(
    'keytool',
    ['-list', '-v', '-keystore', storeFile, '-storepass', storePassword, '-alias', keyAlias],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error('keytool could not read the dedicated keystore');
  const sha = sha256FromKeytool(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  if (!sha) throw new Error('keytool printed no SHA-256 fingerprint');
  return sha;
}

function readEnv(file) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match) map.set(match[1], match[2]);
  }
  return map;
}

export function createNextVariantKeystore(variant) {
  const identity = identityForVariant(variant);
  const signingDir = path.join(MOBILE_ROOT, '.signing');
  const storePath = path.join(signingDir, identity.signing.storeBasename);
  const envPath = path.join(MOBILE_ROOT, identity.signing.envFile);
  const certPath = path.join(MOBILE_ROOT, identity.signing.certFile);
  const storeExists = fs.existsSync(storePath);
  const certExists = fs.existsSync(certPath);

  if (storeExists && certExists) {
    const env = readEnv(envPath);
    const password = env.get(identity.signing.storePasswordVar);
    if (!password) throw new Error(`${identity.name} keystore exists but its gitignored env is missing`);
    const sha = listSha256(storePath, password, identity.signing.alias);
    const cert = JSON.parse(fs.readFileSync(certPath, 'utf8'));
    if (cert.certSha256 !== sha || cert.package !== identity.package) {
      throw new Error(`${identity.name} existing keystore does not match the committed public certificate`);
    }
    console.log(`[anychess] ${identity.name} keystore kept; SHA-256 ${sha}`);
    return { action: 'keep', certSha256: sha, packageName: identity.package };
  }
  if (!storeExists && certExists) {
    throw new Error(`${identity.name} public certificate exists without its keystore; refusing to mint a replacement`);
  }

  fs.mkdirSync(signingDir, { recursive: true, mode: 0o700 });
  const storePassword = randomSecret();
  const keyPassword = randomSecret();
  const created = spawnSync(
    'keytool',
    [
      '-genkeypair',
      '-keystore', storePath,
      '-alias', identity.signing.alias,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-storepass', storePassword,
      '-keypass', keyPassword,
      '-dname', `CN=${identity.name}, OU=AnyChess, O=AnyChess, C=FR`,
    ],
    { encoding: 'utf8' },
  );
  if (created.status !== 0) throw new Error(`keytool failed to create the ${identity.name} keystore`);
  fs.chmodSync(storePath, 0o600);
  const sha = listSha256(storePath, storePassword, identity.signing.alias);
  writePrivate(
    envPath,
    [
      `${identity.signing.storeFileVar}=${storePath}`,
      `${identity.signing.storePasswordVar}=${storePassword}`,
      `${identity.signing.keyAliasVar}=${identity.signing.alias}`,
      `${identity.signing.keyPasswordVar}=${keyPassword}`,
      '',
    ].join('\n'),
  );
  const body = {
    package: identity.package,
    alias: identity.signing.alias,
    certSha256: sha,
    purpose: `${identity.name} 0.1.0. Public certificate fingerprint only — never the private key.`,
    notes: 'Dedicated to this package. Historical Preview, Dev, Stable and standalone keys are unchanged.',
  };
  fs.writeFileSync(certPath, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`[anychess] ${identity.name} keystore created; SHA-256 ${sha}`);
  return { action: storeExists ? 'adopt' : 'create', certSha256: sha, packageName: identity.package };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const variant = process.argv[2];
    if (variant !== 'preview' && variant !== 'development') {
      throw new Error('usage: node scripts/create-next-variant-keystore.mjs preview|development');
    }
    createNextVariantKeystore(variant);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
