const { getDefaultConfig } = require('expo/metro-config');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { assertSqlitePreviewEnv } = require('./lib/app/sqlitePreviewEnv.cjs');

/**
 * Expo reads .env once, before this file, and does not override variables
 * already present in the shell. Fill the public Supabase URL and anon key
 * from the gitignored .env, the management API when its token works, or the
 * public anon key recovered from the V0.0.6 standalone APK.
 * A refused management token is not a client key and is never written here.
 */
function applyPublicSupabaseEnv(root) {
  const file = path.join(root, '.env');
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  let applied = 0;
  for (const line of text.split('\n')) {
    const match = line.match(/^(EXPO_PUBLIC_SUPABASE_URL|EXPO_PUBLIC_SUPABASE_ANON_KEY)=(.*)$/);
    if (!match || !match[2].trim()) continue;
    if (/service_role|sb_secret_|DEEPL/i.test(match[2])) continue;
    process.env[match[1]] = match[2].trim();
    applied += 1;
  }
  return applied === 2;
}

function ensurePublicSupabaseEnv(root) {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (url && anon) return;
  const script = path.join(root, 'scripts', 'ensure-supabase-public-env.mjs');
  if (fs.existsSync(script)) {
    const result = spawnSync(process.execPath, [script], {
      cwd: root,
      env: process.env,
      encoding: 'utf8',
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.status !== 0) {
      const detail = (result.stderr || '').trim();
      if (detail) process.stderr.write(`${detail}\n`);
      console.warn(
        '[anychess] Public Supabase URL or anon key is still missing. The account form stays hidden. The management token is not a client key.',
      );
    }
  }
  applyPublicSupabaseEnv(root);
}

function applyOfflineOnlyBundleEnv() {
  if (assertSqlitePreviewEnv(process.env, __dirname)) {
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL;
    delete process.env.EXPO_PUBLIC_PGN_TRANSLATE_URL;
    delete process.env.EXPO_PUBLIC_DOMAIN;
    return true;
  }
  const client = String(process.env.EXPO_PUBLIC_APP_CLIENT || '')
    .trim()
    .toLowerCase();
  const variant = String(process.env.ANYCHESS_VARIANT || '')
    .trim()
    .toLowerCase();
  // Honour committed offline env files when Gradle/Metro inherit a thin env.
  if (!client && !variant) {
    try {
      const rehearsalText = fs.readFileSync(path.join(__dirname, '.env.rehearsal'), 'utf8');
      if (/^EXPO_PUBLIC_APP_CLIENT\s*=\s*rehearsal\s*$/m.test(rehearsalText)) {
        process.env.EXPO_PUBLIC_APP_CLIENT = 'rehearsal';
        process.env.ANYCHESS_VARIANT = 'rehearsal';
      }
    } catch {
      // optional
    }
  }
  if (
    !process.env.EXPO_PUBLIC_APP_CLIENT?.trim() &&
    !process.env.ANYCHESS_VARIANT?.trim()
  ) {
    try {
      const text = fs.readFileSync(path.join(__dirname, '.env.storagelab'), 'utf8');
      if (/^EXPO_PUBLIC_APP_CLIENT\s*=\s*storagelab\s*$/m.test(text)) {
        process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
        process.env.ANYCHESS_VARIANT = 'storagelab';
      }
    } catch {
      // optional
    }
  }
  if (
    !process.env.EXPO_PUBLIC_APP_CLIENT?.trim() &&
    !process.env.ANYCHESS_VARIANT?.trim()
  ) {
    try {
      const text = fs.readFileSync(path.join(__dirname, '.env.sqlitepreview'), 'utf8');
      if (/^EXPO_PUBLIC_APP_CLIENT\s*=\s*sqlitepreview\s*$/m.test(text)) {
        process.env.EXPO_PUBLIC_APP_CLIENT = 'sqlitepreview';
        process.env.ANYCHESS_VARIANT = 'sqlitepreview';
      }
    } catch {
      // optional
    }
  }
  if (
    process.env.ANYCHESS_VARIANT === 'storagelab' ||
    process.env.EXPO_PUBLIC_APP_CLIENT === 'storagelab'
  ) {
    // Storage Lab is offline-only: never inject product Supabase credentials.
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL;
    delete process.env.EXPO_PUBLIC_PGN_TRANSLATE_URL;
    delete process.env.EXPO_PUBLIC_DOMAIN;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
    process.env.ANYCHESS_VARIANT = 'storagelab';
    return true;
  }
  if (
    process.env.ANYCHESS_VARIANT === 'rehearsal' ||
    process.env.EXPO_PUBLIC_APP_CLIENT === 'rehearsal'
  ) {
    // Product rehearsal APK is offline-only: never inject or recover product hosts.
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL;
    delete process.env.EXPO_PUBLIC_PGN_TRANSLATE_URL;
    delete process.env.EXPO_PUBLIC_DOMAIN;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'rehearsal';
    process.env.ANYCHESS_VARIANT = 'rehearsal';
    process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'rehearsal';
    return true;
  }
  return false;
}

if (applyOfflineOnlyBundleEnv()) {
  // storagelab / rehearsal env locked above — no public Supabase recovery
} else if (process.env.ANYCHESS_VARIANT === 'preview') {
  // Preview must never silently fall back to another project or Auth client.
  require('./lib/app/previewBuild.cjs').validatePreviewPublicEnv(process.env);
} else {
  ensurePublicSupabaseEnv(__dirname);
}

/**
 * AnyChess Dev Metro bundle. Production export (standalone) is left alone:
 * it keeps the function URL unless EXPO_PUBLIC_AUTH_CONFIRM_URL is already set,
 * and it does not receive client=dev.
 */
function applyDevConfirmBundleEnv() {
  if (
    process.env.ANYCHESS_VARIANT === 'storagelab' ||
    process.env.EXPO_PUBLIC_APP_CLIENT === 'storagelab' ||
    process.env.ANYCHESS_VARIANT === 'rehearsal' ||
    process.env.EXPO_PUBLIC_APP_CLIENT === 'rehearsal' ||
    process.env.ANYCHESS_VARIANT === 'sqlitepreview' ||
    process.env.EXPO_PUBLIC_APP_CLIENT === 'sqlitepreview'
  ) {
    return;
  }
  const production =
    process.env.NODE_ENV === 'production' && process.env.EAS_BUILD_PROFILE !== 'development';
  if (production) return;
  if (!process.env.EXPO_PUBLIC_APP_CLIENT?.trim()) {
    process.env.EXPO_PUBLIC_APP_CLIENT = 'dev';
  }
  if (
    process.env.EXPO_PUBLIC_APP_CLIENT.trim().toLowerCase() === 'dev' &&
    !process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL?.trim()
  ) {
    process.env.EXPO_PUBLIC_AUTH_CONFIRM_URL =
      'https://sparkly-paprenjak-65f499.netlify.app/auth/confirm';
  }
}

applyDevConfirmBundleEnv();

// Inline ANYCHESS_VARIANT for index.js compile-time branch (Expo only inlines EXPO_PUBLIC_*).
if (process.env.ANYCHESS_VARIANT === 'storagelab') {
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'storagelab';
}
if (process.env.ANYCHESS_VARIANT === 'rehearsal') {
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'rehearsal';
}
if (process.env.ANYCHESS_VARIANT === 'sqlitepreview') {
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'sqlitepreview';
}

const config = getDefaultConfig(__dirname);

const asyncHooksShim = require('node:path').resolve(__dirname, 'lib/sqlitePreview/asyncHooksShim.ts');
const metroResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'node:async_hooks' || moduleName === 'async_hooks') {
    return { filePath: asyncHooksShim, type: 'sourceFile' };
  }
  if (metroResolve) return metroResolve(context, moduleName, platform);
  return context.resolveRequest(context, moduleName, platform);
};

if (process.env.ANYCHESS_VARIANT === 'sqlitepreview') {
  process.env.EXPO_ROUTER_APP_ROOT = require('node:path').resolve(__dirname, 'sqlitePreview/app');
  const guestAsyncStorage = require('node:path').resolve(__dirname, 'lib/sqlitePreview/guestAsyncStorage.ts');
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName === '@react-native-async-storage/async-storage') {
      return { filePath: guestAsyncStorage, type: 'sourceFile' };
    }
    if (moduleName === 'node:async_hooks' || moduleName === 'async_hooks') {
      return { filePath: asyncHooksShim, type: 'sourceFile' };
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
}

const API_PORT = Number(process.env.ANYCHESS_API_PORT || 8080);

/**
 * Dev-only: forward /api/* to the local AnyChess API (DeepL proxy on 8080)
 * so an Expo tunnel/dev-client can reach POST /api/pgn-comments/translate.
 */
function proxyApi(req, res) {
  const headers = { ...req.headers, host: `127.0.0.1:${API_PORT}` };
  const upstream = http.request(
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
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'offline', backend: 'not_configured' }));
  });
  req.pipe(upstream);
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
