/**
 * Node stand-in for the SQLite Essai Metro resolver.
 * AsyncStorage resolves to guestAsyncStorage, as metro.config.js does when
 * ANYCHESS_VARIANT is sqlitepreview.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const guestAsyncStorage = join(root, 'lib/sqlitePreview/guestAsyncStorage.ts');

function fileCandidate(base) {
  const candidates = [`${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx')];
  if (existsSync(base) && statSync(base).isFile()) candidates.unshift(base);
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

function rewriteBare(specifier) {
  if (!specifier.startsWith('@/')) return null;
  return fileCandidate(join(root, specifier.slice(2)));
}

function rewriteRelative(specifier, parentURL) {
  if (!parentURL || !(specifier.startsWith('./') || specifier.startsWith('../'))) return null;
  if (/\.(tsx?|jsx?|mjs|cjs|json)$/.test(specifier)) return null;
  const parent = fileURLToPath(parentURL.split('?')[0]);
  return fileCandidate(resolvePath(dirname(parent), specifier));
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@react-native-async-storage/async-storage') {
    return { url: pathToFileURL(guestAsyncStorage).href, shortCircuit: true };
  }
  if (specifier === 'expo-crypto') {
    return {
      url: pathToFileURL(join(root, 'lib/personalBackup/__tests__/shims/expoCrypto.ts')).href,
      shortCircuit: true,
    };
  }
  const found = rewriteBare(specifier) ?? rewriteRelative(specifier, context.parentURL);
  if (found) {
    return {
      url: pathToFileURL(found).href,
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !url.split('?')[0].endsWith('.tsx')) {
    return nextLoad(url, context);
  }
  const path = fileURLToPath(url);
  const source = readFileSync(path, 'utf8');
  const result = transformSync(source, {
    loader: 'tsx',
    format: 'esm',
    sourcefile: path,
    jsx: 'automatic',
  });
  return {
    format: 'module',
    source: result.code,
    shortCircuit: true,
  };
}
