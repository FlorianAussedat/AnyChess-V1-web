import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const { injectReleaseSigning } = require('../../../plugins/releaseSigning.cjs');

describe('Storage Lab dedicated entry (structural)', () => {
  it('lab entry never imports product layout or migrations', () => {
    const entry = readFileSync(join(root, 'storageLab/entry.js'), 'utf8');
    const rootCmp = readFileSync(join(root, 'lib/storageLab/StorageLabRoot.tsx'), 'utf8');
    const entryImports = entry
      .split('\n')
      .filter((l) => /^\s*import\s/.test(l) || /^\s*require\(/.test(l))
      .join('\n');
    assert.match(entry, /registerRootComponent/);
    assert.match(entry, /StorageLabRoot/);
    assert.doesNotMatch(entryImports, /expo-router\/entry/);
    assert.doesNotMatch(entryImports, /app\/_layout/);
    assert.doesNotMatch(entryImports, /runStorageMigrations|startLocalWorkspace|personalBackup/);
    assert.doesNotMatch(
      rootCmp,
      /runStorageMigrations|startLocalWorkspace|PersonalBackupRecovery|bindCloudLifecycle/,
    );
    assert.match(rootCmp, /storage-lab-boot-diagnostics/);
  });

  it('index.js routes lab builds away from expo-router/entry', () => {
    const index = readFileSync(join(root, 'index.js'), 'utf8');
    assert.match(index, /storageLab\/entry/);
    assert.match(index, /expo-router\/entry/);
    assert.match(index, /storagelab/);
  });

  it('withStorageLabEntry injects gradle entryFile only for storagelab', () => {
    const plugin = require('../../../plugins/withStorageLabEntry.js');
    assert.equal(typeof plugin, 'function');
    const src = readFileSync(join(root, 'plugins/withStorageLabEntry.js'), 'utf8');
    assert.match(src, /storageLab\/entry\.js/);
    assert.match(src, /resolveAppEntry/);
    assert.match(src, /ANYCHESS_VARIANT !== 'storagelab'/);
    // Stable must not reference lab entry in its plugin list (checked in androidVariants test).
    void injectReleaseSigning;
  });

  it('package.json main is index.js (product via router, lab via gradle entryFile pin)', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.main, 'index.js');
  });
});
