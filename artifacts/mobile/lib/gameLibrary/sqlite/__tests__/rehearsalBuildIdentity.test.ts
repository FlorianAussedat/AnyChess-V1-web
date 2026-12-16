import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyBundleOrigin,
  identityHasMismatch,
  parseNativeVersionCode,
} from '../rehearsalBuildIdentityCore.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('native versionCode parser accepts PackageManager strings only', () => {
  assert.equal(parseNativeVersionCode('9'), 9);
  assert.equal(parseNativeVersionCode(8), 8);
  assert.equal(parseNativeVersionCode('0.0.9'), null);
  assert.equal(parseNativeVersionCode(null), null);
});

test('bundle origin distinguishes embedded APK, Expo update, and Metro', () => {
  assert.deepEqual(
    classifyBundleOrigin({
      updatesPresent: true,
      isEmbeddedLaunch: true,
      updateId: null,
    }),
    { origin: 'apk-embedded', detail: 'apk-embedded (ExpoUpdates.isEmbeddedLaunch)' },
  );
  assert.equal(
    classifyBundleOrigin({
      updatesPresent: true,
      isEmbeddedLaunch: false,
      updateId: 'abc',
    }).origin,
    'expo-update',
  );
  assert.equal(
    classifyBundleOrigin({
      dev: true,
      updatesPresent: true,
      isEmbeddedLaunch: true,
      updateId: null,
    }).origin,
    'metro',
  );
});

test('identity mismatch flags native/JS SHA split and Expo update loads', () => {
  assert.equal(
    identityHasMismatch({
      nativeGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      jsGitSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      nativeVersionCode: 9,
      configVersionCode: 9,
      bundleOrigin: 'apk-embedded',
    }),
    true,
  );
  assert.equal(
    identityHasMismatch({
      nativeGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      jsGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      nativeVersionCode: 9,
      configVersionCode: 8,
      bundleOrigin: 'apk-embedded',
    }),
    true,
  );
  assert.equal(
    identityHasMismatch({
      nativeGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      jsGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      nativeVersionCode: 9,
      configVersionCode: 9,
      bundleOrigin: 'expo-update',
    }),
    true,
  );
  assert.equal(
    identityHasMismatch({
      nativeGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      jsGitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      nativeVersionCode: 9,
      configVersionCode: 9,
      bundleOrigin: 'apk-embedded',
    }),
    false,
  );
});

test('rehearsal console source exposes native/JS provenance rows', () => {
  const src = readFileSync(join(root, 'app/rehearsal/index.tsx'), 'utf8');
  const card = readFileSync(join(root, 'components/rehearsal/RehearsalIdentityCard.tsx'), 'utf8');
  assert.match(card, /versionCode natif/);
  assert.match(card, /SHA build natif/);
  assert.match(card, /SHA bundle JS/);
  assert.match(card, /Origine bundle/);
  assert.match(src, /RehearsalIdentityCard/);
  assert.match(src, /readRehearsalBuildIdentity/);
});
