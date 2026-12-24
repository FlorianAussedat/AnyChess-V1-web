#!/usr/bin/env node
/**
 * Resolve Expo autolinking for Preview and Dev without compiling an APK.
 * Dev must include the development client. Preview must exclude it.
 *
 * `expo-modules-autolinking resolve` reads package.json, not app.config.js.
 * Preview exclusion is therefore checked on:
 * - the shared package.json (no global exclude)
 * - react-native.config.js + `react-native-config`
 * - the Preview Expo config exclude list
 * - the Preview Gradle settings patch
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEV_CLIENT_MODULES, resolveAndroidVariant } = require('../lib/app/androidVariants.cjs');
const { patchSettingsGradle } = require('../plugins/standaloneAutolinking.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function variantEnv(variant) {
  return {
    ...process.env,
    ANYCHESS_VARIANT: variant,
    EXPO_PUBLIC_APP_CLIENT: variant === 'preview' ? 'preview' : 'dev',
    EXPO_PUBLIC_ANYCHESS_VARIANT: variant,
  };
}

function resolveConfig(variant) {
  const result = spawnSync('pnpm', ['exec', 'expo', 'config', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env: variantEnv(variant),
  });
  if (result.status !== 0) {
    throw new Error(`expo config failed for ${variant}: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return JSON.parse(result.stdout);
}

function autolink(command, variant, extraArgs = []) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'expo-modules-autolinking', command, '--platform', 'android', '--json', ...extraArgs],
    { cwd: root, encoding: 'utf8', env: variantEnv(variant) },
  );
  if (result.status !== 0) {
    throw new Error(`${command} failed for ${variant}: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return JSON.parse(result.stdout);
}

function moduleNamesFromResolve(parsed) {
  const modules = Array.isArray(parsed) ? parsed : parsed.modules || [];
  return modules.map((entry) => entry.packageName || entry.name).filter(Boolean);
}

function moduleNamesFromRnConfig(parsed) {
  return Object.keys(parsed.dependencies || {});
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (manifest.expo?.autolinking?.exclude?.length) {
  throw new Error('Shared package.json must not exclude development client modules');
}

const previewConfig = resolveAndroidVariant('preview').expo;
const devConfig = resolveAndroidVariant('development').expo;
const previewExpo = resolveConfig('preview');
const devExpo = resolveConfig('development');

if (previewExpo.android?.package !== previewConfig.android.package) {
  throw new Error('Preview expo config package mismatch');
}
if (devExpo.android?.package !== devConfig.android.package) {
  throw new Error('Dev expo config package mismatch');
}
if (devExpo.scheme !== 'anychessnextdev' || previewExpo.scheme !== 'anychessnextpreview') {
  throw new Error('Expo schemes do not match the 0.1.0 identities');
}
if (devExpo.slug !== 'anychessnextdev' || previewExpo.slug !== 'anychessnextpreview') {
  throw new Error('Expo slugs do not match the 0.1.0 identities');
}
for (const name of DEV_CLIENT_MODULES) {
  if (!previewConfig.autolinking.exclude.includes(name)) {
    throw new Error(`Preview Expo config must exclude ${name}`);
  }
}

const previewRn = JSON.parse(
  spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require("./react-native.config.js")))'], {
    cwd: root,
    encoding: 'utf8',
    env: variantEnv('preview'),
  }).stdout,
);
const devRn = JSON.parse(
  spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require("./react-native.config.js")))'], {
    cwd: root,
    encoding: 'utf8',
    env: variantEnv('development'),
  }).stdout,
);
for (const name of DEV_CLIENT_MODULES) {
  if (previewRn.dependencies?.[name]?.platforms?.android !== null) {
    throw new Error(`Preview react-native.config.js must disable ${name}`);
  }
  if (devRn.dependencies?.[name]) {
    throw new Error(`Dev react-native.config.js must keep ${name}`);
  }
}

const gradle = patchSettingsGradle(`
extensions.configure(com.facebook.react.ReactSettingsExtension) { ex ->
  ex.autolinkLibrariesFromCommand(expoAutolinking.rnConfigCommand)
}
expoAutolinking.useExpoModules()
`);
for (const name of DEV_CLIENT_MODULES) {
  if (!gradle.includes(`"${name}"`)) {
    throw new Error(`Preview Gradle autolinking patch is missing ${name}`);
  }
}

const devResolved = moduleNamesFromResolve(autolink('resolve', 'development'));
const previewUnfiltered = moduleNamesFromResolve(autolink('resolve', 'preview'));
const previewResolved = moduleNamesFromResolve(
  autolink('resolve', 'preview', ['--exclude', ...DEV_CLIENT_MODULES]),
);
const devLinked = moduleNamesFromRnConfig(autolink('react-native-config', 'development'));
const previewLinked = moduleNamesFromRnConfig(autolink('react-native-config', 'preview'));

for (const name of DEV_CLIENT_MODULES) {
  if (!devResolved.includes(name)) {
    throw new Error(`Dev autolinking resolve is missing ${name}`);
  }
  if (!previewUnfiltered.includes(name)) {
    throw new Error(`Shared package.json unexpectedly hid ${name} from Preview resolve`);
  }
  if (previewResolved.includes(name)) {
    throw new Error(`Preview autolinking resolve still includes ${name} after the Preview exclude`);
  }
}
for (const native of ['react-native-screens', 'react-native-svg']) {
  if (!devLinked.includes(native) || !previewLinked.includes(native)) {
    throw new Error(`React Native autolinking is missing ${native}`);
  }
}

console.log('[anychess] autolinking OK');
console.log(JSON.stringify({
  previewPackage: previewExpo.android.package,
  devPackage: devExpo.android.package,
  previewExcluded: DEV_CLIENT_MODULES,
  devIncludesDevClient: true,
  previewResolveCount: previewResolved.length,
  previewUnfilteredHasDevClient: true,
  devResolveCount: devResolved.length,
  previewRnCount: previewLinked.length,
  devRnCount: devLinked.length,
}, null, 2));
