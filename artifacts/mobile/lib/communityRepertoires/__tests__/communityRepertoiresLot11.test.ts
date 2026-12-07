/**
 * Lot 11 — community publish / catalog / download / provenance / privacy.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import { AsyncStorageRepertoireStorage } from '../../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { OpeningFolderSheetStore } from '../../repertoire/OpeningFolderSheetStore.ts';
import { MemoryCommunityRemote } from '../MemoryCommunityRemote.ts';
import { buildPublishContent } from '../buildPublishContent.ts';
import { publishCommunityRepertoire } from '../publishRepertoire.ts';
import { downloadCommunityRepertoire } from '../downloadRepertoire.ts';
import {
  getDownloadProvenance,
  hasUpdateAvailable,
} from '../provenance.ts';
import { setCommunityRemoteForTests } from '../communityStore.ts';

afterEach(() => {
  setCommunityRemoteForTests(null);
});

async function seedLibrary(storage: MemoryKeyValueStorage) {
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'author-1');
  const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
  const root = await svc.createFolder('Sicilienne', 'black', true);
  const child = await svc.createFolder('Najdorf', 'black', true, root.id);
  await svc.importPgn(
    child.id,
    'najdorf.pgn',
    '[Event "N"]\n\n1. e4 c5 2. Nf3 d6 {idea} 3. d4 *',
    'Najdorf',
  );
  const sheets = new OpeningFolderSheetStore(storage);
  const sheet = await sheets.ensureSheet(child.id);
  await sheets.addBlock(child.id, sheet.sections[0]!.id, {
    text: 'Pression sur d4',
    source: 'manual',
  });
  return { svc, root, child };
}

describe('lot11 publish sanitization', () => {
  it('builds content with folders/pgn/sheets and excludes personal keys', async () => {
    const storage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(storage);
    await storage.setItem(
      StorageKeys.openingLineMastery.key,
      JSON.stringify({ version: 1, lines: { secret: true } }),
    );
    const built = await buildPublishContent({
      rootFolderId: root.id,
      folderIds: [root.id, child.id],
      storage,
    });
    assert.ok(built.fileCount >= 1);
    assert.ok(built.sheetCount >= 1);
    assert.equal(built.hasPgnComments, true);
    assert.ok(!JSON.stringify(built.content).includes('secret'));
    assert.ok(!JSON.stringify(built.content).includes('openingLineMastery'));
  });

  it('publishes then lists in catalog', async () => {
    const storage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(storage);
    const remote = new MemoryCommunityRemote();
    setCommunityRemoteForTests(remote);
    const published = await publishCommunityRepertoire({
      authorId: 'author-1',
      remote,
      storage,
      draft: {
        rootFolderId: root.id,
        folderIds: [root.id, child.id],
        title: 'Sicilienne Najdorf',
        description: 'Test',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(published.ok, true);
    if (!published.ok) return;
    const page = await remote.listCatalog({ sort: 'newest' });
    assert.ok(page.items.some((i) => i.id === published.meta.id));
  });
});

describe('lot11 download independence', () => {
  it('creates remapped personal copy, inactive lines, provenance, idempotent download count', async () => {
    const authorStorage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(authorStorage);
    const remote = new MemoryCommunityRemote();
    const published = await publishCommunityRepertoire({
      authorId: 'author-1',
      remote,
      storage: authorStorage,
      draft: {
        rootFolderId: root.id,
        folderIds: [root.id, child.id],
        title: 'Sicilienne Najdorf',
        description: 'Test',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(published.ok, true);
    if (!published.ok) return;

    const readerStorage = new MemoryKeyValueStorage();
    await readerStorage.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-1');
    // Empty personal library for reader.
    const first = await downloadCommunityRepertoire({
      userId: 'reader-1',
      publicationId: published.meta.id,
      remote,
      storage: readerStorage,
    });
    assert.equal(first.ok, true, first.ok === false ? first.detail : '');
    if (!first.ok) return;
    assert.equal(first.countedDownload, true);

    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(readerStorage));
    await svc.ensureLoaded();
    const localRoot = svc.getFolder(first.localRootFolderId);
    assert.ok(localRoot);
    assert.notEqual(localRoot!.id, root.id);
    const files = svc.getFilesInSubtree(localRoot!.id);
    assert.ok(files.length >= 1);
    assert.ok(files.every((f) => f.enabled === false));

    const second = await downloadCommunityRepertoire({
      userId: 'reader-1',
      publicationId: published.meta.id,
      remote,
      storage: readerStorage,
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.countedDownload, false);

    const prov = await getDownloadProvenance(published.meta.id, readerStorage);
    assert.ok(prov);
    assert.equal(prov!.downloadedVersion, published.meta.version);
  });

  it('detects newer publication version without auto-overwrite', async () => {
    const storage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(storage);
    const remote = new MemoryCommunityRemote();
    const first = await publishCommunityRepertoire({
      authorId: 'author-1',
      remote,
      storage,
      draft: {
        rootFolderId: root.id,
        folderIds: [root.id, child.id],
        title: 'V1',
        description: '',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    const reader = new MemoryKeyValueStorage();
    await reader.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-1');
    const dl = await downloadCommunityRepertoire({
      userId: 'reader-1',
      publicationId: first.meta.id,
      remote,
      storage: reader,
    });
    assert.equal(dl.ok, true);

    const updated = await publishCommunityRepertoire({
      authorId: 'author-1',
      remote,
      storage,
      draft: {
        publicationId: first.meta.id,
        rootFolderId: root.id,
        folderIds: [root.id, child.id],
        title: 'V2',
        description: 'updated',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.ok(updated.meta.version > first.meta.version);
    const prov = await getDownloadProvenance(first.meta.id, reader);
    assert.equal(hasUpdateAvailable(prov, updated.meta.version), true);
  });
});

describe('lot11 withdraw keeps local copies', () => {
  it('hides withdrawn publications from catalog but keeps prior downloads', async () => {
    const storage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(storage);
    const remote = new MemoryCommunityRemote();
    const published = await publishCommunityRepertoire({
      authorId: 'author-1',
      remote,
      storage,
      draft: {
        rootFolderId: root.id,
        folderIds: [root.id, child.id],
        title: 'Temp',
        description: '',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(published.ok, true);
    if (!published.ok) return;
    const reader = new MemoryKeyValueStorage();
    await reader.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-1');
    const dl = await downloadCommunityRepertoire({
      userId: 'reader-1',
      publicationId: published.meta.id,
      remote,
      storage: reader,
    });
    assert.equal(dl.ok, true);
    await remote.withdraw('author-1', published.meta.id);
    assert.equal(await remote.getPublication(published.meta.id), null);
    const page = await remote.listCatalog({});
    assert.ok(!page.items.some((i) => i.id === published.meta.id));
    if (dl.ok) {
      const svc = new RepertoireService(new AsyncStorageRepertoireStorage(reader));
      await svc.ensureLoaded();
      assert.ok(svc.getFolder(dl.localRootFolderId));
    }
  });
});
