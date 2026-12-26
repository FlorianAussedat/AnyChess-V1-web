#!/usr/bin/env node
/**
 * Read-only consistency check for the 0.1.0 Android identities, EAS profiles,
 * Preview workflow, and verifiers. Does not compile an APK.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PREVIEW, DEV, SQLITE } = require('../lib/app/androidIdentity.cjs');
const { resolveAndroidVariant } = require('../lib/app/androidVariants.cjs');
const { DEFAULTS } = await import('./verify-preview-apk.mjs');
const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(mobileRoot, '../..');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

const errors = [];
function expect(condition, message) {
  if (!condition) errors.push(message);
}

const eas = JSON.parse(read(path.join(mobileRoot, 'eas.json')));
const workflow = read(path.join(repoRoot, '.github/workflows/preview-apk.yml'));
const previewCert = JSON.parse(read(path.join(mobileRoot, PREVIEW.signing.certFile)));
const devCert = JSON.parse(read(path.join(mobileRoot, DEV.signing.certFile)));
const historical = JSON.parse(read(path.join(mobileRoot, 'signing/preview-release-cert.json')));
const preview = resolveAndroidVariant('preview').expo;
const dev = resolveAndroidVariant('development').expo;
const manifest = JSON.parse(read(path.join(mobileRoot, 'package.json')));

expect(preview.android.package === PREVIEW.package, 'Preview package');
expect(dev.android.package === DEV.package, 'Dev package');
expect(preview.scheme === PREVIEW.scheme, 'Preview scheme');
expect(dev.scheme === DEV.scheme, 'Dev scheme');
expect(preview.version === '0.1.0' && dev.version === '0.1.0', 'version 0.1.0');
expect(preview.android.versionCode === 3 && dev.android.versionCode === 1, 'Preview versionCode 3, Dev versionCode 1');
expect(preview.extra.openingsDbName === SQLITE.openingsDbName, 'SQLite openings db name');
expect(eas.build.preview.credentialsSource === 'local', 'Preview credentialsSource local');
expect(eas.build.development.credentialsSource === 'local', 'Dev credentialsSource local');
expect(eas.build.development.developmentClient === true, 'Dev is a development client');
expect(eas.build.preview.developmentClient === false, 'Preview is not a development client');
expect(eas.build.preview.env.EXPO_PUBLIC_SUPABASE_URL === 'https://zqfxnzwtptepulmgpxhb.supabase.co', 'Preview EAS env uses the existing Supabase URL');
expect(eas.build.preview.env.EXPO_PUBLIC_AUTH_CONFIRM_URL === 'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm', 'Preview EAS env uses the confirmation page');
expect(eas.build.development.env.EXPO_PUBLIC_SUPABASE_URL === eas.build.preview.env.EXPO_PUBLIC_SUPABASE_URL, 'Dev and Preview share the auth project');
expect(!manifest.expo?.autolinking?.exclude, 'package.json has no global autolinking exclude');
expect(DEFAULTS.packageName === PREVIEW.package, 'APK verifier package');
expect(DEFAULTS.versionName === PREVIEW.version, 'APK verifier versionName');
expect(DEFAULTS.versionCode === PREVIEW.versionCode, 'APK verifier versionCode');
expect(DEFAULTS.certSha256 === previewCert.certSha256, 'APK verifier cert');
expect(previewCert.package === PREVIEW.package, 'Preview public cert package');
expect(devCert.package === DEV.package, 'Dev public cert package');
expect(previewCert.certSha256 !== devCert.certSha256, 'Preview and Dev certs differ');
expect(historical.package === 'com.anychess.preview', 'historical Preview cert remains');
expect(historical.keystoreId === 'iojq1fDJAw', 'historical EAS keystore id remains');
expect(workflow.includes('com.anychess.next.preview'), 'workflow Preview package');
expect(workflow.includes('signing/next-preview-release-cert.json'), 'workflow dedicated cert');
expect(workflow.includes('ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64'), 'workflow dedicated signing secret');
expect(workflow.includes("credentialsSource !== 'local'"), 'workflow local credentials gate');
expect(workflow.includes('write-preview-eas-credentials.mjs'), 'workflow writes credentials.json for EAS CLI');
expect(workflow.includes('assert-preview-eas-credentials.mjs'), 'workflow checks EAS local credentials');
expect(workflow.includes('check-preview-expo-project.mjs'), 'workflow read-only Expo project check');
expect(workflow.includes('scrub-preview-signing.mjs'), 'workflow scrubs temporary signing files');
expect(!workflow.includes('next-preview-release.env'), 'workflow no longer writes a second Gradle signing env');
const previewPlugin = read(path.join(mobileRoot, 'plugins/withPreviewSigning.js'));
expect(!previewPlugin.includes('injectDedicatedSigning'), 'Preview plugin does not inject Gradle passwords');
expect(previewPlugin.includes('injectPreviewSigningGuard'), 'Preview plugin keeps the certificate guard');
const mobileIgnore = read(path.join(mobileRoot, '.gitignore'));
expect(mobileIgnore.includes('credentials.json'), 'credentials.json is gitignored');
expect(workflow.includes('Preview 0.1.0 must embed the existing public auth settings'), 'workflow auth gate');
expect(workflow.includes('AnyChess-Preview-0.1.0-vc'), 'workflow 0.1.0 artifact name');
expect(!workflow.includes('com.anychess.preview'), 'workflow no longer targets historical package');
expect(!workflow.includes('signing/preview-release-cert.json'), 'workflow no longer overlays historical cert');
expect(workflow.includes('expected-git-sha'), 'workflow Git SHA gate');
expect(workflow.includes('apk_sha256') || workflow.includes('SHA-256'), 'workflow SHA-256 gate');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('[anychess] Android 0.1.0 pipeline OK');
