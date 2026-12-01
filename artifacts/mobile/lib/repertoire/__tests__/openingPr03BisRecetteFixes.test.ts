/**
 * PR03 bis — Pixel recette fixes: multi-move UI path, annotation tools, version.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RepertoireService } from '../RepertoireService.ts';
import {
  mergeCommentWithBoardAnnotations,
  parseOpeningBoardAnnotations,
  type OpeningAnnotationColorKey,
  type OpeningBoardAnnotations,
} from '../openingBoardAnnotations.ts';
import { migrateOpeningHierarchy } from '../folderTree.ts';
import {
  emptyRepertoireStore,
  type RepertoireStoreSnapshot,
} from '../storage/types.ts';
import type { RepertoireStorage } from '../storage/RepertoireStorage.ts';
import { APP_VERSION, formatAppVersionLabel } from '../../app/version.ts';
import colors from '../../../constants/colors.ts';
import { displayReviewedMoveComment } from '../reviewLineComment.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const PGN = '1. e4 e5 2. Nf3 Nc6 *';

function memoryStorage(): RepertoireStorage & { peek(): RepertoireStoreSnapshot } {
  let snap = emptyRepertoireStore();
  return {
    async load() {
      return migrateOpeningHierarchy(structuredClone(snap)).snapshot;
    },
    async save(next) {
      snap = structuredClone(next);
    },
    async clear() {
      snap = emptyRepertoireStore();
    },
    peek() {
      return snap;
    },
  };
}

async function service() {
  const storage = memoryStorage();
  const svc = new RepertoireService(storage);
  await svc.ensureLoaded();
  return { svc };
}

function toggleSquareComment(
  comment: string,
  square: string,
  colorKey: OpeningAnnotationColorKey,
): string {
  const current = parseOpeningBoardAnnotations(comment);
  const existing = current.squares.find((entry) => entry.square === square);
  const others = current.squares.filter((entry) => entry !== existing);
  const next: OpeningBoardAnnotations =
    existing && existing.colorKey === colorKey
      ? { ...current, squares: others }
      : { ...current, squares: [...others, { square, colorKey }] };
  const human = comment.replace(/\[%\s*(?:cal|csl)\s+[^\]]*\]/gi, '').trim();
  return mergeCommentWithBoardAnnotations(human, next);
}

describe('PR03 bis — displayed version', () => {
  it('matches package.json and Expo app.json 0.0.8', () => {
    const pkg = JSON.parse(readFileSync(join(mobileRoot, 'package.json'), 'utf8'));
    const app = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8'));
    assert.equal(pkg.version, '0.0.8');
    assert.equal(app.expo.version, '0.0.8');
    assert.equal(APP_VERSION, '0.0.8');
    assert.equal(formatAppVersionLabel(), 'AnyChess V0.0.8');
  });
});

describe('PR03 bis — multi-select move UI wiring', () => {
  it('manage uses atomic moveSelection for bulk file and mixed moves', () => {
    const manage = readFileSync(join(mobileRoot, 'app/openings/manage.tsx'), 'utf8');
    assert.match(manage, /applyAtomicMove/);
    assert.match(manage, /moveSelection/);
    assert.match(manage, /openBulkMove/);
    assert.match(manage, /move-selection-btn/);
    assert.match(manage, /selectBtnPrimary/);
    assert.match(manage, /flexWrap:\s*'wrap'/);
    assert.doesNotMatch(manage, /applyMoveMany/);
    assert.doesNotMatch(manage, /movePgns/);
    assert.match(manage, /FolderPickModal/);
    assert.match(manage, /movingFolderIds=\{/);
  });

  it('atomically moves several studies and clears prior folder membership', async () => {
    const { svc } = await service();
    const a = await svc.createFolder('A', 'white');
    const b = await svc.createFolder('B', 'white');
    const dest = await svc.createFolder('Dest', 'white');
    const f1 = await svc.importPgn(a.id, '1.pgn', PGN, 'L1');
    const f2 = await svc.importPgn(a.id, '2.pgn', '1. d4 *', 'L2');
    const f3 = await svc.importPgn(b.id, '3.pgn', '1. c4 *', 'L3');
    await svc.moveSelection([], [f1.id, f2.id, f3.id], {
      kind: 'folder',
      folderId: dest.id,
    });
    assert.equal(svc.getFile(f1.id)!.folderId, dest.id);
    assert.equal(svc.getFile(f2.id)!.folderId, dest.id);
    assert.equal(svc.getFile(f3.id)!.folderId, dest.id);
  });

  it('atomically moves several folders plus an uncovered study', async () => {
    const { svc } = await service();
    const root = await svc.createFolder('Root', 'white');
    const left = await svc.createFolder('Left', 'white', true, root.id);
    const right = await svc.createFolder('Right', 'white', true, root.id);
    const orphan = await svc.createFolder('Orphan', 'white');
    const dest = await svc.createFolder('Dest', 'white');
    const loose = await svc.importPgn(orphan.id, 'x.pgn', PGN, 'Loose');
    await svc.moveSelection([left.id, right.id], [loose.id], {
      kind: 'folder',
      folderId: dest.id,
    });
    assert.equal(svc.getFolder(left.id)!.parentId, dest.id);
    assert.equal(svc.getFolder(right.id)!.parentId, dest.id);
    assert.equal(svc.getFile(loose.id)!.folderId, dest.id);
  });
});

describe('PR03 bis — annotation square tool', () => {
  it('exposes explicit arrow and square tools in annotate UI', () => {
    const annotate = readFileSync(join(mobileRoot, 'app/openings/annotate.tsx'), 'utf8');
    assert.match(annotate, /annotationTool/);
    assert.match(annotate, /opening-annotate-tool-arrow/);
    assert.match(annotate, /opening-annotate-tool-square/);
    assert.match(annotate, /annotationTool === 'square'/);
    assert.match(annotate, /toggleSquare/);
  });

  it('square tool toggles %csl without creating %cal', () => {
    const withSquare = toggleSquareComment('Note', 'e4', 'G');
    const parsed = parseOpeningBoardAnnotations(withSquare);
    assert.equal(parsed.squares.length, 1);
    assert.equal(parsed.squares[0]?.square, 'e4');
    assert.equal(parsed.arrows.length, 0);
    assert.match(withSquare, /%csl/);
    assert.doesNotMatch(withSquare, /%cal/);

    const removed = toggleSquareComment(withSquare, 'e4', 'G');
    assert.equal(parseOpeningBoardAnnotations(removed).squares.length, 0);
  });

  it('ChessBoard paints square tints as overlays (visible with selection)', () => {
    const board = readFileSync(join(mobileRoot, 'components/ChessBoard.tsx'), 'utf8');
    assert.match(board, /board-square-tint-/);
    assert.match(board, /opacity:\s*0\.55/);
  });
});

describe('PR03 bis — exercise comments never leak board marks', () => {
  it('strips %cal/%csl from reviewed-move prose', () => {
    const text = displayReviewedMoveComment(
      {
        comment: 'Préparer d4 [%cal Ge2e4][%csl Rf7]',
        gameIndex: 0,
        nodeId: 'n1',
      },
      null,
    );
    assert.equal(text, 'Préparer d4');
    assert.doesNotMatch(text, /%cal|%csl|Ge2e4|Rf7/);
  });

  it('returns empty when the comment is only board directives', () => {
    const text = displayReviewedMoveComment(
      {
        comment: '[%cal Ge2e4][%csl Rf7]',
        gameIndex: 0,
        nodeId: 'n1',
      },
      null,
    );
    assert.equal(text, '');
  });
});

describe('PR03 bis — theme audit (dark-only product)', () => {
  it('keeps a single dark palette for light and dark scheme aliases', () => {
    assert.equal(colors.light.background, colors.dark.background);
    assert.equal(colors.light.foreground, colors.dark.foreground);
    assert.equal(colors.light.primary, '#F5A623');
    assert.equal(colors.palette.background, '#0B1728');
  });

  it('openings surfaces use theme tokens rather than light-only hardcodes', () => {
    const manage = readFileSync(join(mobileRoot, 'app/openings/manage.tsx'), 'utf8');
    const tree = readFileSync(join(mobileRoot, 'components/openings/ManageOpeningTree.tsx'), 'utf8');
    const filter = readFileSync(join(mobileRoot, 'components/openings/OpeningFilterBar.tsx'), 'utf8');
    const tags = readFileSync(join(mobileRoot, 'components/openings/OpeningTagsModal.tsx'), 'utf8');
    for (const src of [manage, tree, filter, tags]) {
      assert.match(src, /useColors/);
      assert.doesNotMatch(src, /backgroundColor:\s*'#fff(fff)?'/i);
      assert.doesNotMatch(src, /backgroundColor:\s*'white'/i);
      assert.doesNotMatch(src, /color:\s*'black'/i);
    }
  });
});
