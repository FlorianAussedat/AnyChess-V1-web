const fs = require('node:fs');
const path = require('node:path');
const { identityForVariant } = require('../lib/app/androidIdentity.cjs');

const FORBIDDEN_CERT_SHA256 = [
  'FAC61745DC0903786FB9EDE62A962B399F7348F0BB6F899B833266759191033B9C', // Expo debug
  '2970CD990A63434C2E41E298EBBC77775270A43CF7A181EB44CF5780B374D911', // Stable
  'CBDF1C90EEFAB09180BE477390F99906241AAEDE1F48962AB8E9416AFD4CE7AA', // standalone
  '83CB6863050B87CDBE4C529126F40DF2910A2358C9D0FF03F80244221ED7312C', // historical Preview
];

function normalizeSha(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '');
}

function loadGitignoredEnv(file, env = process.env) {
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match || env[match[1]]) continue;
    env[match[1]] = match[2];
  }
  return env;
}

function readDedicatedSigning(variant, env = process.env) {
  const identity = identityForVariant(variant);
  const mobileRoot = path.join(__dirname, '..');
  loadGitignoredEnv(path.join(mobileRoot, identity.signing.envFile), env);
  const storeFile = String(env[identity.signing.storeFileVar] || '').trim();
  const storePassword = String(env[identity.signing.storePasswordVar] || '');
  const keyAlias = String(env[identity.signing.keyAliasVar] || identity.signing.alias).trim();
  const keyPassword = String(env[identity.signing.keyPasswordVar] || '');
  if (!storeFile && !storePassword && !keyPassword) return null;
  if (!storeFile || !storePassword || !keyAlias || !keyPassword) {
    throw new Error(`${identity.name} signing is incomplete`);
  }
  if (keyAlias !== identity.signing.alias) {
    throw new Error(`${identity.name} refuses a foreign signing alias`);
  }
  if (path.basename(storeFile) !== identity.signing.storeBasename) {
    throw new Error(`${identity.name} requires ${identity.signing.storeBasename}`);
  }
  if (/(^|[\\/])(preview|rehearsal|storagelab|standalone|stable|sqlitepreview)([\\/.-]|$)/i.test(storeFile)) {
    throw new Error(`${identity.name} refuses a historical keystore path`);
  }
  const absolute = path.isAbsolute(storeFile) ? storeFile : path.join(mobileRoot, storeFile);
  return {
    identity,
    storeFile: absolute,
    storePassword,
    keyAlias,
    keyPassword,
  };
}

function injectDedicatedSigning(contents, signing, { signDebug }) {
  for (const key of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
    if (!signing[key]) throw new Error(`Missing dedicated signing ${key}`);
  }
  const debugBlock = /signingConfigs \{\s*debug \{[\s\S]*?\n        \}\s*\n    \}/;
  if (!debugBlock.test(contents)) {
    throw new Error('debug signingConfigs block not found');
  }
  const releaseConfig = [
    '        release {',
    `            storeFile file(${JSON.stringify(signing.storeFile)})`,
    `            storePassword ${JSON.stringify(signing.storePassword)}`,
    `            keyAlias ${JSON.stringify(signing.keyAlias)}`,
    `            keyPassword ${JSON.stringify(signing.keyPassword)}`,
    '        }',
  ].join('\n');
  let next = contents.replace(debugBlock, (match) => match.replace(/\n    \}$/, `\n${releaseConfig}\n    }`));
  if (signDebug) {
    next = next.replace(
      /signingConfigs \{\s*debug \{[\s\S]*?\n        \}/,
      [
        'signingConfigs {',
        '        debug {',
        `            storeFile file(${JSON.stringify(signing.storeFile)})`,
        `            storePassword ${JSON.stringify(signing.storePassword)}`,
        `            keyAlias ${JSON.stringify(signing.keyAlias)}`,
        `            keyPassword ${JSON.stringify(signing.keyPassword)}`,
        '        }',
      ].join('\n'),
    );
  }
  const buildTypesAt = next.indexOf('buildTypes {');
  const releaseAt = next.indexOf('release {', buildTypesAt);
  const signingAt = next.indexOf('signingConfig signingConfigs.debug', releaseAt);
  if (buildTypesAt < 0 || releaseAt < 0 || signingAt < 0) {
    throw new Error('release buildType signingConfig not found');
  }
  const line = 'signingConfig signingConfigs.debug';
  next =
    next.slice(0, signingAt) +
    'signingConfig signingConfigs.release' +
    next.slice(signingAt + line.length);
  return next;
}

function signingGuardSnippet(identity, expectedSha256) {
  const expected = normalizeSha(expectedSha256);
  const forbidden = FORBIDDEN_CERT_SHA256.map((value) => `'${value}'`).join(',\n            ');
  const task = identity.variant === 'preview' ? 'verifyPreviewReleaseSigning' : 'verifyNextDevSigning';
  return `
// ${identity.name}: dedicated certificate for ${identity.package} only.
android.signingConfigs.configureEach { signingConfig ->
    if (signingConfig.name == 'release' || signingConfig.name == 'debug') {
        signingConfig.enableV1Signing true
        signingConfig.enableV2Signing true
        signingConfig.enableV3Signing true
    }
}
tasks.register('${task}') {
    doLast {
        if (android.defaultConfig.applicationId != '${identity.package}') {
            throw new GradleException('${identity.name} signing guard requires ${identity.package}')
        }
        def signing = android.buildTypes.release.signingConfig
        if (signing == null || signing.storeFile == null || !signing.storeFile.exists() ||
            !signing.storePassword || !signing.keyAlias || !signing.keyPassword ||
            signing.keyAlias == 'androiddebugkey') {
            throw new GradleException('${identity.name} requires its dedicated release credentials')
        }
        def store = java.security.KeyStore.getInstance(signing.storeType ?: 'JKS')
        signing.storeFile.withInputStream { stream -> store.load(stream, signing.storePassword.toCharArray()) }
        def cert = store.getCertificate(signing.keyAlias)
        if (cert == null) throw new GradleException('${identity.name} release certificate unavailable')
        def fingerprint = java.security.MessageDigest.getInstance('SHA-256').digest(cert.encoded)
            .collect { String.format('%02X', it & 0xff) }.join('')
        if (fingerprint in [
            ${forbidden}
        ]) throw new GradleException('${identity.name} cannot use a historical or debug certificate')
        if (fingerprint != '${expected}') {
            throw new GradleException('${identity.name} certificate SHA-256 does not match the dedicated keystore')
        }
    }
}
tasks.configureEach {
    if (name == 'validateSigningRelease' || name == 'packageRelease' || name == 'assembleRelease' ||
        name == 'packageDebug' || name == 'assembleDebug') {
        dependsOn('${task}')
    }
}
`;
}

function expectedCertSha256(variant) {
  const identity = identityForVariant(variant);
  const certPath = path.join(__dirname, '..', identity.signing.certFile);
  if (!fs.existsSync(certPath)) {
    throw new Error(`${identity.name} public certificate file is missing`);
  }
  const cert = JSON.parse(fs.readFileSync(certPath, 'utf8'));
  if (cert.package !== identity.package) {
    throw new Error(`${identity.name} certificate package mismatch`);
  }
  return cert.certSha256;
}

module.exports = {
  FORBIDDEN_CERT_SHA256,
  normalizeSha,
  readDedicatedSigning,
  injectDedicatedSigning,
  signingGuardSnippet,
  expectedCertSha256,
};
