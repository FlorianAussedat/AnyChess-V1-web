/**
 * Lot 03 remote slots. Distinct per Android identity.
 * This file names the variables and schemes only. It does not create a
 * Supabase project and it does not store keys or live URLs.
 */
const { PREVIEW, DEV } = require('./androidIdentity.cjs');

const REMOTE = {
  development: {
    variant: 'development',
    client: 'dev',
    package: DEV.package,
    scheme: DEV.scheme,
    metroScheme: DEV.metroScheme,
    authClient: 'dev',
    envFile: '.env.development',
    urlVar: 'EXPO_PUBLIC_SUPABASE_URL',
    anonVar: 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    confirmVar: 'EXPO_PUBLIC_AUTH_CONFIRM_URL',
    redirectScheme: DEV.metroScheme,
    redirectPackage: DEV.package,
  },
  preview: {
    variant: 'preview',
    client: 'preview',
    package: PREVIEW.package,
    scheme: PREVIEW.scheme,
    metroScheme: PREVIEW.scheme,
    authClient: 'preview',
    envFile: '.env.preview',
    urlVar: 'EXPO_PUBLIC_SUPABASE_URL',
    anonVar: 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    confirmVar: 'EXPO_PUBLIC_AUTH_CONFIRM_URL',
    redirectScheme: PREVIEW.scheme,
    redirectPackage: PREVIEW.package,
  },
};

function remoteForVariant(variant) {
  const remote = REMOTE[variant];
  if (!remote) throw new Error(`Unknown remote variant: ${variant}`);
  return remote;
}

module.exports = { REMOTE, remoteForVariant };
