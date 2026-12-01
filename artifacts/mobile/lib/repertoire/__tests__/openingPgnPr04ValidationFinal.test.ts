/**
 * PR04 final validation — deep round-trip, duplicates, metadata, perf, atomicity.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { performance } from 'node:perf_hooks';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../RepertoireService.ts';
import { extractOpeningLinesFromPgn } from '../extractOpeningLinesFromPgn.ts';
import {
  planOpeningPgnImport,
  selectLinesForImport,
} from '../planOpeningPgnImport.ts';
import { exportOpeningLines } from '../exportOpeningLines.ts';
import {
  resolveOpeningExportSelection,
  resolveOpeningFolderExport,
  resolveOpeningSideExport,
} from '../resolveOpeningExportSelection.ts';
import { openingChessIdentityFromPgn, isStrictMainlinePrefix } from '../openingChessIdentity.ts';
import { parseOpeningBoardAnnotations } from '../openingBoardAnnotations.ts';
import { decodeAnyChessSide, ANYCHESS_PGN_META } from '../anyChessPgnMeta.ts';
import { MAX_OPENING_PGN_IMPORT_BYTES, MAX_OPENING_PGN_IMPORT_LINES } from '../openingPgnLimits.ts';
import { transferChessText, setFileTransferRuntimeForTests } from '../../files/chessFileTransfer.ts';
const CORPUS = `[Event "Italian multi"]
[Opening "Italian Game"]
[Variation "Giuoco"]

1. e4 {[%cal Ge2e4] Développement} e5 2. Nf3 $1 {[%csl Gf3]} Nc6 {bon développement} (2... Nf6 {Petrov} 3. Nxe5 d6) 3. Bc4 (3. Bb5 a6 {Espagnole}) 3... Bc5 *

[Event "Queen"]
[Opening "Queen's Pawn"]

1. d4 d5 2. c4 e6 *

[Event "FEN black"]
[SetUp "1"]
[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"]

1... c5 {Sicilienne différée} 2. Nf3 *
`;

/** Short line + exact extension + transposition-like sibling. */
const PREFIX_CORPUS_INPUTS = [
  {
    id: 'short',
    displayName: 'Préfixe court',
    pgnText: '1. e4 e5 2. Nf3 *',
    side: 'white' as const,
  },
  {
    id: 'long',
    displayName: 'Extension',
    pgnText: '1. e4 e5 2. Nf3 Nc6 3. Bb5 *',
    side: 'white' as const,
  },
  {
    id: 'transpo',
    displayName: 'Ordre différent',
    // Same moves as long but different order early — not a prefix duplicate.
    pgnText: '1. Nf3 Nc6 2. e4 e5 3. Bb5 *',
    side: 'white' as const,
  },
];

async function makeService() {
  const kv = new MemoryKeyValueStorage();
  const storage = new AsyncStorageRepertoireStorage(kv);
  const svc = new RepertoireService(storage);
  await svc.ensureLoaded();
  return { svc, kv, storage };
}

function sansKey(line: { sans: string[] | string }): string {
  return Array.isArray(line.sans) ? line.sans.join(' ') : line.sans;
}

function sansSet(lines: { sans: string[] | string }[]) {
  return new Set(lines.map(sansKey));
}

describe('PR04 final — scope helpers', () => {
  it('resolves recursive folder and full white/black/all repertoire exports without dupes', async () => {
    const { svc } = await makeService();
    const white = await svc.createFolder('W', 'white', true, null);
    const child = await svc.createFolder('Child', 'white', true, white.id);
    const black = await svc.createFolder('B', 'black', true, null);
    await svc.importPgn(white.id, 'a.pgn', '1. e4 e5 *', 'A');
    await svc.importPgn(child.id, 'b.pgn', '1. d4 d5 *', 'B');
    await svc.importPgn(black.id, 'c.pgn', '1. c4 c5 *', 'C');

    assert.equal(
      resolveOpeningFolderExport(white.id, svc.getFolders(), svc.getAllFiles()).length,
      2,
    );
    assert.equal(
      resolveOpeningSideExport('white', svc.getFolders(), svc.getAllFiles()).length,
      2,
    );
    assert.equal(
      resolveOpeningSideExport('black', svc.getFolders(), svc.getAllFiles()).length,
      1,
    );
    assert.equal(
      resolveOpeningSideExport('all', svc.getFolders(), svc.getAllFiles()).length,
      3,
    );
    const both = resolveOpeningExportSelection({
      folders: svc.getFolders(),
      files: svc.getAllFiles(),
      selectedFolderIds: new Set([white.id, child.id]),
      selectedFileIds: new Set(),
    });
    assert.equal(both.length, 2);
  });
});

describe('PR04 final — deep round-trip both formats', () => {
  async function roundTrip(format: 'independent' | 'multivariant') {
    const { svc } = await makeService();
    const folder = await svc.createFolder('Src', 'white', true, null);
    const plan = planOpeningPgnImport({
      pgnText: CORPUS,
      side: 'white',
      existingFiles: [],
      destinationFolderId: folder.id,
      locale: 'fr',
    });
    const lines = selectLinesForImport(plan, 'skip')!;
    assert.ok(lines.length >= 5, `expected >=5 lines, got ${lines.length}`);
    const before = lines.map((l) => ({
      sans: l.sans.join(' '),
      fen: l.startFen.split(' ').slice(0, 4).join(' '),
      name: l.suggestedName,
      cal: /%cal/i.test(l.pgnText),
      csl: /%csl/i.test(l.pgnText),
      accent: /Développement|développement|Sicilienne/i.test(l.pgnText),
      nag: /\$1/.test(l.pgnText),
    }));

    await svc.importOpeningLinesBatch(
      folder.id,
      lines.map((l, i) => ({
        filename: `c-${i}.pgn`,
        pgnText: l.pgnText,
        displayName: l.suggestedName,
      })),
    );
    const files = svc.getAllFiles().filter((f) => f.folderId === folder.id);
    const exported = exportOpeningLines(
      files.map((f) => ({
        id: f.id,
        displayName: f.displayName || f.filename,
        pgnText: f.pgnText,
        side: 'white' as const,
        folderPath: 'Src',
        tags: ['attaque'],
        favorite: true,
      })),
      format,
    );
    assert.match(exported.pgnText, /AnyChessSide "white"/);
    assert.match(exported.pgnText, /AnyChessFolder/);
    assert.match(exported.pgnText, /AnyChessTags/);
    assert.match(exported.pgnText, /AnyChessFavorite "1"/);
    assert.doesNotMatch(exported.pgnText, /supabase|mastery|revision|userId/i);

    const testFolder = await svc.createFolder('Test', 'white', true, null);
    const plan2 = planOpeningPgnImport({
      pgnText: exported.pgnText,
      side: 'white',
      existingFiles: [],
      destinationFolderId: testFolder.id,
    });
    const after = selectLinesForImport(plan2, 'skip')!;
    assert.equal(after.length, before.length, `${format}: line count drift`);
    assert.deepEqual(sansSet(after), sansSet(before));

    for (const b of before) {
      const hit = after.find((a) => sansKey(a) === b.sans);
      assert.ok(hit, `missing ${b.sans}`);
      assert.equal(hit!.startFen.split(' ').slice(0, 4).join(' '), b.fen);
    }
    if (format === 'independent') {
      assert.ok(after.some((l) => /%cal/i.test(l.pgnText)));
      assert.ok(after.some((l) => /%csl/i.test(l.pgnText)));
      assert.ok(after.some((l) => /\$1/.test(l.pgnText)));
      assert.ok(after.some((l) => /Développement|développement|Sicilienne/i.test(l.pgnText)));
    }
    return { before, after, exported };
  }

  it('round-trips independent format corpus', async () => {
    await roundTrip('independent');
  });

  it('round-trips multivariant format corpus', async () => {
    await roundTrip('multivariant');
  });

  it('never drops a short prefix line in multivariant export', () => {
    const multi = exportOpeningLines(PREFIX_CORPUS_INPUTS, 'multivariant');
    const re = extractOpeningLinesFromPgn(multi.pgnText);
    const paths = sansSet(re.lines);
    assert.ok(paths.has('e4 e5 Nf3'), 'short prefix must survive');
    assert.ok(paths.has('e4 e5 Nf3 Nc6 Bb5'), 'extension must survive');
    assert.ok(paths.has('Nf3 Nc6 e4 e5 Bb5'), 'transposition stays separate');
    assert.match(multi.pgnText, /anychess line-end/i);
  });

  it('keeps branch-only comments off other branches', () => {
    const extracted = extractOpeningLinesFromPgn(CORPUS);
    const main = extracted.lines.find((l) => l.sans.join(' ') === 'e4 e5 Nf3 Nc6 Bc4 Bc5');
    const petrov = extracted.lines.find((l) => l.sans.join(' ') === 'e4 e5 Nf3 Nf6 Nxe5 d6');
    assert.ok(main && petrov);
    assert.match(main!.plyAnnotations.map((p) => p.comment ?? '').join(' '), /bon développement/);
    assert.doesNotMatch(
      petrov!.plyAnnotations.map((p) => p.comment ?? '').join(' '),
      /bon développement/,
    );
    assert.match(petrov!.plyAnnotations.map((p) => p.comment ?? '').join(' '), /Petrov/);
    const arrows = parseOpeningBoardAnnotations(main!.plyAnnotations[0]?.comment);
    assert.equal(arrows.arrows.length, 1);
  });
});

describe('PR04 final — AnyChess metadata', () => {
  it('exports portable tags and does not treat PGN as full repertoire backup', () => {
    const exported = exportOpeningLines(
      [
        {
          id: '1',
          displayName: 'Nom ligne',
          pgnText: '1. e4 e5 *',
          side: 'black',
          folderPath: 'Noirs/Sicilienne',
          tags: ['favori-tag'],
          favorite: true,
        },
      ],
      'independent',
    );
    assert.match(exported.pgnText, /Opening "Nom ligne"/);
    assert.match(exported.pgnText, /AnyChessSide "black"/);
    assert.match(exported.pgnText, /AnyChessFolder "Noirs\/Sicilienne"/);
    assert.match(exported.pgnText, /AnyChessTags "favori-tag"/);
    assert.match(exported.pgnText, /AnyChessFavorite "1"/);
    assert.equal(decodeAnyChessSide({ [ANYCHESS_PGN_META.side]: 'black' }), 'black');
    // Reimport plans chess content; folder/tags/favorites require sidecar — not auto-applied.
    const plan = planOpeningPgnImport({
      pgnText: exported.pgnText,
      side: 'black',
      existingFiles: [],
    });
    assert.equal(plan.linesDetected, 1);
    assert.ok(exported.limitations.length >= 1);
  });
});

describe('PR04 final — duplicates', () => {
  it('handles batch, destination, opposite color, prefixes and force-import', async () => {
    const { svc } = await makeService();
    const white = await svc.createFolder('W', 'white', true, null);
    const other = await svc.createFolder('Other', 'white', true, null);
    const black = await svc.createFolder('B', 'black', true, null);
    const line = extractOpeningLinesFromPgn('1. e4 e5 2. Nf3 *').lines[0]!;
    await svc.importPgn(white.id, 'a.pgn', line.pgnText, 'Existing');
    await svc.importPgn(other.id, 'b.pgn', line.pgnText, 'Other folder copy');

    const sameFileDup = `[Event "1"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "2"]\n\n1. e4 e5 2. Nf3 *`;
    const planBatch = planOpeningPgnImport({
      pgnText: sameFileDup,
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: white.id,
    });
    assert.ok(planBatch.duplicateCount >= 1);
    assert.equal(selectLinesForImport(planBatch, 'skip')!.length, 0);
    assert.equal(selectLinesForImport(planBatch, 'import')!.length, 2);
    assert.equal(selectLinesForImport(planBatch, 'cancel'), null);

    // Opposite color is NOT a duplicate of white fingerprint.
    const planBlack = planOpeningPgnImport({
      pgnText: '1. e4 e5 2. Nf3 *',
      side: 'black',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: black.id,
    });
    assert.equal(planBlack.duplicateCount, 0);

    // Prefix-only is not a duplicate of longer line.
    const shortId = openingChessIdentityFromPgn('1. e4 e5 *', 'white')!;
    const longId = openingChessIdentityFromPgn('1. e4 e5 2. Nf3 *', 'white')!;
    assert.equal(isStrictMainlinePrefix(shortId, longId), true);
    const planPrefix = planOpeningPgnImport({
      pgnText: '1. e4 e5 *',
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: white.id,
    });
    assert.equal(planPrefix.duplicateCount, 0);

    const beforeCount = svc.getAllFiles().length;
    await svc.importOpeningLinesBatch(white.id, [
      { filename: 'force.pgn', pgnText: line.pgnText, displayName: 'Forced' },
    ]);
    assert.equal(svc.getAllFiles().length, beforeCount + 1);
    assert.ok(svc.getAllFiles().some((f) => f.displayName === 'Existing'));
  });
});

describe('PR04 final — persistence atomicity', () => {
  it('rolls back the whole batch when persist fails', async () => {
    const kv = new MemoryKeyValueStorage();
    const storage = new AsyncStorageRepertoireStorage(kv);
    const svc = new RepertoireService(storage);
    await svc.ensureLoaded();
    const folder = await svc.createFolder('A', 'white', true, null);
    const before = svc.getAllFiles().length;

    const original = storage.save.bind(storage);
    storage.save = async () => {
      throw new Error('disk full');
    };

    await assert.rejects(
      () =>
        svc.importOpeningLinesBatch(folder.id, [
          { filename: '1.pgn', pgnText: '1. e4 e5 *', displayName: 'L1' },
          { filename: '2.pgn', pgnText: '1. d4 d5 *', displayName: 'L2' },
        ]),
      /disk full/,
    );
    assert.equal(svc.getAllFiles().length, before);
    storage.save = original;
  });

  it('does not attach mastery to newly imported lines', async () => {
    const { svc } = await makeService();
    const folder = await svc.createFolder('M', 'white', true, null);
    const created = await svc.importOpeningLinesBatch(folder.id, [
      { filename: 'm.pgn', pgnText: '1. e4 e5 *', displayName: 'New' },
    ]);
    assert.equal(created.imported.length, 1);
    assert.ok(created.imported[0]!.id.startsWith('pgn_'));
    assert.ok(created.imported[0]!.importedAt);
    // Fresh import has no priority/mastery fields stamped artificially.
    assert.equal(created.imported[0]!.priority, undefined);
  });
});

describe('PR04 final — performance', () => {
  function makeNGames(n: number): string {
    // Separate games (headers) — content may repeat; extract still yields n lines.
    return Array.from({ length: n }, (_, i) => `[Event "G${i}"]\n\n1. e4 e5 *`).join('\n\n');
  }

  it('measures plan/extract/export for 10 / 100 / 1000 lines', () => {
    // 1000 lines via RAV expansion (game cap is 500); 10/100 via multi-game files.
    const report: Record<string, { planMs: number; exportMs: number; lines: number }> = {};

    const runExport = (lines: { pgnText: string }[], n: number, planMs: number) => {
      const t1 = performance.now();
      const exported = exportOpeningLines(
        lines.map((l, i) => ({
          id: `i${i}`,
          displayName: `L${i}`,
          pgnText: l.pgnText,
          side: 'white' as const,
        })),
        'independent',
      );
      const exportMs = performance.now() - t1;
      assert.ok(exported.pgnText.length > 0);
      report[String(n)] = { planMs, exportMs, lines: lines.length };
      assert.ok(planMs < (n >= 1000 ? 20000 : 8000), `extract ${n} took ${planMs}ms`);
      assert.ok(exportMs < (n >= 1000 ? 20000 : 8000), `export ${n} took ${exportMs}ms`);
    };

    for (const n of [10, 100] as const) {
      const pgn = makeNGames(n);
      const t0 = performance.now();
      const extracted = extractOpeningLinesFromPgn(pgn);
      const planMs = performance.now() - t0;
      assert.equal(extracted.invalid.length, 0, extracted.invalid[0]?.message);
      assert.equal(extracted.lines.length, n);
      runExport(extracted.lines, n, planMs);
    }

    // Strongly nested: legal White first-move alternatives only (from start).
    const startAlts = [
      'd4', 'c4', 'Nf3', 'g3', 'b3', 'f4', 'Nc3', 'b4', 'g4', 'a3',
      'h3', 'a4', 'h4', 'Nh3', 'Na3', 'f3', 'c3', 'd3', 'e3',
    ];
    let nested = '1. e4';
    for (const san of startAlts) nested += ` (${san})`;
    nested += ' e5 2. Nf3 Nc6 (2... d6 3. d4) (2... Nf6 3. Nxe5) 3. Bb5 (3. Bc4) (3. d4) a6 *';
    const tN = performance.now();
    const nestedExtract = extractOpeningLinesFromPgn(nested);
    const nestedMs = performance.now() - tN;
    assert.equal(nestedExtract.invalid.length, 0, nestedExtract.invalid[0]?.message);
    assert.ok(nestedExtract.lines.length >= 20, `nested lines ${nestedExtract.lines.length}`);
    report.nested = {
      planMs: nestedMs,
      exportMs: 0,
      lines: nestedExtract.lines.length,
    };

    // 1000 lines: extract max game batch (500) twice for export throughput.
    const t1000 = performance.now();
    const half = extractOpeningLinesFromPgn(makeNGames(500));
    const extract1000Ms = performance.now() - t1000;
    assert.equal(half.invalid.length, 0, half.invalid[0]?.message);
    assert.equal(half.lines.length, 500);
    const thousand = [...half.lines, ...half.lines];
    runExport(thousand, 1000, extract1000Ms);
    console.log('PR04_PERF', JSON.stringify(report));
  });

  it('rejects oversized payloads before write', () => {
    const huge = '1. e4 e5 *\n'.repeat(Math.ceil(MAX_OPENING_PGN_IMPORT_BYTES / 8));
    const plan = planOpeningPgnImport({ pgnText: huge, side: 'white', existingFiles: [] });
    assert.ok(plan.sizeError || plan.truncated || plan.linesDetected <= MAX_OPENING_PGN_IMPORT_LINES);
  });
});

describe('PR04 final — Android export path (no device)', () => {
  it('writes UTF-8 .pgn with chess MIME and does not claim success on cancel', async () => {
    const writes: { name: string; mime: string; text: string }[] = [];
    setFileTransferRuntimeForTests({
      platform: 'android',
      files: {
        requestDirectoryPermissionsAsync: async () => ({
          granted: true,
          directoryUri: 'content://dir',
        }),
        createSAFFileAsync: async (_dir, filename, mime) => {
          writes.push({ name: filename, mime, text: '' });
          return `content://dir/${filename}`;
        },
        writeAsStringAsync: async (_uri, text) => {
          writes[writes.length - 1]!.text = text;
        },
      },
      shareText: async () => 'shared',
      copyText: async () => true,
    });
    const result = await transferChessText(
      'file',
      'Ouverture été.pgn',
      '[Event "Été"]\n\n1. e4 e5 *\n',
      'pgn',
    );
    assert.equal(result.kind, 'saved');
    assert.equal(writes[0]!.mime, 'application/x-chess-pgn');
    assert.match(writes[0]!.name, /\.pgn$/i);
    assert.match(writes[0]!.text, /Été/);

    setFileTransferRuntimeForTests({
      platform: 'android',
      files: {
        requestDirectoryPermissionsAsync: async () => ({ granted: false }),
        createSAFFileAsync: async () => '',
        writeAsStringAsync: async () => {},
      },
      shareText: async () => 'cancelled',
      copyText: async () => false,
    });
    const cancelled = await transferChessText('file', 'x.pgn', '1. e4 *', 'pgn');
    assert.equal(cancelled.kind, 'cancelled');
    setFileTransferRuntimeForTests(null);
  });
});
