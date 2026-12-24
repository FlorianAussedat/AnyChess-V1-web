/**
 * SQLite product identity lock for AnyChess Preview and AnyChess Dev.
 * Empty env defaults to Dev. Any other variant or a split identity is refused.
 */
function norm(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function expectedClient(variant) {
  if (variant === 'preview') return 'preview';
  if (variant === 'development') return 'dev';
  return null;
}

function sqlitePreviewRequested(env) {
  const variant = norm(env.ANYCHESS_VARIANT);
  const client = norm(env.EXPO_PUBLIC_APP_CLIENT);
  return variant === 'preview' || variant === 'development' || client === 'preview' || client === 'dev';
}

function assertSqlitePreviewEnv(env) {
  let variant = norm(env.ANYCHESS_VARIANT);
  let client = norm(env.EXPO_PUBLIC_APP_CLIENT);
  if (!variant && !client) {
    variant = 'development';
    client = 'dev';
  }
  const resolvedVariant = variant || (client === 'dev' ? 'development' : client === 'preview' ? 'preview' : '');
  const resolvedClient = client || expectedClient(resolvedVariant);
  if (!expectedClient(resolvedVariant) || expectedClient(resolvedVariant) !== resolvedClient) {
    throw new Error(
      `sqlitepreview_variant_mismatch: ANYCHESS_VARIANT=${variant || '(empty)'} EXPO_PUBLIC_APP_CLIENT=${client || '(empty)'}`,
    );
  }
  env.ANYCHESS_VARIANT = resolvedVariant;
  env.EXPO_PUBLIC_APP_CLIENT = resolvedClient;
  env.EXPO_PUBLIC_ANYCHESS_VARIANT = resolvedVariant;
  return true;
}

module.exports = {
  assertSqlitePreviewEnv,
  sqlitePreviewRequested,
};
