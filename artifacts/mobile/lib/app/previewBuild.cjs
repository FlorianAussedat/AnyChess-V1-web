const PUBLIC_PROJECT_URL = 'https://zqfxnzwtptepulmgpxhb.supabase.co';
const CONFIRM_PAGE_URL = 'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm';
const PUBLIC_VARIABLES = new Set(['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_APP_CLIENT', 'EXPO_PUBLIC_AUTH_CONFIRM_URL']);

/** Build-time only. Never include this Node helper in the application bundle. */
function validatePreviewPublicEnv(env) {
  const errors = [];
  if (env.ANYCHESS_VARIANT !== 'preview') errors.push('ANYCHESS_VARIANT must be preview');
  if (env.EXPO_PUBLIC_APP_CLIENT !== 'preview') errors.push('EXPO_PUBLIC_APP_CLIENT must be preview');
  if (env.EXPO_PUBLIC_SUPABASE_URL) errors.push('Preview 0.1.0 must not embed a Supabase URL');
  if (env.EXPO_PUBLIC_SUPABASE_ANON_KEY) errors.push('Preview 0.1.0 must not embed a Supabase anon key');
  if (env.EXPO_PUBLIC_AUTH_CONFIRM_URL) errors.push('Preview 0.1.0 must not embed a confirmation URL');
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('EXPO_PUBLIC_')) continue;
    if (name === 'EXPO_PUBLIC_APP_CLIENT' || name === 'EXPO_PUBLIC_ANYCHESS_VARIANT') continue;
    if (/SECRET|PASSWORD|SERVICE_ROLE|DEEPL|ADMIN|TOKEN|SUPABASE/i.test(name) ||
        /sb_secret_|service_role|DEEPL_API_KEY/i.test(String(value))) {
      errors.push(`Forbidden public credential variable: ${name}`);
    }
  }
  if (errors.length) throw new Error(`[anychess preview] ${errors.join('; ')}. Values omitted.`);
  return { projectMatches: false, anonRole: false, sqliteOffline: true };
}
/** Preview is a bundled release, not an EAS Update client. No filesystem or native work. */
function assertPreviewWithoutOta(profile, config, manifest) {
  if (Object.hasOwn(profile, 'channel') || profile.extends) {
    throw new Error('Preview must not configure an EAS Update channel or inherit one');
  }
  if (config.updates?.enabled !== false || config.updates?.url || config.runtimeVersion ||
      config.extra?.easUpdateChannel) {
    throw new Error('Preview must disable OTA and omit update URL, runtimeVersion and channel metadata');
  }
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (manifest[section]?.['expo-updates']) throw new Error('Preview must not install expo-updates');
  }
  if ((config.plugins || []).some(plugin => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-updates')) {
    throw new Error('Preview must not configure the expo-updates plugin');
  }
}
module.exports = { validatePreviewPublicEnv, assertPreviewWithoutOta, PUBLIC_PROJECT_URL, CONFIRM_PAGE_URL };
