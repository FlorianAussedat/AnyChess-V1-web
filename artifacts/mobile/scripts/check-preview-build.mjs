/** Read-only readiness check. No authentication, project creation, or .env writes. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { validatePreviewPublicEnv, assertPreviewWithoutOta } = require('../lib/app/previewBuild.cjs');
const { resolveAndroidVariant } = require('../lib/app/androidVariants.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function checkPreviewBuild({ env = process.env, local = false, requireEas = false, hook = false } = {}) {
  if (hook && env.EAS_BUILD_PROFILE !== 'preview') return { skipped: true };
  const profile = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')).build.preview;
  const selected = { ...env };
  if (local) {
    for (const [key, value] of Object.entries(profile.env)) if (!selected[key]) selected[key] = value;
  }
  if (!selected.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
    const anonSource = fs.readFileSync(path.join(root, 'scripts/public-supabase-anon.mjs'), 'utf8');
    const anon = anonSource.match(/RECOVERED_PUBLIC_ANON_JWT =\s*'([^']+)'/)?.[1];
    if (anon) selected.EXPO_PUBLIC_SUPABASE_ANON_KEY = anon;
  }
  validatePreviewPublicEnv(selected);
  if (profile.developmentClient !== false || profile.environment !== 'preview' ||
      profile.credentialsSource !== 'local' || profile.android.buildType !== 'apk') {
    throw Error('Invalid Preview EAS profile');
  }
  const config = resolveAndroidVariant('preview', selected).expo;
  if (config.android.package !== 'com.anychess.next.preview' || config.version !== '0.1.0' ||
      config.android.versionCode !== 1 || config.scheme !== 'anychessnextpreview' ||
      config.slug !== 'anychess') {
    throw Error('Preview identity is not the 0.1.0 next lineage');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assertPreviewWithoutOta(profile, config, manifest);
  const associated = Boolean(config.extra.eas?.projectId && config.owner);
  if ((hook || requireEas) && !associated) throw Error('Configure ANYCHESS_PREVIEW_EAS_PROJECT_ID and ANYCHESS_PREVIEW_EAS_OWNER before EAS Build');
  return { skipped: false, associated };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = checkPreviewBuild({ local: process.argv.includes('--local'), hook: process.argv.includes('--eas-hook'), requireEas: process.argv.includes('--require-eas') });
    if (!result.skipped) {
      console.log('[anychess preview] SQLite Preview identity and public auth settings verified locally; no remote validation performed.');
      console.log(`[anychess preview] EAS association ${result.associated ? 'configured (authorization not checked)' : 'pending'}.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
