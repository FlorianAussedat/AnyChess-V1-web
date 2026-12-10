#!/usr/bin/env node
/**
 * Download pinned Vosk small FR/EN archives into android assets.
 * Gitignored; fetched at Gradle preBuild so Preview APKs ship offline-ready.
 */
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const here = dirname(fileURLToPath(import.meta.url));
const moduleRoot = join(here, '..');
const manifest = JSON.parse(readFileSync(join(here, 'vosk-models-manifest.json'), 'utf8'));
const cacheDir = join(moduleRoot, '.cache');
const assetDir = join(moduleRoot, 'android/src/main/assets/vosk');
const metaPath = join(moduleRoot, 'android/vosk-models.version');

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`);
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

function expectedMeta() {
  return manifest.models.map((m) => `${m.id}:${m.sha256}:${m.downloadBytes}`).join('\n');
}

function assetsReady() {
  if (!existsSync(metaPath)) return false;
  if (readFileSync(metaPath, 'utf8').trim() !== expectedMeta()) return false;
  return manifest.models.every((model) => {
    const dest = join(assetDir, model.assetName);
    return existsSync(dest) && statSync(dest).size === model.downloadBytes;
  });
}

async function ensureModel(model) {
  const cacheZip = join(cacheDir, model.assetName);
  const destZip = join(assetDir, model.assetName);
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(assetDir, { recursive: true });

  let needDownload = true;
  if (existsSync(cacheZip)) {
    const actual = await sha256File(cacheZip);
    if (actual === model.sha256 && statSync(cacheZip).size === model.downloadBytes) {
      needDownload = false;
      console.log(`[vosk-asr] cache hit ${model.id} (${model.downloadBytes} bytes)`);
    } else {
      console.warn(`[vosk-asr] cache mismatch for ${model.id}, re-downloading`);
      rmSync(cacheZip, { force: true });
    }
  }

  if (needDownload) {
    console.log(`[vosk-asr] downloading ${model.id} from ${model.url}`);
    await download(model.url, cacheZip);
  }

  const hash = await sha256File(cacheZip);
  if (hash !== model.sha256) {
    rmSync(cacheZip, { force: true });
    throw new Error(`[vosk-asr] SHA-256 mismatch for ${model.id}: got ${hash}`);
  }
  if (statSync(cacheZip).size !== model.downloadBytes) {
    throw new Error(
      `[vosk-asr] size mismatch for ${model.id}: got ${statSync(cacheZip).size}, expected ${model.downloadBytes}`,
    );
  }

  await pipeline(createReadStream(cacheZip), createWriteStream(destZip));
  console.log(`[vosk-asr] installed asset vosk/${model.assetName}`);
}

async function main() {
  if (assetsReady()) {
    const total = manifest.models.reduce((sum, m) => sum + m.downloadBytes, 0);
    console.log(`[vosk-asr] bundled models already present (${total} bytes)`);
    return;
  }
  for (const model of manifest.models) {
    await ensureModel(model);
  }
  writeFileSync(metaPath, `${expectedMeta()}\n`);
  const total = manifest.models.reduce((sum, m) => sum + m.downloadBytes, 0);
  console.log(`[vosk-asr] ready: FR+EN assets totaling ${total} bytes (~${(total / 1e6).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
