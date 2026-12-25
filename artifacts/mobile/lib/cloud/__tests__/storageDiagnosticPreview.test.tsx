import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, it } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { create, act } from 'react-test-renderer';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { CloudSyncEngine } from '../CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../MemoryCloud.ts';
import { setCloudEngineForTests } from '../cloudStore.ts';
import { CloudAccountSection } from '../../../components/cloud/CloudAccountSection.tsx';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { storageReportText, syncReportText } from '../../storage/storageReportText.ts';
import { translate } from '../../i18n/messages.ts';
import { navigationCalls } from '../../theoreticalEndgame/__tests__/uiShims/expoRouter.ts';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const oldClient = process.env.EXPO_PUBLIC_APP_CLIENT,
  oldDev = (globalThis as any).__DEV__;
const engines: CloudSyncEngine[] = [];
afterEach(() => {
  for (const e of engines) e.dispose();
  engines.length = 0;
  setCloudEngineForTests(null);
  if (oldClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
  else process.env.EXPO_PUBLIC_APP_CLIENT = oldClient;
  (globalThis as any).__DEV__ = oldDev;
});
it('keeps storage diagnostics off the account section and on the settings screen', async () => {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  (globalThis as any).__DEV__ = false;
  const raw = new MemoryKeyValueStorage(),
    storage = new AsyncKeyValueStorage(raw),
    auth = new MemoryCloudAuth();
  const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
  engines.push(engine);
  setCloudEngineForTests(engine);
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(CloudAccountSection));
  });
  assert.equal(
    renderer.root.findAllByProps({ testID: 'cloud-storage-diagnostics' }).length,
    0,
  );
  await act(async () => renderer.unmount());
  const settings = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../app/parametres.tsx'),
    'utf8',
  );
  assert.match(settings, /parametres-diagnostic-stockage/);
  assert.match(settings, /diagnostic-stockage/);
});
it('formats safe numbers and fixed failure stages in both French and English', async () => {
  const raw = new MemoryKeyValueStorage(),
    storage = new AsyncKeyValueStorage(raw);
  await storage.setItem(StorageKeys.repertoires.key, 'PRIVATE_CONTENT');
  const report = await storage.diagnoseStorage();
  report.lastFailure = {
    stage: 'storage.pool.block_write',
    kind: 'local_quota',
    category: 0,
    requestedBytes: 123456,
  };
  for (const language of ['fr', 'en'] as const) {
    const text = storageReportText(report, (key, vars) =>
      translate(language, key, vars),
    );
    assert.match(text, /storage\.pool\.block_write/);
    assert.match(text, /121/);
    assert.doesNotMatch(text, /PRIVATE_CONTENT|anychess\.repertoire|\{size\}/);
  }
});

it('formats session-only sync counts and fixed follow-up reasons in FR/EN without leaking documents',()=>{
  for (const language of ['fr','en'] as const) {
    const text=syncReportText({passes:3,reads:2,pushes:0,applies:0,pending:[{category:0,reason:'remote_differs'},{category:null,reason:'local_mutation'}]},(key,vars)=>translate(language,key,vars));
    assert.match(text,/3/);assert.match(text,/2/);assert.match(text,/0/);
    assert.doesNotMatch(text,/sync\.reason|sync\.allCategories|\{passes\}|anychess\.repertoire/);
  }
});
