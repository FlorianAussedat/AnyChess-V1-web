const { resolveAndroidVariant } = require('./lib/app/androidVariants.cjs');
const { assertSqlitePreviewEnv } = require('./lib/app/sqlitePreviewEnv.cjs');

/** Metro and local builds default to the development client. */
module.exports = () => {
  assertSqlitePreviewEnv(process.env);
  const variant = process.env.ANYCHESS_VARIANT === 'preview' ? 'preview' : 'development';
  return resolveAndroidVariant(variant);
};
