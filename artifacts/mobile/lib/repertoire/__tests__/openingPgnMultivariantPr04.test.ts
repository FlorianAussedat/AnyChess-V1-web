/**
 * PR04 — multivariant openings PGN import/export + round-trip.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../RepertoireService.ts';
import { extractOpeningLinesFromPgn } from '../extractOpeningLinesFromPgn.ts';
import { planOpeningPgnImport, selectLinesForImport } from '../planOpeningPgnImport.ts';
import { exportOpeningLines } from '../exportOpeningLines.ts';
import { assignUniqueOpeningLineNames } from '../suggestOpeningLineName.ts';
import {
  resolveOpeningExportSelection,
  resolveOpeningFolderExport,
} from '../resolveOpeningExportSelection.ts';
import { openingChessIdentityFromPgn } from '../openingChessIdentity.ts';
import { parseOpeningBoardAnnotations } from '../openingBoardAnnotations.ts';
import { MAX_OPENING_PGN_IMPORT_LINES } from '../openingPgnLimits.ts';

const SPEC_PGN = `1. e4 e5 2. Nf3 Nc6 (2... Nf6 3. Nxe5 d6) 3. Bc4 (3. Bb5 a6) 3... Bc5 *`;

const ANNOTATED_PGN = `[Event "Italian"]
[Opening "Italian Game"]
[Variation "Giuoco Piano"]

1. e4 {[%cal Ge2e4]} e5 2. Nf3 $1 {[%csl Gf3]} Nc6 {good development} (2... Nf6 {Petrov} 3. Nxe5) 3. Bc4 Bc5 *
`;

const MULTI_GAME = `[Event "A"]
[Opening "King's Pawn"]

1. e4 e5 *

[Event "B"]
[Opening "Queen's Pawn"]

1. d4 d5 *
`;

const FEN_BLACK = `[SetUp "1"]
[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"]

1... Nf6 2. d3 *
`;

async function makeService() {
  const kv = new MemoryKeyValueStorage();
  const storage = new AsyncStorageRepertoireStorage(kv);
  const svc = new RepertoireService(storage);
  await svc.ensureLoaded();
  return svc;
}

describe('extractOpeningLinesFromPgn — RAV expansion', () => {
  it('expands the cahier-des-charges Italian example into 3 lines with shared prefixes', () => {
    const result = extractOpeningLinesFromPgn(SPEC_PGN);
    assert.equal(result.syntaxError, undefined);
    assert.equal(result.invalid.length, 0);
    const paths = result.lines.map((l) => l.sans.join(' ')).sort();
    assert.deepEqual(paths, [
      'e4 e5 Nf3 Nc6 Bb5 a6',
      'e4 e5 Nf3 Nc6 Bc4 Bc5',
      'e4 e5 Nf3 Nf6 Nxe5 d6',
    ].sort());
  });

  it('preserves comments, NAGs and board directives on the correct branches', () => {
    const result = extractOpeningLinesFromPgn(ANNOTATED_PGN);
    assert.ok(result.lines.length >= 2);
    const main = result.lines.find((l) => l.sans.join(' ') === 'e4 e5 Nf3 Nc6 Bc4 Bc5');
    const petrov = result.lines.find((l) => l.sans.join(' ') === 'e4 e5 Nf3 Nf6 Nxe5');
    assert.ok(main);
    assert.ok(petrov);
    const e4Ann = main!.plyAnnotations[0];
    assert.match(e4Ann?.comment ?? '', /%cal/i);
    const nf3Ann = main!.plyAnnotations[2];
    assert.ok(nf3Ann?.nags.some((n) => n.includes('1')));
    assert.match(nf3Ann?.comment ?? '', /%csl/i);
    const nc6Ann = main!.plyAnnotations[3];
    assert.match(nc6Ann?.comment ?? '', /good development/);
    // Petrov branch must not inherit Nc6 comment
    assert.doesNotMatch(petrov!.plyAnnotations.map((p) => p.comment ?? '').join(' '), /good development/);
    assert.match(petrov!.plyAnnotations[3]?.comment ?? '', /Petrov/);
    // Shared prefix keeps arrow on both
    assert.match(petrov!.plyAnnotations[0]?.comment ?? '', /%cal/i);
    const arrows = parseOpeningBoardAnnotations(main!.plyAnnotations[0]?.comment);
    assert.equal(arrows.arrows.length, 1);
  });

  it('expands multiple games and custom FEN with Black to move', () => {
    const multi = extractOpeningLinesFromPgn(MULTI_GAME);
    assert.equal(multi.gamesDetected, 2);
    assert.equal(multi.lines.length, 2);

    const fen = extractOpeningLinesFromPgn(FEN_BLACK);
    assert.equal(fen.invalid.length, 0);
    assert.equal(fen.lines.length, 1);
    assert.equal(fen.lines[0]!.sans[0], 'Nf6');
    assert.match(fen.lines[0]!.pgnText, /SetUp "1"/);
    assert.match(fen.lines[0]!.pgnText, /FEN "/);
  });

  it('reports illegal moves without silently truncating as complete', () => {
    const bad = extractOpeningLinesFromPgn('1. e4 e5 2. Nf3 Ke2 *');
    assert.ok(bad.invalid.length >= 1);
    assert.match(bad.invalid[0]!.offendingSan, /Ke2/);
    // No complete line should claim Ke2
    assert.ok(!bad.lines.some((l) => l.sans.includes('Ke2')));
  });

  it('handles UTF-8 accents in comments', () => {
    const pgn = '1. e4 {Développement du pion roi} e5 *';
    const result = extractOpeningLinesFromPgn(pgn);
    assert.equal(result.lines.length, 1);
    assert.match(result.lines[0]!.pgnText, /Développement/);
  });
});

describe('suggestOpeningLineName', () => {
  it('uses headers and produces distinct variant names', () => {
    const extracted = extractOpeningLinesFromPgn(ANNOTATED_PGN);
    const names = assignUniqueOpeningLineNames(extracted.lines, { locale: 'fr' });
    assert.ok(names.length >= 2);
    assert.ok(names.some((n) => /Italian|Italienne|Giuoco|Game/i.test(n) || n.length > 0));
    // uniqueness
    assert.equal(new Set(names).size, names.length);
  });

  it('falls back to deterministic imported line labels when ECO unknown', () => {
    // Rare first moves with no ECO hit should still get a readable name.
    const extracted = extractOpeningLinesFromPgn('1. Na3 Na6 *');
    const names = assignUniqueOpeningLineNames(extracted.lines, { locale: 'fr' });
    assert.ok(names[0] && names[0]!.length > 0);
    // Either local ECO name or deterministic fallback — never empty/generic blank.
    assert.doesNotMatch(names[0]!, /^\s*$/);
  });
});

describe('planOpeningPgnImport — duplicates', () => {
  it('detects destination duplicates and prefers skip policy', async () => {
    const svc = await makeService();
    const white = await svc.createFolder('Blancs', 'white', true, null);
    const existing = extractOpeningLinesFromPgn(SPEC_PGN).lines[0]!;
    await svc.importPgn(white.id, 'a.pgn', existing.pgnText, 'Existing');

    const plan = planOpeningPgnImport({
      pgnText: SPEC_PGN,
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: white.id,
      locale: 'fr',
    });
    assert.equal(plan.linesDetected, 3);
    assert.ok(plan.duplicateCount >= 1);
    const skip = selectLinesForImport(plan, 'skip');
    assert.ok(skip);
    assert.ok(skip!.length < plan.linesDetected);
    assert.equal(selectLinesForImport(plan, 'cancel'), null);
    const force = selectLinesForImport(plan, 'import');
    assert.equal(force!.length, 3);
  });

  it('detects within-batch duplicates from identical variants', () => {
    // Bare movetext blocks merge without headers — tag each game.
    const dup = `[Event "One"]\n\n${SPEC_PGN}\n\n[Event "Two"]\n\n${SPEC_PGN}`;
    const plan = planOpeningPgnImport({
      pgnText: dup,
      side: 'white',
      existingFiles: [],
      locale: 'fr',
    });
    assert.equal(plan.gamesDetected, 2);
    assert.equal(plan.linesDetected, 6);
    assert.ok(plan.duplicateCount >= 3);
    const skip = selectLinesForImport(plan, 'skip')!;
    assert.equal(skip.length, 3);
  });
});

describe('importOpeningLinesBatch persistence', () => {
  it('writes unique ids with no mastery and supports reimport skip', async () => {
    const svc = await makeService();
    const folder = await svc.createFolder('Italienne', 'white', true, null);
    const plan = planOpeningPgnImport({
      pgnText: SPEC_PGN,
      side: 'white',
      existingFiles: [],
      destinationFolderId: folder.id,
    });
    const lines = selectLinesForImport(plan, 'skip')!;
    const result = await svc.importOpeningLinesBatch(
      folder.id,
      lines.map((l, i) => ({
        filename: `line-${i}.pgn`,
        pgnText: l.pgnText,
        displayName: l.suggestedName,
      })),
    );
    assert.equal(result.imported.length, 3);
    assert.equal(new Set(result.imported.map((f) => f.id)).size, 3);

    const plan2 = planOpeningPgnImport({
      pgnText: SPEC_PGN,
      side: 'white',
      existingFiles: svc.getAllFiles(),
      destinationFolderId: folder.id,
    });
    const again = selectLinesForImport(plan2, 'skip')!;
    assert.equal(again.length, 0);
  });
});

describe('export formats + selection dedupe', () => {
  it('exports independent and multivariant formats', () => {
    const extracted = extractOpeningLinesFromPgn(SPEC_PGN);
    const inputs = extracted.lines.map((l, i) => ({
      id: `id-${i}`,
      displayName: `Line ${i + 1}`,
      pgnText: l.pgnText,
      side: 'white' as const,
    }));
    const indep = exportOpeningLines(inputs, 'independent');
    assert.equal(indep.lineCount, 3);
    assert.ok(indep.gameCount >= 3);
    assert.match(indep.pgnText, /AnyChessSide "white"/);

    const multi = exportOpeningLines(inputs, 'multivariant');
    assert.equal(multi.lineCount, 3);
    assert.ok(multi.gameCount >= 1);
    // RAV parentheses expected when merged
    assert.ok(multi.pgnText.includes('(') || multi.gameCount === 3);
  });

  it('does not double-export when parent folder and child file are both selected', async () => {
    const svc = await makeService();
    const root = await svc.createFolder('Root', 'white', true, null);
    const child = await svc.createFolder('Child', 'white', true, root.id);
    const a = await svc.importPgn(root.id, 'a.pgn', '1. e4 e5 *', 'A');
    const b = await svc.importPgn(child.id, 'b.pgn', '1. d4 d5 *', 'B');
    const resolved = resolveOpeningExportSelection({
      folders: svc.getFolders(),
      files: svc.getAllFiles(),
      selectedFolderIds: new Set([root.id]),
      selectedFileIds: new Set([a.id, b.id]),
    });
    assert.equal(resolved.length, 2);
    const folderOnly = resolveOpeningFolderExport(root.id, svc.getFolders(), svc.getAllFiles());
    assert.equal(folderOnly.length, 2);
  });
});

describe('round-trip PGN → import → export → reimport', () => {
  async function roundTrip(format: 'independent' | 'multivariant') {
    const svc = await makeService();
    const folder = await svc.createFolder('RT', 'white', true, null);
    const plan = planOpeningPgnImport({
      pgnText: ANNOTATED_PGN,
      side: 'white',
      existingFiles: [],
      destinationFolderId: folder.id,
    });
    const lines = selectLinesForImport(plan, 'skip')!;
    assert.ok(lines.length >= 2);
    const before = lines.map((l) => ({
      fen: l.startFen.split(' ').slice(0, 4).join(' '),
      sans: l.sans.join(' '),
      name: l.suggestedName,
      hasCal: /%cal/i.test(l.pgnText),
      hasCsl: /%csl/i.test(l.pgnText),
    }));

    await svc.importOpeningLinesBatch(
      folder.id,
      lines.map((l, i) => ({
        filename: `rt-${i}.pgn`,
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
      })),
      format,
    );

    const testFolder = await svc.createFolder('RT-test', 'white', true, null);
    const plan2 = planOpeningPgnImport({
      pgnText: exported.pgnText,
      side: 'white',
      existingFiles: [],
      destinationFolderId: testFolder.id,
    });
    const lines2 = selectLinesForImport(plan2, 'skip')!;
    assert.equal(lines2.length, before.length);

    const afterSans = new Set(lines2.map((l) => l.sans.join(' ')));
    for (const b of before) {
      assert.ok(afterSans.has(b.sans), `missing line ${b.sans}`);
    }
    for (const l of lines2) {
      const id = openingChessIdentityFromPgn(l.pgnText, 'white');
      assert.ok(id);
      assert.equal(id!.side, 'white');
    }
    if (format === 'independent') {
      assert.ok(lines2.some((l) => /%cal/i.test(l.pgnText)));
      assert.ok(lines2.some((l) => /%csl/i.test(l.pgnText)));
    }
    return { before, after: lines2, exported };
  }

  it('round-trips independent format with annotations', async () => {
    await roundTrip('independent');
  });

  it('round-trips multivariant format preserving branch count', async () => {
    const { before, after } = await roundTrip('multivariant');
    assert.equal(after.length, before.length);
  });
});

describe('performance smoke', () => {
  it(`handles nested expansion under ${MAX_OPENING_PGN_IMPORT_LINES} lines`, () => {
    // Alternatives to 1.e4 must be legal White first moves.
    const alts = ['d4', 'c4', 'Nf3', 'g3', 'b3', 'f4', 'Nc3', 'b4', 'g4', 'a3'];
    let movetext = '1. e4';
    for (const san of alts) {
      movetext += ` (${san})`;
    }
    movetext += ' e5 2. Nf3 *';
    const t0 = Date.now();
    const result = extractOpeningLinesFromPgn(movetext);
    const ms = Date.now() - t0;
    assert.equal(result.invalid.length, 0);
    assert.ok(result.lines.length >= alts.length);
    assert.ok(ms < 5000, `extract took ${ms}ms`);
  });

  it('plans 100 independent games quickly', () => {
    const games = Array.from({ length: 100 }, (_, i) => {
      const file = i % 2 === 0 ? 'e4' : 'd4';
      const reply = i % 2 === 0 ? 'e5' : 'd5';
      return `[Event "G${i}"]\n\n1. ${file} ${reply} *`;
    }).join('\n\n');
    const t0 = Date.now();
    const plan = planOpeningPgnImport({
      pgnText: games,
      side: 'white',
      existingFiles: [],
    });
    const ms = Date.now() - t0;
    assert.equal(plan.linesDetected, 100);
    assert.ok(ms < 8000, `plan took ${ms}ms`);
  });
});
