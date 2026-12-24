const { getDefaultConfig } = require('expo/metro-config');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { assertSqlitePreviewEnv } = require('./lib/app/sqlitePreviewEnv.cjs');
const { lockDevMetroEnv, isMetroServerLaunch } = require('./lib/app/devMetroLock.cjs');

/**
 * Preview and Dev share the qualified SQLite product stack.
 * Public auth settings may be present. Service credentials and translation
 * endpoints stay out of the bundle. AsyncStorage resolves to the SQLite guest adapter.
 */
function applySqliteProductBundleEnv() {
  if (isMetroServerLaunch()) {
    lockDevMetroEnv(process.env, __dirname);
  } else {
    assertSqlitePreviewEnv(process.env);
  }
  if (!String(process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim()) {
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://zqfxnzwtptepulmgpxhb.supabase.co';
  }
  if (!String(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim()) {
    const anonSource = fs.readFileSync(path.join(__dirname, 'scripts/public-supabase-anon.mjs'), 'utf8');
    const anon = anonSource.match(/RECOVERED_PUBLIC_ANON_JWT =\s*'([^']+)'/)?.[1];
    if (anon) process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = anon;
  }
  if (!String(process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL || '').trim()) {
    process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL = 'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm';
  }
  delete process.env.EXPO_PUBLIC_PGN_TRANSLATE_URL;
  delete process.env.EXPO_PUBLIC_DOMAIN;
}

applySqliteProductBundleEnv();

const config = getDefaultConfig(__dirname);

process.env.EXPO_ROUTER_APP_ROOT = path.resolve(__dirname, 'sqlitePreview/app');
const guestAsyncStorage = path.resolve(__dirname, 'lib/sqlitePreview/guestAsyncStorage.ts');
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@react-native-async-storage/async-storage') {
    return { filePath: guestAsyncStorage, type: 'sourceFile' };
  }
  if (
    moduleName.includes('StorageLabScreen') ||
    moduleName.includes('storageLab/nativeRunner') ||
    moduleName.includes('storageLab/entry') ||
    (moduleName.includes('app/_layout') && !moduleName.includes('sqlitePreview'))
  ) {
    throw new Error(`sqlitepreview_forbidden_module:${moduleName}`);
  }
  if (upstream) return upstream(context, moduleName, platform);
  return context.resolveRequest(context, moduleName, platform);
};

const API_PORT = Number(process.env.ANYCHESS_API_PORT || 8080);

function proxyApi(req, res) {
  const headers = { ...req.headers, host: `127.0.0.1:${API_PORT}` };
  const upstreamRequest = http.request(
    {
      hostname: '127.0.0.1',
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (incoming) => {
      res.writeHead(incoming.statusCode || 502, incoming.headers);
      incoming.pipe(res);
    },
  );
  upstreamRequest.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'offline', backend: 'not_configured' }));
  });
  req.pipe(upstreamRequest);
}

const previousEnhance = config.server?.enhanceMiddleware;
config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, server) => {
    const inner = previousEnhance ? previousEnhance(middleware, server) : middleware;
    return (req, res, next) => {
      if (typeof req.url === 'string' && req.url.startsWith('/api/')) {
        proxyApi(req, res);
        return;
      }
      return inner(req, res, next);
    };
  },
};

module.exports = config;
