/**
 * Start Metro for AnyChess Dev.
 *
 * The process locks the development identity before Expo reads the config.
 * A Preview environment is refused. Tunnel mode is the default so a Pixel can
 * reach Metro when the editor runs in a remote workspace.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { lockDevMetroEnv } = require('../lib/app/devMetroLock.cjs');

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
let locked;
try {
  locked = lockDevMetroEnv(env, mobileRoot);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const args = ['exec', 'expo', 'start', '--dev-client'];
if (locked.tunnel) args.push('--tunnel');
if (env.PORT) args.push('--port', String(env.PORT));

console.log('[anychess] AnyChess Dev Metro');
console.log(`[anychess] package ${locked.packageName}`);
console.log(`[anychess] scheme ${locked.scheme} / ${locked.metroScheme}`);
console.log('[anychess] Fast Refresh is enabled. JavaScript changes do not require a new APK.');
console.log('[anychess] On the Pixel: open AnyChess Dev, then scan the QR code or paste the exp+anychessnextdev:// URL.');
if (locked.tunnel) {
  console.log('[anychess] Tunnel is on, including when Metro runs in a remote Cursor workspace.');
} else {
  console.log('[anychess] Tunnel is off (ANYCHESS_METRO_TUNNEL=0). The phone must reach this machine directly.');
}

const child = spawn('pnpm', args, {
  stdio: 'inherit',
  env,
  cwd: mobileRoot,
  shell: process.platform === 'win32',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
