/**
 * Blocking Preview provenance check for the real EAS worker (and GHA preflight).
 * Runs before Gradle via eas-build-post-install when EAS_BUILD_PROFILE=preview.
 * Compares resolveGitSha() to the expected app commit from the archive file
 * and/or ANYCHESS_PREVIEW_APP_GIT_SHA — never trusts GITHUB_SHA alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  resolveGitSha,
  PREVIEW_APP_GIT_SHA_FILE,
} = require('../lib/app/androidVariants.cjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_SHA = /^[0-9a-f]{40}$/i;

export function readExpectedPreviewAppGitSha(env = process.env, filePath = PREVIEW_APP_GIT_SHA_FILE) {
  const fromEnv = String(env.ANYCHESS_PREVIEW_APP_GIT_SHA || '').trim().toLowerCase();
  if (FULL_SHA.test(fromEnv)) return fromEnv;
  try {
    if (fs.existsSync(filePath)) {
      const fromFile = fs.readFileSync(filePath, 'utf8').trim().toLowerCase();
      if (FULL_SHA.test(fromFile)) return fromFile;
    }
  } catch {
    // ignore
  }
  return null;
}

export function assertPreviewAppGitSha({ env = process.env, hook = false } = {}) {
  if (hook && env.EAS_BUILD_PROFILE && env.EAS_BUILD_PROFILE !== 'preview') {
    return { skipped: true, reason: 'non-preview EAS profile' };
  }
  if (env.ANYCHESS_VARIANT && env.ANYCHESS_VARIANT !== 'preview' && !hook) {
    return { skipped: true, reason: 'non-preview variant' };
  }

  const expected = readExpectedPreviewAppGitSha(env);
  const resolved = String(resolveGitSha(env) || '').trim().toLowerCase();

  if (!expected) {
    if (resolved === 'local') {
      return { skipped: false, ok: true, resolved, expected: 'local' };
    }
    // CI / EAS preview builds must ship an explicit app SHA (file or dedicated env).
    if (hook || env.CI === 'true' || env.GITHUB_ACTIONS === 'true' || env.EAS_BUILD === 'true') {
      throw new Error(
        'Preview app gitSha expected but missing: write ci/preview-app-git-sha.txt ' +
          'and/or set ANYCHESS_PREVIEW_APP_GIT_SHA (do not rely on GITHUB_SHA)',
      );
    }
    return { skipped: false, ok: true, resolved, expected: null };
  }

  if (!FULL_SHA.test(resolved)) {
    throw new Error(`Resolved Preview gitSha is not a full commit: ${resolved}`);
  }
  if (resolved !== expected) {
    throw new Error(
      `Resolved Preview gitSha ${resolved} != expected app commit ${expected} ` +
        `(source: ci/preview-app-git-sha.txt and/or ANYCHESS_PREVIEW_APP_GIT_SHA)`,
    );
  }
  // Guard against silently baking the workflow tip when a dedicated override is present.
  const workflowSha = String(env.GITHUB_SHA || '').trim().toLowerCase();
  if (FULL_SHA.test(workflowSha) && workflowSha !== expected && resolved === workflowSha) {
    throw new Error(
      `Resolved gitSha equals GITHUB_SHA workflow tip ${workflowSha}; app commit override did not apply`,
    );
  }
  return { skipped: false, ok: true, resolved, expected };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const hook = process.argv.includes('--eas-hook');
    const result = assertPreviewAppGitSha({ hook });
    if (!result.skipped) {
      console.log(
        `[anychess preview] worker gitSha OK resolved=${result.resolved}` +
          (result.expected ? ` expected=${result.expected}` : ''),
      );
    }
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}
