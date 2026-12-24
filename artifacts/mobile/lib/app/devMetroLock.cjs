/**
 * Lock Metro to AnyChess Dev before Expo reads the config.
 * Preview bundling uses export:embed, not this Metro server lock.
 */
const path = require('node:path');
const { assertSqlitePreviewEnv } = require('./sqlitePreviewEnv.cjs');
const { DEV } = require('./androidIdentity.cjs');

function lockDevMetroEnv(env = process.env, mobileRoot) {
  if (env.ANYCHESS_VARIANT && env.ANYCHESS_VARIANT !== 'development') {
    throw new Error(`[anychess] Metro is locked to AnyChess Dev. Refusing ANYCHESS_VARIANT=${env.ANYCHESS_VARIANT}`);
  }
  if (env.EXPO_PUBLIC_APP_CLIENT && env.EXPO_PUBLIC_APP_CLIENT !== 'dev') {
    throw new Error(
      `[anychess] Metro is locked to AnyChess Dev. Refusing EXPO_PUBLIC_APP_CLIENT=${env.EXPO_PUBLIC_APP_CLIENT}`,
    );
  }
  env.ANYCHESS_VARIANT = 'development';
  env.EXPO_PUBLIC_APP_CLIENT = 'dev';
  env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'development';
  env.EXPO_NO_TELEMETRY = env.EXPO_NO_TELEMETRY || '1';
  env.ANYCHESS_METRO_LOCK = 'dev';
  if (mobileRoot) {
    env.EXPO_ROUTER_APP_ROOT = path.resolve(mobileRoot, 'sqlitePreview/app');
  }
  assertSqlitePreviewEnv(env);
  return {
    packageName: DEV.package,
    scheme: DEV.scheme,
    metroScheme: DEV.metroScheme,
    tunnel: env.ANYCHESS_METRO_TUNNEL !== '0',
  };
}

function isMetroServerLaunch(argv = process.argv) {
  const joined = argv.join(' ');
  return /\bstart\b/.test(joined) && !/\bexport(?::embed)?\b/.test(joined);
}

module.exports = { lockDevMetroEnv, isMetroServerLaunch };
