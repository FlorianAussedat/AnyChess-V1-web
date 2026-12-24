import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { readDedicatedSigning, injectDedicatedSigning, FORBIDDEN_CERT_SHA256 } = require('../../plugins/nextVariantSigning.cjs');
const previewCert = require('../../signing/next-preview-release-cert.json');
const devCert = require('../../signing/next-dev-release-cert.json');
const historical = require('../../signing/preview-release-cert.json');

test('dedicated 0.1.0 certificates are distinct and historical Preview cert is unchanged', () => {
  assert.equal(previewCert.package, 'com.anychess.next.preview');
  assert.equal(devCert.package, 'com.anychess.next.dev');
  assert.notEqual(previewCert.certSha256, devCert.certSha256);
  assert.equal(historical.package, 'com.anychess.preview');
  assert.equal(historical.keystoreId, 'iojq1fDJAw');
  assert.equal(
    historical.certSha256,
    '83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C',
  );
  assert.ok(FORBIDDEN_CERT_SHA256.includes(historical.certSha256.replaceAll(':', '')));
});

test('dedicated signing refuses a historical keystore path or foreign alias', () => {
  assert.throws(
    () =>
      readDedicatedSigning('preview', {
        ANYCHESS_NEXT_PREVIEW_STORE_FILE: 'signing/preview-release.jks',
        ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD: 'x',
        ANYCHESS_NEXT_PREVIEW_KEY_ALIAS: 'anychess-next-preview',
        ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD: 'y',
      }),
    /anychess-next-preview-release\.jks|historical keystore/,
  );
  assert.throws(
    () =>
      readDedicatedSigning('development', {
        ANYCHESS_NEXT_DEV_STORE_FILE: '.signing/anychess-next-dev-release.jks',
        ANYCHESS_NEXT_DEV_STORE_PASSWORD: 'x',
        ANYCHESS_NEXT_DEV_KEY_ALIAS: 'androiddebugkey',
        ANYCHESS_NEXT_DEV_KEY_PASSWORD: 'y',
      }),
    /foreign signing alias/,
  );
});

test('Dev signing can replace the debug key without printing secrets', () => {
  const template = `
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
`;
  const signed = injectDedicatedSigning(
    template,
    {
      storeFile: '/tmp/anychess-next-dev-release.jks',
      storePassword: 'store-secret',
      keyAlias: 'anychess-next-dev',
      keyPassword: 'key-secret',
    },
    { signDebug: true },
  );
  assert.match(signed, /keyAlias "anychess-next-dev"/);
  assert.match(signed, /signingConfig signingConfigs\.release/);
  const source = fs.readFileSync(path.join(root, 'plugins/nextVariantSigning.cjs'), 'utf8');
  assert.match(source, /FORBIDDEN_CERT_SHA256/);
  assert.doesNotMatch(source, /console\.log\(.*password/i);
});
