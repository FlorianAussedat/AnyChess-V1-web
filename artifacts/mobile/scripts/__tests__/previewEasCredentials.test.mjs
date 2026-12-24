import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  EAS_CLI_VERSION,
  EAS_MISSING_CREDENTIALS,
  KEYSTORE_RELATIVE,
  assertPreviewEasCredentials,
  resolveEasCredentialsReader,
  scrubPreviewSecrets,
  writePreviewCredentials,
} from '../previewEasCredentials.mjs';

const require = createRequire(import.meta.url);
const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function makeKeystore(dir, alias, password) {
  const store = path.join(dir, 'fixture.jks');
  const result = spawnSync(
    'keytool',
    [
      '-genkeypair',
      '-keystore',
      store,
      '-alias',
      alias,
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '2',
      '-storepass',
      password,
      '-keypass',
      password,
      '-dname',
      'CN=anychess-fixture',
      '-storetype',
      'JKS',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, 'fixture keystore');
  const listed = spawnSync(
    'keytool',
    ['-list', '-v', '-keystore', store, '-alias', alias, '-storepass', password],
    { encoding: 'utf8' },
  );
  const match = listed.stdout.match(/SHA256:\s*([0-9A-F:]+)/i);
  assert.ok(match);
  return { store, certSha256: match[1].toUpperCase(), base64: fs.readFileSync(store).toString('base64') };
}

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anychess-eas-cred-'));
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'credentials.json\n.signing/\n*.jks\n');
  return dir;
}

test('EAS CLI 28.2.0 refuses Preview local credentials when credentials.json is absent', async () => {
  const reader = resolveEasCredentialsReader();
  assert.equal(reader.version, EAS_CLI_VERSION);
  const { readAndroidCredentialsAsync } = require(reader.reader);
  const dir = makeProject();
  await assert.rejects(() => readAndroidCredentialsAsync(dir), (error) => {
    assert.equal(error.message, EAS_MISSING_CREDENTIALS);
    return true;
  });
});

test('EAS CLI 28.2.0 reads the credentials.json written for the Preview worker', async () => {
  const dir = makeProject();
  const password = 'fixture-pass';
  const fixture = makeKeystore(dir, 'anychess-next-preview', password);
  writePreviewCredentials({
    projectDir: dir,
    keystoreBase64: fixture.base64,
    storePassword: password,
    keyAlias: 'anychess-next-preview',
    keyPassword: password,
  });
  const reader = resolveEasCredentialsReader();
  const { readAndroidCredentialsAsync } = require(reader.reader);
  const resolved = await readAndroidCredentialsAsync(dir);
  assert.equal(resolved.keystore.keyAlias, 'anychess-next-preview');
  assert.equal(Buffer.from(resolved.keystore.keystore, 'base64').equals(fs.readFileSync(path.join(dir, KEYSTORE_RELATIVE))), true);
  const checked = await assertPreviewEasCredentials({
    projectDir: dir,
    expectedCertSha256: fixture.certSha256,
  });
  assert.equal(checked.easCliVersion, EAS_CLI_VERSION);
  assert.equal(checked.certSha256, fixture.certSha256);
  const mode = fs.statSync(path.join(dir, 'credentials.json')).mode & 0o777;
  assert.equal(mode, 0o600);
});

test('Preview signing plugin no longer injects a second Gradle credential source', () => {
  const plugin = fs.readFileSync(path.join(mobileRoot, 'plugins/withPreviewSigning.js'), 'utf8');
  assert.doesNotMatch(plugin, /injectDedicatedSigning|readDedicatedSigning/);
  assert.match(plugin, /injectPreviewSigningGuard/);
  const workflow = fs.readFileSync(path.join(mobileRoot, '../../.github/workflows/preview-apk.yml'), 'utf8');
  assert.match(workflow, /write-preview-eas-credentials\.mjs/);
  assert.match(workflow, /assert-preview-eas-credentials\.mjs/);
  assert.match(workflow, /scrub-preview-signing\.mjs/);
  assert.doesNotMatch(workflow, /next-preview-release\.env/);
});

test('temporary Preview signing files are removed without printing their contents', () => {
  const dir = makeProject();
  fs.mkdirSync(path.join(dir, '.signing'));
  fs.writeFileSync(path.join(dir, 'credentials.json'), '{"android":{}}\n', { mode: 0o600 });
  fs.writeFileSync(path.join(dir, '.signing', 'anychess-next-preview-release.jks'), 'fixture');
  fs.writeFileSync(path.join(dir, '.env'), 'EXPO_PUBLIC_APP_CLIENT=preview\n');
  const removed = scrubPreviewSecrets([dir]);
  assert.equal(removed, 3);
  assert.equal(fs.existsSync(path.join(dir, 'credentials.json')), false);
  assert.equal(fs.existsSync(path.join(dir, '.signing', 'anychess-next-preview-release.jks')), false);
  assert.equal(fs.existsSync(path.join(dir, '.env')), false);
});
