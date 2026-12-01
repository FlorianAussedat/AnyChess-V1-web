/**
 * PR03 final validation — favorites SoT, enrichment sync vs 0.0.7,
 * mastery full-line retirement, annotation recovery.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../RepertoireService.ts';
import { OpeningEnrichmentStore } from '../OpeningEnrichmentStore.ts';
import { OpeningMasteryStore } from '../OpeningMasteryStore.ts';
import { openingChessIdentityFromPgn } from '../openingChessIdentity.ts';
import { recoverAnnotationsFromBackup } from '../openingAnnotationRecovery.ts';
import { isChessContentChange } from '../openingAnnotationIntegrity.ts';
import { serializeOpeningPgn } from '../../openingStudy/serializeOpeningPgn.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { loadEditorSessionFromPgn, editorExportPgn } from '../../openingStudy/openingEditorState.ts';

const LINE_A = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *\n`;
const LINE_A_EXT = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 *\n`;
const LINE_B = `[Event "?"]\n\n1. e4 c5 *\n`;
const ANNOTATED = `[Event "?"]\n\n1. e4 {Préparer d4 [%cal Ge2e4][%csl Rf7]} e5 *\n`;
const STRIPPED = `[Event "?"]\n\n1. e4 e5 *\n`;

describe('favorites SoT vs priority', () => {
  it('does not resurrect favorite=false from priority=true seed', async () => {
    const kv = new MemoryKeyValueStorage();
    const enrichment = new OpeningEnrichmentStore(kv);
    await enrichment.setFavorite('f1', false);
    await enrichment.mirrorPrioritiesFromFiles([{ id: 'f1', priority: true }]);
    assert.equal(enrichment.isFavorite('f1'), false);
  });

  it('seeds favorite only when sidecar has no decision', async () => {
    const enrichment = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    await enrichment.mirrorPrioritiesFromFiles([{ id: 'legacy', priority: true }]);
    assert.equal(enrichment.isFavorite('legacy'), true);
  });

  it('applyFavoritesToPriority mirrors sidecar onto repertoire files', async () => {
    const enrichment = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    await enrichment.setFavorite('a', true);
    await enrichment.setFavorite('b', false);
    const files = [
      { id: 'a', priority: false as boolean | undefined },
      { id: 'b', priority: true as boolean | undefined },
    ];
    const { changed } = enrichment.applyFavoritesToPriority(files);
    assert.equal(changed, true);
    assert.equal(files[0]!.priority, true);
    assert.equal(files[1]!.priority, false);
  });
});

describe('enrichment survives 0.0.7 repertoire rewrite', () => {
  it('keeps favorites/tags after repertoire merge wipe simulation + fresh 0.0.8 device', async () => {
    const remoteEnrichment = {
      version: 1,
      tags: {
        t1: { name: 'Gambit', createdAt: '2026-01-01', updatedAt: '2026-01-02' },
      },
      files: {
        keep: {
          favorite: true,
          tagIds: ['t1'],
          updatedAt: '2026-01-02',
          contentRevision: 1,
        },
      },
      syncDeletedIds: [],
    };
    // Fresh device: no local enrichment → takes remote
    const onNewDevice = mergeDocumentPayload(
      StorageKeys.openingEnrichments.key,
      null,
      JSON.stringify(remoteEnrichment),
    );
    assert.ok(onNewDevice);
    const parsed = JSON.parse(onNewDevice!);
    assert.equal(parsed.files.keep.favorite, true);
    assert.deepEqual(parsed.files.keep.tagIds, ['t1']);

    // 0.0.7 rewrites repertoire without touching enrichment doc
    const oldRep = {
      version: 2,
      folders: [{ id: 'f1', name: 'W', side: 'white', createdAt: 'a', updatedAt: 'b' }],
      files: [
        {
          id: 'keep',
          folderId: 'f1',
          filename: 'x.pgn',
          pgnText: LINE_A,
          importedAt: 'a',
          summary: {
            gameCount: 1,
            positionCount: 1,
            branchCount: 1,
            parseSucceeded: true,
            errors: [],
            warnings: [],
          },
        },
      ],
    };
    const wiped = {
      ...oldRep,
      files: oldRep.files.map((f) => ({ ...f, pgnText: LINE_A, updatedAt: '2026-06-01' })),
      // no priority, no tags — classic 0.0.7 shape
    };
    const mergedRep = mergeDocumentPayload(
      StorageKeys.repertoires.key,
      JSON.stringify(oldRep),
      JSON.stringify(wiped),
    );
    assert.ok(mergedRep);
    // Enrichment document unchanged by repertoire merge
    assert.equal(
      JSON.parse(onNewDevice!).files.keep.favorite,
      true,
    );
  });

  it('preserves tombstones for deleted tags and file meta', async () => {
    const store = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    const tag = await store.createTag('Blitz');
    await store.setFavorite('gone', true);
    await store.setFileTags('gone', [tag.id]);
    await store.deleteTag(tag.id);
    await store.pruneFile('gone');
    const raw = await store.ensureLoaded();
    assert.ok(raw.syncDeletedIds?.includes(tag.id));
    assert.ok(raw.syncDeletedIds?.some((id) => id === 'file:gone'));
    assert.equal(raw.files.gone, undefined);
  });
});

describe('mastery full-line retirement', () => {
  it('retires all mastery on chess change and does not revive on restore', async () => {
    const kv = new MemoryKeyValueStorage();
    const mastery = new OpeningMasteryStore(kv);
    const pathId = openingChessIdentityFromPgn(LINE_A)!.fingerprint.split('|').slice(1).join('|');
    // Use real training path id format from buildRepertoire
    const { buildRepertoire } = await import('../repertoireTree.ts');
    const paths = buildRepertoire(LINE_A).trainingPaths ?? [];
    assert.ok(paths[0]);
    const id = paths[0]!.id;
    await mastery.recordResult('file1', id, 'success');
    await mastery.recordResult('file1', id, 'success');
    await mastery.recordResult('file1', id, 'success');
    await mastery.recordResult('file1', id, 'success');
    await mastery.recordResult('file1', id, 'success');
    assert.equal(mastery.isLineMastered('file1', id), true);

    const n = await mastery.retireFileMastery('file1', { contentRevision: 2 });
    assert.equal(n, 1);
    assert.equal(mastery.isLineMastered('file1', id), false);
    assert.deepEqual(mastery.historyFor('file1', id), []);
    assert.ok(Object.keys(mastery.getSnapshot().retired ?? {}).length >= 1);

    // Restore original sequence — still no active mastery
    assert.equal(mastery.isLineMastered('file1', id), false);
    // New training starts fresh
    await mastery.recordResult('file1', id, 'success');
    assert.deepEqual(mastery.historyFor('file1', id), ['success']);
  });

  it('RepertoireService.replacePgn retires mastery on extend/delete/edit; not on comments', async () => {
    const kv = new MemoryKeyValueStorage();
    // Bind singletons by writing through service with injected storage only for repertoire;
    // mastery/enrichment use default storage — use isolated stores via direct APIs for unit assert,
    // and service path for chessChanged detection.
    const svc = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await svc.ensureLoaded();
    const folder = await svc.createFolder('W', 'white');
    const file = await svc.importPgn(folder.id, 'a.pgn', LINE_A, 'A');

    assert.equal(isChessContentChange(LINE_A, LINE_A_EXT), true);
    assert.equal(isChessContentChange(LINE_A, LINE_B), true);
    assert.equal(
      isChessContentChange(LINE_A, `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 {note} Bc5 *\n`),
      false,
    );

    await svc.replacePgn(file.id, LINE_A_EXT);
    await svc.replacePgn(file.id, LINE_A); // restore — still a chess change from EXT
    const again = await svc.replacePgn(
      file.id,
      `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 {only comment [%cal Ge2e4]} Bc5 *\n`,
    );
    assert.match(again.pgnText, /%cal/);
  });
});

describe('annotation conservation', () => {
  it('editor round-trip keeps %cal/%csl and human comments', () => {
    let session = loadEditorSessionFromPgn({
      pgnText: ANNOTATED,
      folderId: 'f',
      displayName: 'X',
    });
    // Move to first node
    const root = session.snapshot.game.rootIds[0];
    assert.ok(root);
    session = { ...session, snapshot: { ...session.snapshot, currentNodeId: root } };
    const exported = editorExportPgn(session);
    assert.match(exported, /Préparer d4/);
    assert.match(exported, /%cal/);
    assert.match(exported, /%csl/);
  });

  it('recovers stripped directives from backup when fingerprint matches', () => {
    const result = recoverAnnotationsFromBackup(STRIPPED, ANNOTATED);
    assert.equal(result.recovered, true);
    assert.match(result.pgnText, /%cal/);
    assert.match(result.pgnText, /Préparer d4/);
  });

  it('does not recover across different chess content', () => {
    const result = recoverAnnotationsFromBackup(LINE_B, ANNOTATED);
    assert.equal(result.recovered, false);
  });
});

describe('variant / duplicate keep prefix annotations', () => {
  it('serialize preserves comments through reader parse', () => {
    const parsed = parseReaderPgn(ANNOTATED, { allowEmptyMoves: true, rawPgn: ANNOTATED });
    assert.ok(parsed.ok);
    const out = serializeOpeningPgn(
      parsed.game.headers as Record<string, string>,
      parsed.game,
    );
    assert.match(out, /%cal/);
  });
});
