import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadDevDebugCertificate,
  fingerprintOfKeystore,
  ensureDevDebugKeystore,
} from '../ensure-dev-debug-keystore.mjs';
import { DEBUG_CERT_SHA256, fingerprintsMatch } from '../verify-release-keystore.mjs';

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CERT_PATH = path.join(MOBILE_ROOT, 'signing', 'dev-debug-cert.json');

test('dev-debug-cert.json matches the historical Expo debug SHA-256', () => {
  const cert = loadDevDebugCertificate(fs.readFileSync(CERT_PATH, 'utf8'));
  assert.equal(cert.package, 'com.anychess.dev');
  assert.ok(fingerprintsMatch(cert.certSha256, DEBUG_CERT_SHA256));
});

test('ensureDevDebugKeystore installs a FA:C6:17… keystore under .signing/', () => {
  const result = ensureDevDebugKeystore();
  assert.ok(fingerprintsMatch(result.actualSha256, DEBUG_CERT_SHA256));
  assert.ok(fs.existsSync(result.localCopy));
  const again = fingerprintOfKeystore(result.localCopy);
  assert.ok(fingerprintsMatch(again, DEBUG_CERT_SHA256));
});
