/**
 * SQLite Essai identity lock.
 * A sqlitepreview flag on only one side, or paired with another variant, is refused.
 * The historical rehearsal fallback stays in Metro for builds that never mention sqlitepreview.
 */
const fs = require('fs');
const path = require('path');

function norm(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function readEnvFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function fileDeclaresSqlitePreview(text) {
  return (
    /^EXPO_PUBLIC_APP_CLIENT\s*=\s*sqlitepreview\s*$/m.test(text) &&
    /^ANYCHESS_VARIANT\s*=\s*sqlitepreview\s*$/m.test(text)
  );
}

function sqlitePreviewRequested(env, mobileRoot) {
  const variant = norm(env.ANYCHESS_VARIANT);
  const client = norm(env.EXPO_PUBLIC_APP_CLIENT);
  if (variant === 'sqlitepreview' || client === 'sqlitepreview') return true;
  if (!variant && !client && mobileRoot) {
    return fileDeclaresSqlitePreview(readEnvFile(path.join(mobileRoot, '.env')));
  }
  return false;
}

function assertSqlitePreviewEnv(env, mobileRoot) {
  const variant = norm(env.ANYCHESS_VARIANT);
  const client = norm(env.EXPO_PUBLIC_APP_CLIENT);
  const requested = sqlitePreviewRequested(env, mobileRoot);
  if (!requested) return false;
  if (variant && variant !== 'sqlitepreview') {
    throw new Error(
      `sqlitepreview_variant_mismatch: ANYCHESS_VARIANT=${variant} EXPO_PUBLIC_APP_CLIENT=${client || '(empty)'}`,
    );
  }
  if (client && client !== 'sqlitepreview') {
    throw new Error(
      `sqlitepreview_variant_mismatch: ANYCHESS_VARIANT=${variant || '(empty)'} EXPO_PUBLIC_APP_CLIENT=${client}`,
    );
  }
  env.ANYCHESS_VARIANT = 'sqlitepreview';
  env.EXPO_PUBLIC_APP_CLIENT = 'sqlitepreview';
  env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'sqlitepreview';
  return true;
}

module.exports = {
  assertSqlitePreviewEnv,
  sqlitePreviewRequested,
  fileDeclaresSqlitePreview,
};
