import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it, afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  isStorageLabRuntime,
  shouldBypassProductBootstrap,
  setStorageLabIdentityReaderForTests,
  assertStorageLabBuildIdentity,
} from '../environment.ts';
import { STORAGE_LAB_PACKAGE } from '../constants.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

afterEach(() => {
  setStorageLabIdentityReaderForTests(null);
  delete process.env.EXPO_PUBLIC_APP_CLIENT;
  delete process.env.ANYCHESS_VARIANT;
});

describe('Storage Lab boot gate (vc2)', () => {
  it('bypasses product bootstrap when baked expo config names the lab package', () => {
    delete process.env.EXPO_PUBLIC_APP_CLIENT;
    setStorageLabIdentityReaderForTests(() => ({
      storageLab: true,
      anychessVariant: 'storagelab',
      androidPackage: STORAGE_LAB_PACKAGE,
    }));
    assert.equal(isStorageLabRuntime(), true);
    assert.equal(shouldBypassProductBootstrap(), true);
    assert.doesNotThrow(() => assertStorageLabBuildIdentity());
  });

  it('bypasses product bootstrap from package pin alone (EXPO_PUBLIC missing)', () => {
    delete process.env.EXPO_PUBLIC_APP_CLIENT;
    setStorageLabIdentityReaderForTests(() => ({
      androidPackage: STORAGE_LAB_PACKAGE,
    }));
    assert.equal(shouldBypassProductBootstrap(), true);
  });

  it('never unlocks Stable / Preview / Dev packages via identity', () => {
    delete process.env.EXPO_PUBLIC_APP_CLIENT;
    for (const androidPackage of [
      'com.anychess.app',
      'com.anychess.preview',
      'com.anychess.dev',
      'com.anychess.standalone',
    ]) {
      setStorageLabIdentityReaderForTests(() => ({
        storageLab: true,
        anychessVariant: 'storagelab',
        androidPackage,
      }));
      assert.equal(
        isStorageLabRuntime(),
        false,
        `must stay closed for ${androidPackage}`,
      );
    }
  });

  it('keeps Stable/Preview closed when only env is product', () => {
    setStorageLabIdentityReaderForTests(() => null);
    process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
    assert.equal(isStorageLabRuntime(), false);
    process.env.EXPO_PUBLIC_APP_CLIENT = 'app';
    assert.equal(isStorageLabRuntime(), false);
  });

  it('layout short-circuits product migrations when Storage Lab is active', () => {
    const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
    assert.match(layout, /shouldBypassProductBootstrap/);
    assert.match(layout, /StorageLabScreen/);
    assert.match(layout, /if \(STORAGE_LAB\)/);
    // Product recovery UI must remain behind the non-lab branch only.
    const labReturn = layout.indexOf('if (STORAGE_LAB)');
    const recovery = layout.indexOf('PersonalBackupRecoveryScreen');
    assert.ok(labReturn >= 0 && recovery > labReturn);
    // startLocalWorkspace must be gated
    assert.match(layout, /if \(STORAGE_LAB\) return;/);
  });

  it('documents new-install and relaunch boot expectations offline', () => {
    // Fresh install: no product migrate; lab screen mounts.
    // Relaunch: same gate via baked config — still no marker_missing path.
    setStorageLabIdentityReaderForTests(() => ({
      storageLab: true,
      anychessVariant: 'storagelab',
      androidPackage: STORAGE_LAB_PACKAGE,
    }));
    assert.equal(shouldBypassProductBootstrap(), true);
    // Second "launch"
    assert.equal(shouldBypassProductBootstrap(), true);
  });
});
