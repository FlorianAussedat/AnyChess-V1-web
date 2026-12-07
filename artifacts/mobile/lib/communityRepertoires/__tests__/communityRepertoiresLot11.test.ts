/**
 * Lot 11 — community publish / catalog / download / provenance / privacy / partial update.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, isSyncableStorageKey } from '../../cloud/syncableKeys.ts';
import { RepertoireService } from '../../repertoire/RepertoireService.ts';
import { AsyncStorageRepertoireStorage } from '../../repertoire/storage/AsyncStorageRepertoireStorage.ts';
import { OpeningFolderSheetStore } from '../../repertoire/OpeningFolderSheetStore.ts';
import { MemoryCommunityRemote } from '../MemoryCommunityRemote.ts';
import {
  buildPublishContent,
  pgnHasPedagogicalComments,
  countPgnTrainingLines,
} from '../buildPublishContent.ts';
import { publishCommunityRepertoire } from '../publishRepertoire.ts';
import { downloadCommunityRepertoire } from '../downloadRepertoire.ts';
import {
  getDownloadProvenance,
  hasUpdateAvailable,
  COMMUNITY_DOWNLOADS_KEY,
} from '../provenance.ts';
import { comparePublicationContent } from '../contentDiff.ts';
import {
  enqueuePendingDownloadCount,
  flushPendingDownloadCounts,
} from '../downloadCounterRetry.ts';
import { parseCommunityPgnGame, listCommunityPgnGames } from '../parseCommunityPgn.ts';
import { setCommunityRemoteForTests } from '../communityStore.ts';
import {
  canonicalJson,
  canonicalSha256,
  canonicalUtf8ByteLength,
  jsonbReorderSimulation,
} from '../canonicalJson.ts';
import { mergeCommunityDownloadsPayload } from '../provenance.ts';
import { UnconfiguredCommunityRemote } from '../UnconfiguredCommunityRemote.ts';
import { recoverInterruptedCommunityDownload } from '../downloadRepertoire.ts';
import {
  beginDownloadJournal,
  recordJournalCreatedIds,
} from '../downloadJournal.ts';
import { CommunityRemoteError } from '../types.ts';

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
    assert.ok(built.commentCoverage > 0);
    assert.equal(built.byteSize, canonicalUtf8ByteLength(built.content));
    assert.ok(!JSON.stringify(built.content).includes('secret'));
    assert.ok(!JSON.stringify(built.content).includes('openingLineMastery'));
    assert.ok(!JSON.stringify(built.content).includes('syncConflict'));
  });

  it('does not treat PGN headers alone as comments', () => {
    assert.equal(pgnHasPedagogicalComments('[Event "X"]\n\n1. e4 e5 *'), false);
    assert.equal(pgnHasPedagogicalComments('[Event "X"]\n\n1. e4 {hi} e5 *'), true);
  });

  it('counts lines via repertoire training paths, not paragraphs', () => {
    const pgn =
      '[Event "X"]\n\n1. e4 e5 2. Nf3 (2. Nc3) 2... Nc6 *';
    assert.ok(countPgnTrainingLines(pgn) >= 2);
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
    const state = await remote.loadCatalog({});
    assert.equal(state.kind, 'ok');
  });

  it('strips private game-library references from sheets', async () => {
    const storage = new MemoryKeyValueStorage();
    const { root, child } = await seedLibrary(storage);
    const sheets = new OpeningFolderSheetStore(storage);
    const sheet = await sheets.ensureSheet(child.id);
    await sheets.addBlock(child.id, sheet.sections[0]!.id, {
      text: 'Ref privée',
      source: 'manual',
      reference: {
        kind: 'gameLibrary',
        gameId: 'personal-game-1',
        gameTitle: 'Secret',
      },
    });
    const built = await buildPublishContent({
      rootFolderId: root.id,
      folderIds: [root.id, child.id],
      storage,
    });
    const blob = JSON.stringify(built.content);
    assert.ok(!blob.includes('personal-game-1'));
    assert.ok(!blob.includes('gameLibrary'));
  });
});

describe('lot11 download independence', () => {
  it('creates remapped personal copy, inactive lines, provenance history, idempotent download count', async () => {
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
    assert.equal(prov!.latestDownloadedVersion, published.meta.version);
    assert.ok(prov!.entries.length >= 2);
    assert.ok(isSyncableStorageKey(COMMUNITY_DOWNLOADS_KEY));
  });

  it('partial update keeps personal edits and appends provenance', async () => {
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
    if (!dl.ok) return;

    const readerSvc = new RepertoireService(new AsyncStorageRepertoireStorage(reader));
    await readerSvc.ensureLoaded();
    const personalFiles = readerSvc.getFilesInSubtree(dl.localRootFolderId);
    const personalFile = personalFiles[0]!;
    await readerSvc.replacePgn(
      personalFile.id,
      `${personalFile.pgnText}\n; personal note`,
    );

    // Author publishes a new version with modified PGN.
    const authorSvc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
    await authorSvc.ensureLoaded();
    const authorFiles = authorSvc.getFilesInSubtree(root.id);
    await authorSvc.replacePgn(
      authorFiles[0]!.id,
      '[Event "N"]\n\n1. e4 c5 2. Nf3 d6 {idea updated} 3. d4 cxd4 *',
    );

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

    const pub = await remote.getPublication(first.meta.id);
    assert.ok(pub);
    const prov = await getDownloadProvenance(first.meta.id, reader);
    assert.equal(hasUpdateAvailable(prov, updated.meta.version), true);
    const diff = await comparePublicationContent({ publication: pub!, provenance: prov });
    assert.ok(diff.items.some((i) => i.kind === 'modified' && i.entity === 'file'));

    const fileDiff = diff.items.find((i) => i.kind === 'modified' && i.entity === 'file');
    const partial = await downloadCommunityRepertoire({
      userId: 'reader-1',
      publicationId: first.meta.id,
      remote,
      storage: reader,
      publication: pub,
      selectedContentIds: fileDiff ? [fileDiff.contentId] : undefined,
    });
    assert.equal(partial.ok, true);
    if (!partial.ok) return;

    // Reload from storage — download used a separate service instance.
    const readerSvc2 = new RepertoireService(new AsyncStorageRepertoireStorage(reader));
    await readerSvc2.ensureLoaded();
    const after = readerSvc2.getFile(personalFile.id);
    assert.ok(after?.pgnText.includes('personal note'));
    const allFiles = readerSvc2
      .getFolders()
      .flatMap((folder) => readerSvc2.getFiles(folder.id));
    assert.ok(allFiles.length > personalFiles.length);

    const prov2 = await getDownloadProvenance(first.meta.id, reader);
    assert.ok(prov2!.entries.length >= 2);
    assert.equal(prov2!.latestDownloadedVersion, updated.meta.version);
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

describe('lot11 account isolation + counter retry', () => {
  it('isolates provenance per storage / account and retries pending counts', async () => {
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
        title: 'Iso',
        description: '',
        publicAuthorName: 'Alex',
        side: 'black',
        language: 'fr',
        rightsAttested: true,
      },
    });
    assert.equal(published.ok, true);
    if (!published.ok) return;

    const a = new MemoryKeyValueStorage();
    const b = new MemoryKeyValueStorage();
    await a.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-a');
    await b.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-b');
    const dlA = await downloadCommunityRepertoire({
      userId: 'reader-a',
      publicationId: published.meta.id,
      remote,
      storage: a,
    });
    assert.equal(dlA.ok, true);
    assert.equal(await getDownloadProvenance(published.meta.id, b), null);
    assert.ok(await getDownloadProvenance(published.meta.id, a));

    await enqueuePendingDownloadCount(
      {
        publicationId: published.meta.id,
        publicationVersion: published.meta.version,
        userId: 'reader-b',
      },
      b,
    );
    const flushed = await flushPendingDownloadCounts({
      remote,
      userId: 'reader-b',
      storage: b,
    });
    assert.equal(flushed.flushed, 1);
  });
});

describe('lot11 PGN consultation helpers', () => {
  it('parses multi-game PGN, variants, FEN and comments for read-only viewer', () => {
    const pgn = `[Event "G1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"]
[SetUp "1"]

1. Nf3 {after} Nc6 (1... d6) *

[Event "G2"]

1. d4 d5 *`;
    const games = listCommunityPgnGames(pgn);
    assert.equal(games.length, 2);
    const g0 = parseCommunityPgnGame(pgn, 0);
    assert.equal(g0.ok, true);
    if (!g0.ok) return;
    assert.ok(g0.game.initialFen.includes('4p3'));
    assert.ok(g0.game.hasVariations);
    const node = Object.values(g0.game.nodesById).find((n) => n.san === 'Nf3');
    assert.ok(node?.comment?.includes('after'));
    const g1 = parseCommunityPgnGame(pgn, 1);
    assert.equal(g1.ok, true);
  });
});

describe('lot11 large repertoire metadata', () => {
  it('handles 1000-line scale line counting without estimating from paragraphs', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'author-1');
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
    const root = await svc.createFolder('Bulk', 'white', true);
    const moves = Array.from({ length: 40 }, (_, i) => {
      const n = i + 1;
      return `${n}. e4 e5`;
    }).join(' ');
    // Several files with branching to inflate training paths.
    for (let i = 0; i < 25; i++) {
      await svc.importPgn(
        root.id,
        `bulk-${i}.pgn`,
        `[Event "B${i}"]\n\n1. e4 e5 2. Nf3 (2. Nc3 Nc6) 2... Nc6 3. Bb5 ${moves} *`,
        `Bulk ${i}`,
      );
    }
    const built = await buildPublishContent({
      rootFolderId: root.id,
      folderIds: [root.id],
      storage,
    });
    assert.equal(built.fileCount, 25);
    // Parser-based count: at least one training path per file (not paragraph estimates).
    assert.ok(built.lineCount >= 25);
    assert.equal(built.byteSize, canonicalUtf8ByteLength(built.content));
  });
});

describe('lot11 canonical jsonb integrity', () => {
  it('keeps sha256 stable across key reorder, accents and PGN annotations', async () => {
    const content = {
      version: 1 as const,
      rootFolderId: 'root',
      folders: [
        { id: 'root', name: 'Défense française', parentId: null, side: 'black' as const },
        { id: 'child', name: 'Tarrasch', parentId: 'root', side: 'black' as const },
      ],
      files: [
        {
          id: 'f1',
          folderId: 'child',
          filename: 'fr.pgn',
          pgnText:
            '[Event "Étude"]\n\n1. e4 e6 2. d4 d5 {idée clé} (2... c5) 3. Nd2 [%cal Ge4e5] *',
        },
      ],
      sheets: [
        {
          folderId: 'child',
          sheet: {
            folderId: 'child',
            sections: [{ id: 's1', kind: 'custom', title: 'Idées', blockIds: ['b1'] }],
            blocks: {
              b1: {
                id: 'b1',
                text: 'Pression sur é4',
                fingerprint: 'x',
                source: 'manual',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            },
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      ],
    };
    const a = await canonicalSha256(content);
    const reordered = jsonbReorderSimulation(content);
    const b = await canonicalSha256(reordered);
    assert.equal(a, b);
    assert.notEqual(JSON.stringify(content), JSON.stringify(reordered));
    assert.equal(canonicalJson(content), canonicalJson(reordered));
  });
});

describe('lot11 provenance merge + journal recovery', () => {
  it('merges download entries from two devices without dropping history', () => {
    const deviceA = JSON.stringify({
      version: 2,
      byPublicationId: {
        pub1: {
          publicationId: 'pub1',
          title: 'T',
          publicAuthorName: 'A',
          latestDownloadedVersion: 1,
          knownItemFingerprints: { 'file:1': 'aaa' },
          entries: [
            {
              id: 'dl_a',
              downloadedVersion: 1,
              downloadedAtIso: '2026-01-01T00:00:00.000Z',
              localRootFolderId: 'local_a',
              importedContentIds: ['file:1'],
              itemFingerprints: { 'file:1': 'aaa' },
              contentSha256: 'sha',
            },
          ],
        },
      },
    });
    const deviceB = JSON.stringify({
      version: 2,
      byPublicationId: {
        pub1: {
          publicationId: 'pub1',
          title: 'T',
          publicAuthorName: 'A',
          latestDownloadedVersion: 2,
          knownItemFingerprints: { 'file:2': 'bbb' },
          entries: [
            {
              id: 'dl_b',
              downloadedVersion: 2,
              downloadedAtIso: '2026-01-02T00:00:00.000Z',
              localRootFolderId: 'local_b',
              importedContentIds: ['file:2'],
              itemFingerprints: { 'file:2': 'bbb' },
              contentSha256: 'sha2',
            },
          ],
        },
      },
    });
    const merged = JSON.parse(mergeCommunityDownloadsPayload(deviceA, deviceB)!);
    assert.equal(merged.byPublicationId.pub1.entries.length, 2);
    assert.equal(merged.byPublicationId.pub1.latestDownloadedVersion, 2);
    assert.equal(merged.byPublicationId.pub1.knownItemFingerprints['file:1'], 'aaa');
    assert.equal(merged.byPublicationId.pub1.knownItemFingerprints['file:2'], 'bbb');
  });

  it('rolls back orphan folders from an interrupted import journal', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'reader-1');
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
    const root = await svc.createFolder('Orphan', 'white', true);
    await beginDownloadJournal(
      { userId: 'reader-1', publicationId: 'pub', publicationVersion: 1 },
      storage,
    );
    await recordJournalCreatedIds({ localRootFolderId: root.id, folderIds: [root.id] }, storage);
    const result = await recoverInterruptedCommunityDownload(storage);
    assert.equal(result.recovered, true);
    assert.equal(result.rolledBackRootId, root.id);
    const svc2 = new RepertoireService(new AsyncStorageRepertoireStorage(storage));
    await svc2.ensureLoaded();
    assert.equal(svc2.getFolder(root.id), null);
  });

  it('exposes unconfigured catalog state instead of a silent Memory catalog', async () => {
    const remote = new UnconfiguredCommunityRemote();
    const state = await remote.loadCatalog({});
    assert.equal(state.kind, 'unconfigured');
    await assert.rejects(
      () => remote.listCatalog({}),
      (err: unknown) => err instanceof CommunityRemoteError && err.code === 'unconfigured',
    );
  });
});
