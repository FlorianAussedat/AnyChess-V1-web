import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  sha256Hex,
  utf8ByteLength,
  probeSha256Backend,
} from '../../personalBackup/integrity.ts';
import { SHA256_VECTORS } from '../sha256Vectors.ts';
import { safeFailure } from '../../gameLibrary/sqlite/migrationSource.ts';

describe('SHA-256 cross-platform digests', () => {
  it('matches Node crypto for empty/ascii/unicode/emoji/large vectors', async () => {
    for (const v of SHA256_VECTORS) {
      const node = createHash('sha256').update(v.text, 'utf8').digest('hex');
      assert.equal(node, v.hex, v.label);
      assert.equal(await sha256Hex(v.text), v.hex, `sha256Hex ${v.label}`);
      assert.equal(utf8ByteLength(v.text), v.utf8Bytes, `utf8 ${v.label}`);
    }
  });

  it('reports an available backend under Node', async () => {
    const api = await probeSha256Backend();
    assert.equal(api.textEncoder, true);
    assert.ok(api.backend === 'webcrypto' || api.backend === 'node-crypto');
    assert.notEqual(api.backend, 'unavailable');
  });

  it('maps sha256_unavailable to protective unreadable via safeFailure', () => {
    assert.equal(safeFailure(new Error('sha256_unavailable')), 'unreadable');
  });

  it('ships an Expo Crypto adapter and keeps node:crypto dynamic-only', async () => {
    const fs = await import('node:fs');
    const integrity = fs.readFileSync(
      fileURLToPath(new URL('../../personalBackup/integrity.ts', import.meta.url).href),
      'utf8',
    );
    const expo = fs.readFileSync(
      fileURLToPath(new URL('../../personalBackup/sha256Expo.ts', import.meta.url).href),
      'utf8',
    );
    assert.match(integrity, /sha256Expo/);
    assert.match(expo, /expo-crypto/);
    assert.match(expo, /CryptoDigestAlgorithm\.SHA256/);
    assert.doesNotMatch(integrity, /^\s*import\b[^;]*['"]node:crypto['"]/m);
    assert.doesNotMatch(expo, /^\s*import\b[^;]*['"]node:crypto['"]/m);
  });

  it('Expo shim matches Node digests when WebCrypto is unavailable', async () => {
    const { digestSha256WithExpoCrypto } = await import('../../personalBackup/sha256Expo.ts');
    for (const v of SHA256_VECTORS) {
      assert.equal(await digestSha256WithExpoCrypto(v.text), v.hex, v.label);
    }
  });
});

