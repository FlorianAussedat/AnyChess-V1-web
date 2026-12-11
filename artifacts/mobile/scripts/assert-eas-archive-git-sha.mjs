/**
 * Preflight: prove the Preview app SHA file is present, correct, and NOT
 * excluded by .gitignore / .easignore (EAS local packs with those rules).
 * Run before `eas build --local` so a full compile is not wasted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  resolveGitSha,
  PREVIEW_APP_GIT_SHA_FILE,
  LEGACY_CI_GIT_SHA_FILE,
} = require('../lib/app/androidVariants.cjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_SHA = /^[0-9a-f]{40}$/i;
const REL_SHA_FILE = path.relative(root, PREVIEW_APP_GIT_SHA_FILE).split(path.sep).join('/');

function parseArgs(argv) {
  let expected = null;
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--expected') {
      expected = String(argv[++i] || '').trim().toLowerCase();
    }
  }
  return { expected };
}

function isIgnoredByGit(relPath) {
  const r = spawnSync('git', ['-C', root, 'check-ignore', '-v', '--', relPath], {
    encoding: 'utf8',
  });
  return r.status === 0;
}

function easIgnorePatterns() {
  const file = path.join(root, '.easignore');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

function matchesEasIgnore(relPath, patterns) {
  // Minimal matcher for exact paths and simple trailing /** globs used in .easignore.
  for (const pat of patterns) {
    if (pat === relPath) return true;
    if (pat.endsWith('/**')) {
      const prefix = pat.slice(0, -3);
      if (relPath === prefix || relPath.startsWith(`${prefix}/`)) return true;
    }
    if (pat.startsWith('**/') && relPath.endsWith(pat.slice(3))) return true;
  }
  return false;
}

export function assertEasArchiveGitSha({ expected = null, env = process.env } = {}) {
  if (!fs.existsSync(PREVIEW_APP_GIT_SHA_FILE)) {
    throw new Error(`Missing ${REL_SHA_FILE} — cannot embed provenance in EAS archive`);
  }
  const raw = fs.readFileSync(PREVIEW_APP_GIT_SHA_FILE, 'utf8').trim().toLowerCase();
  if (expected) {
    if (!FULL_SHA.test(expected)) {
      throw new Error(`--expected must be a 40-char lowercase hex SHA (got ${expected})`);
    }
    if (raw !== expected) {
      throw new Error(`${REL_SHA_FILE} content ${raw} != expected ${expected}`);
    }
  } else if (!(FULL_SHA.test(raw) || raw === 'local')) {
    throw new Error(`${REL_SHA_FILE} must be a full SHA or "local" (got ${JSON.stringify(raw)})`);
  }

  if (isIgnoredByGit(REL_SHA_FILE)) {
    throw new Error(
      `${REL_SHA_FILE} is gitignored — EAS archive would exclude it ` +
        `(this caused DIAG embed of workflow GITHUB_SHA on run 48697506307)`,
    );
  }
  const easPatterns = easIgnorePatterns();
  if (matchesEasIgnore(REL_SHA_FILE, easPatterns)) {
    throw new Error(`${REL_SHA_FILE} is listed in .easignore — EAS archive would exclude it`);
  }

  // Document the previous failure mode: legacy path must stay ignored if present.
  if (LEGACY_CI_GIT_SHA_FILE) {
    const legacyRel = path.relative(root, LEGACY_CI_GIT_SHA_FILE).split(path.sep).join('/');
    if (fs.existsSync(LEGACY_CI_GIT_SHA_FILE) && !isIgnoredByGit(legacyRel)) {
      console.warn(
        `[warn] legacy ${legacyRel} exists and is NOT gitignored; prefer ${REL_SHA_FILE}`,
      );
    }
  }

  const resolved = String(resolveGitSha(env) || '').trim().toLowerCase();
  if (FULL_SHA.test(raw) && resolved !== raw) {
    throw new Error(
      `resolveGitSha()=${resolved} does not prefer archive file ${REL_SHA_FILE}=${raw}`,
    );
  }

  const profile = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')).build.preview;
  const profileSha = String(profile?.env?.ANYCHESS_PREVIEW_APP_GIT_SHA || '').trim().toLowerCase();
  if (FULL_SHA.test(raw)) {
    if (!FULL_SHA.test(profileSha)) {
      throw new Error(
        'eas.json build.preview.env.ANYCHESS_PREVIEW_APP_GIT_SHA missing — ' +
          'inject the app commit into the profile before eas --local so the worker inherits it',
      );
    }
    if (profileSha !== raw) {
      throw new Error(
        `eas.json ANYCHESS_PREVIEW_APP_GIT_SHA ${profileSha} != ${REL_SHA_FILE} ${raw}`,
      );
    }
  }

  return {
    file: REL_SHA_FILE,
    content: raw,
    resolved,
    profileSha: profileSha || null,
    gitIgnored: false,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { expected } = parseArgs(process.argv);
    const result = assertEasArchiveGitSha({ expected });
    console.log(
      `[anychess preview] EAS archive gitSha preflight OK file=${result.file} ` +
        `content=${result.content} resolved=${result.resolved} profile=${result.profileSha}`,
    );
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}
