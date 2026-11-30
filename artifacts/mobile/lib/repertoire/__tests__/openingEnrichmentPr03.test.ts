/**
 * PR03 — favorites, tags, filters, duplicates, variants, annotations, sync merge.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../../cloud/syncableKeys.ts';
import {
  emptyOpeningEnrichment,
  normalizeTagName,
  validateOpeningEnrichment,
  pruneEnrichmentTagRefs,
} from '../openingEnrichment.ts';
import { OpeningEnrichmentStore } from '../OpeningEnrichmentStore.ts';
import {
  openingChessIdentityFromPgn,
  sameOpeningChessContent,
  isStrictMainlinePrefix,
} from '../openingChessIdentity.ts';
import { findOpeningDuplicates, shouldPromptForDuplicates } from '../openingDuplicateDetection.ts';
import { createVariantPgnFromPly } from '../openingVariantFromPly.ts';
import {
  isChessContentChange,
  reconcileAnnotationsAfterChessEdit,
} from '../openingAnnotationIntegrity.ts';
import {
  parseOpeningBoardAnnotations,
  mergeCommentWithBoardAnnotations,
  annotationsToBoardArrows,
  annotationsToSquareColors,
} from '../openingBoardAnnotations.ts';
import {
  filterOpeningFiles,
  activeOpeningFilterCount,
  emptyOpeningLibraryFilter,
} from '../openingLibraryFilter.ts';
import {
  shouldShowOpeningBoardAnnotations,
  shouldShowOpeningComments,
} from '../openingRevealGuards.ts';
import type { StoredPgnFile } from '../storage/types.ts';

function file(
  partial: Partial<StoredPgnFile> & Pick<StoredPgnFile, 'id' | 'folderId' | 'pgnText'>,
): StoredPgnFile {
  return {
    filename: `${partial.id}.pgn`,
    importedAt: '2026-01-01T00:00:00.000Z',
    summary: {
      gameCount: 1,
      positionCount: 1,
      branchCount: 1,
      parseSucceeded: true,
      errors: [],
      warnings: [],
    },
    ...partial,
  };
}

describe('opening enrichment model', () => {
  it('normalizes tag names case/space-insensitively', () => {
    assert.equal(normalizeTagName('  Gambit  '), normalizeTagName('gambit'));
    assert.equal(normalizeTagName('À approfondir'), normalizeTagName('à   approfondir'));
  });

  it('validates and prunes orphan tag refs', () => {
    const snap = validateOpeningEnrichment({
      version: 1,
      tags: {
        t1: {
          id: 't1',
          name: 'Blitz',
          createdAt: 'a',
          updatedAt: 'b',
        },
      },
      files: {
        f1: { favorite: true, tagIds: ['t1', 'gone'], updatedAt: 'c' },
      },
    });
    assert.ok(snap);
    const pruned = pruneEnrichmentTagRefs(snap!);
    assert.equal(pruned.changed, true);
    assert.deepEqual(pruned.snapshot.files.f1?.tagIds, ['t1']);
  });
});

describe('OpeningEnrichmentStore favorites + tags', () => {
  it('persists favorites and tags offline', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new OpeningEnrichmentStore(kv);
    await store.ensureLoaded();
    const tag = await store.createTag('Gambit', '#2F6FED');
    await store.setFavorite('pgn1', true);
    await store.setFileTags('pgn1', [tag.id]);
    store.discardCachedSnapshot();
    const reloaded = new OpeningEnrichmentStore(kv);
    await reloaded.ensureLoaded();
    assert.equal(reloaded.isFavorite('pgn1'), true);
    assert.deepEqual(reloaded.tagIdsForFile('pgn1'), [tag.id]);
  });

  it('rejects duplicate tags and renames across associations', async () => {
    const store = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    const a = await store.createTag('Blitz');
    await assert.rejects(() => store.createTag(' blitz '), /tag/i);
    await store.setFileTags('f1', [a.id]);
    await store.renameTag(a.id, 'Bullet');
    assert.equal(store.getTag(a.id)?.name, 'Bullet');
    assert.deepEqual(store.tagIdsForFile('f1'), [a.id]);
  });

  it('deletes tags without deleting openings; supports bulk tag ops', async () => {
    const store = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    const t = await store.createTag('Agressif');
    await store.addTagsToFiles(['f1', 'f2'], [t.id]);
    await store.deleteTag(t.id);
    assert.equal(store.getTag(t.id), null);
    assert.deepEqual(store.tagIdsForFile('f1'), []);
    assert.deepEqual(store.tagIdsForFile('f2'), []);
  });

  it('mirrors legacy priority into favorites once', async () => {
    const store = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    await store.mirrorPrioritiesFromFiles([
      { id: 'a', priority: true },
      { id: 'b', priority: false },
    ]);
    assert.equal(store.isFavorite('a'), true);
    assert.equal(store.isFavorite('b'), false);
  });
});

describe('library filters preserve order', () => {
  it('filters without mutating sortIndex', () => {
    const files = [
      {
        ...file({
          id: '1',
          folderId: 'w',
          pgnText: '1. e4 *',
          sortIndex: 2,
          displayName: 'Italian',
        }),
        favorite: true,
        tagIds: ['t1'],
        folderSide: 'white' as const,
      },
      {
        ...file({
          id: '2',
          folderId: 'w',
          pgnText: '1. d4 *',
          sortIndex: 1,
          displayName: 'Queen',
        }),
        favorite: false,
        tagIds: [],
        folderSide: 'white' as const,
      },
    ];
    const tags = new Map([
      [
        't1',
        {
          id: 't1',
          name: 'Gambit',
          createdAt: 'a',
          updatedAt: 'b',
        },
      ],
    ]);
    const filtered = filterOpeningFiles(
      files,
      { favoritesOnly: true, query: 'ital', tagIds: ['t1'], side: 'white' },
      tags,
    );
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]!.id, '1');
    assert.equal(files[0]!.sortIndex, 2);
    assert.equal(files[1]!.sortIndex, 1);
    assert.equal(activeOpeningFilterCount({ favoritesOnly: true, query: 'x', tagIds: ['t1'], side: 'white' }), 4);
    assert.equal(activeOpeningFilterCount(emptyOpeningLibraryFilter()), 0);
  });
});

describe('chess identity + duplicates', () => {
  const italian = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *\n`;
  const italianFrStyle = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *\n`; // same English SANs from chess.js
  const longer = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 *\n`;
  const sicilian = `[Event "?"]\n\n1. e4 c5 *\n`;
  const transposeOrder = `[Event "?"]\n\n1. Nf3 Nc6 2. e4 e5 3. Bc4 Bc5 *\n`;

  it('treats identical sequences as duplicates regardless of display language path', () => {
    const a = openingChessIdentityFromPgn(italian, 'white');
    const b = openingChessIdentityFromPgn(italianFrStyle, 'white');
    assert.ok(a && b);
    assert.equal(sameOpeningChessContent(a!, b!), true);
  });

  it('does not treat prefix / longer / transposition / other side as duplicates', () => {
    const short = openingChessIdentityFromPgn(italian, 'white')!;
    const long = openingChessIdentityFromPgn(longer, 'white')!;
    const other = openingChessIdentityFromPgn(sicilian, 'white')!;
    const black = openingChessIdentityFromPgn(italian, 'black')!;
    const transp = openingChessIdentityFromPgn(transposeOrder, 'white')!;
    assert.equal(sameOpeningChessContent(short, long), false);
    assert.equal(isStrictMainlinePrefix(short, long), true);
    assert.equal(sameOpeningChessContent(short, other), false);
    assert.equal(sameOpeningChessContent(short, black), false);
    assert.equal(sameOpeningChessContent(short, transp), false);
  });

  it('findOpeningDuplicates lists matches and intentional duplicate skips prompt', () => {
    const files = [
      file({ id: 'a', folderId: 'fw', pgnText: italian, displayName: 'Italienne' }),
      file({ id: 'b', folderId: 'fw', pgnText: sicilian, displayName: 'Sicilienne' }),
    ];
    const hits = findOpeningDuplicates({
      pgnText: italian,
      side: 'white',
      files,
      folderSideById: new Map([['fw', 'white']]),
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.file.id, 'a');
    assert.equal(shouldPromptForDuplicates({ intentionalDuplicate: true }), false);
    assert.equal(shouldPromptForDuplicates({}), true);
  });
});

describe('duplicate / variant independence', () => {
  it('createVariantFromPly keeps prefix annotations and drops later ones', () => {
    const pgn = `[Event "?"]\n\n1. e4 {note e4} e5 2. Nf3 {keep} Nc6 3. Bc4 {drop me} Bc5 *\n`;
    const v0 = createVariantPgnFromPly(pgn, 0);
    assert.equal(v0.keptPlies, 0);
    assert.match(v0.pgnText, /\*/);
    const v2 = createVariantPgnFromPly(pgn, 2);
    assert.equal(v2.keptPlies, 2);
    assert.match(v2.pgnText, /note e4/);
    assert.doesNotMatch(v2.pgnText, /drop me/);
    const vEnd = createVariantPgnFromPly(pgn, 99);
    assert.equal(vEnd.keptPlies, 6);
    assert.match(vEnd.pgnText, /drop me/);
  });
});

describe('board annotations %cal/%csl', () => {
  it('round-trips arrows and squares in comments', () => {
    const merged = mergeCommentWithBoardAnnotations('Préparer d4', {
      arrows: [{ from: 'e2', to: 'e4', colorKey: 'G' }],
      squares: [{ square: 'f7', colorKey: 'R' }],
    });
    assert.match(merged, /Préparer d4/);
    assert.match(merged, /%cal/);
    assert.match(merged, /%csl/);
    const parsed = parseOpeningBoardAnnotations(merged);
    assert.equal(parsed.arrows[0]?.from, 'e2');
    assert.equal(parsed.squares[0]?.square, 'f7');
    assert.ok(annotationsToBoardArrows(parsed)[0]?.color);
    assert.equal(annotationsToSquareColors(parsed).f7, '#C62828');
  });
});

describe('annotation integrity + mastery distinction', () => {
  it('detects chess content change vs presentation', () => {
    const a = `[Event "?"]\n\n1. e4 e5 *\n`;
    const b = `[Event "?"]\n\n1. e4 e5 {new comment [%cal Ge2e4]} *\n`;
    const c = `[Event "?"]\n\n1. e4 c5 *\n`;
    assert.equal(isChessContentChange(a, b), false);
    assert.equal(isChessContentChange(a, c), true);
  });

  it('drops annotations past divergence on mid-line edit', () => {
    const prev = `[Event "?"]\n\n1. e4 {a} e5 2. Nf3 {b} Nc6 3. Bc4 {c} *\n`;
    const next = `[Event "?"]\n\n1. e4 {a} e5 2. Nc3 {x} *\n`;
    const report = reconcileAnnotationsAfterChessEdit(prev, next);
    assert.equal(report.sharedPrefixPlies, 2);
    assert.equal(report.lostAnnotations, true);
    assert.doesNotMatch(report.pgnText, /\{c\}/);
  });
});

describe('reveal guards', () => {
  it('hides comments and arrows during recite/review exercises', () => {
    assert.equal(shouldShowOpeningComments('study'), true);
    assert.equal(shouldShowOpeningComments('recite'), false);
    assert.equal(shouldShowOpeningBoardAnnotations('annotate'), true);
    assert.equal(shouldShowOpeningBoardAnnotations('review'), false);
  });
});

describe('enrichment sync merge + registry', () => {
  it('registers openingEnrichments as syncable', () => {
    assert.ok(SYNCABLE_STORAGE_KEYS.includes(StorageKeys.openingEnrichments.key));
  });

  it('merges enrichments with LWW and tombstones without wiping tags', () => {
    const local = {
      version: 1,
      tags: {
        t1: { name: 'Local', createdAt: '2026-01-01', updatedAt: '2026-01-03' },
      },
      files: {
        f1: { favorite: true, tagIds: ['t1'], updatedAt: '2026-01-03' },
      },
      syncDeletedIds: [],
    };
    const remote = {
      version: 1,
      tags: {
        t1: { name: 'RemoteOlder', createdAt: '2026-01-01', updatedAt: '2026-01-02' },
        t2: { name: 'Extra', createdAt: '2026-01-01', updatedAt: '2026-01-02' },
      },
      files: {
        f1: { favorite: false, tagIds: ['t2'], updatedAt: '2026-01-02' },
        f2: { favorite: true, updatedAt: '2026-01-02' },
      },
      syncDeletedIds: ['file:f2'],
    };
    const mergedRaw = mergeDocumentPayload(
      StorageKeys.openingEnrichments.key,
      JSON.stringify(local),
      JSON.stringify(remote),
    );
    assert.ok(mergedRaw);
    const merged = JSON.parse(mergedRaw!);
    assert.equal(merged.tags.t1.name, 'Local');
    assert.ok(merged.tags.t2);
    assert.equal(merged.files.f1.favorite, true);
    assert.equal(merged.files.f2, undefined);
  });

  it('empty enrichment validates', () => {
    assert.deepEqual(validateOpeningEnrichment(emptyOpeningEnrichment()), emptyOpeningEnrichment());
  });
});
