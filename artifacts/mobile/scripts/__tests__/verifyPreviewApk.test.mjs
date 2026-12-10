import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cert = require('../../signing/preview-release-cert.json');

test('preview release cert fixture matches historical Preview fingerprint', () => {
  assert.equal(cert.package, 'com.anychess.preview');
  assert.equal(cert.keystoreId, 'iojq1fDJAw');
  assert.equal(
    cert.certSha256,
    '83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C',
  );
  assert.equal(cert.certSha256.includes(' '), false);
});

test('verify-preview-apk script is present and documents required gates', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/verify-preview-apk.mjs'), 'utf8');
  assert.match(script, /com\.anychess\.preview/);
  assert.match(script, /versionCode/);
  assert.match(script, /libstockfish\.so/);
  assert.match(script, /libvosk\.so/);
  assert.match(script, /certificate SHA-256/);
  assert.match(script, /Never prints keystore passwords/);
});
