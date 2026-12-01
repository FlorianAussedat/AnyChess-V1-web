/**
 * Submit an EAS Preview APK build (com.anychess.preview) and optionally wait.
 *
 * Usage:
 *   node scripts/build-preview-apk.mjs
 *   node scripts/build-preview-apk.mjs --no-wait
 *
 * Requires EXPO_TOKEN (or an interactive eas login). Never regenerates credentials.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ID = 'f42b44f4-73ce-4752-82d9-38d12f094d55';
const wait = !process.argv.includes('--no-wait');

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: MOBILE_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const easDir = path.join(MOBILE_ROOT, '.eas');
fs.mkdirSync(easDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(
  path.join(easDir, 'project.json'),
  JSON.stringify({ projectId: PROJECT_ID }) + '\n',
  { mode: 0o600 },
);

run(process.execPath, [path.join(MOBILE_ROOT, 'scripts', 'ensure-supabase-public-env.mjs')]);

function loadDotEnv() {
  const envPath = path.join(MOBILE_ROOT, '.env');
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match) out[match[1]] = match[2];
  }
  return out;
}

const env = {
  ...loadDotEnv(),
  ANYCHESS_VARIANT: 'preview',
  ANYCHESS_PREVIEW_EAS_OWNER: 'anychess',
  ANYCHESS_PREVIEW_EAS_PROJECT_ID: PROJECT_ID,
  EXPO_PUBLIC_APP_CLIENT: 'preview',
  EXPO_PUBLIC_AUTH_CONFIRM_URL: 'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm',
};

run(process.execPath, [path.join(MOBILE_ROOT, 'scripts', 'check-preview-build.mjs'), '--local'], env);

const args = [
  '--yes',
  'eas-cli@latest',
  'build',
  '-p',
  'android',
  '--profile',
  'preview',
  '--non-interactive',
  '--freeze-credentials',
  '--message',
  'AnyChess Preview autonomous APK',
];
if (wait) args.push('--wait');
else args.push('--no-wait');

run('npx', args, env);
console.log('[anychess] Preview EAS build submitted. Verify cert 83:CB:68… before publishing.');
