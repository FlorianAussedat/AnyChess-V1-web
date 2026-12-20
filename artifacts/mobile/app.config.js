const { resolveAndroidVariant } = require('./lib/app/androidVariants.cjs');
const { assertSqlitePreviewEnv } = require('./lib/app/sqlitePreviewEnv.cjs');

/** Metro and local builds default to the development client. */
module.exports = () => {
  if (assertSqlitePreviewEnv(process.env, __dirname)) {
    return resolveAndroidVariant('sqlitepreview');
  }
  const requested = process.env.ANYCHESS_VARIANT;
  const variant =
    requested === 'standalone' ||
    requested === 'stable' ||
    requested === 'preview' ||
    requested === 'storagelab' ||
    requested === 'rehearsal' ||
    requested === 'sqlitepreview'
      ? requested
      : 'development';
  return resolveAndroidVariant(variant);
};
