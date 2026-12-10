/**
 * Non-regression: active-path expansion, FEN sync, list/graphic visibility,
 * White/Black filtering, and large-repertoire expand policy.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import {
  buildOpeningTree,
  computeExpandedForActivePath,
  collectVisibleTreeRows,
  findNodeBySans,
  layoutVisibleTree,
  type OpeningTreeLineRef,
} from '../index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function line(
  partial: Partial<OpeningTreeLineRef> & Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'fold',
    displayName: partial.displayName ?? partial.pathId,
    folderName: 'F',
    side: partial.side ?? 'white',
    contentRevision: 0,
    startFen: DEFAULT_FEN,
    favorite: false,
    tags: [],
    ...partial,
  };
}

function italianForest() {
  // Legal early Qf3: 1.e4 e5 2.Qf3 (f3 free because e-pawn already advanced).
  return buildOpeningTree({
    lines: [
      line({
        fileId: 'f1',
        pathId: 'main',
        pathSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
        displayName: 'Italian',
      }),
      line({
        fileId: 'f1',
        pathId: 'd3',
        pathSans: ['e4', 'e5', 'Nf3', 'Nc6', 'd3'],
        displayName: 'Quiet',
      }),
      line({
        fileId: 'f1',
        pathId: 'qf3',
        pathSans: ['e4', 'e5', 'Qf3', 'Nc6'],
        displayName: 'Qf3 line',
      }),
      line({
        fileId: 'f1',
        pathId: 'sic',
        pathSans: ['e4', 'c5', 'Nf3'],
        displayName: 'Sicilian',
      }),
      line({
        fileId: 'f2',
        pathId: 'd4',
        pathSans: ['d4', 'd5'],
        displayName: 'Queen',
      }),
    ],
  });
}

describe('active-path expansion (critical Pixel desync)', () => {
  it('starts collapsed to roots only — graphic would only show root children', () => {
    const forest = italianForest();
    const root = forest.roots[0]!;
    const expanded = computeExpandedForActivePath(forest, root);
    const laid = layoutVisibleTree(forest, expanded, root);
    const labels = laid.map((n) => n.label).sort();
    assert.ok(labels.includes('●'));
    assert.ok(labels.includes('e4'));
    assert.ok(labels.includes('d4'));
    assert.ok(!labels.includes('e5'), 'deeper nodes stay collapsed at root');
    assert.ok(!labels.includes('Qf3'));
  });

  it('navigating to the 4th ply from a collapsed tree expands ancestors', () => {
    const forest = italianForest();
    const root = forest.roots[0]!;
    const collapsed = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, root),
      root,
    );
    assert.ok(!collapsed.some((n) => n.label === 'Nc6'));

    const fourth = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6']);
    assert.ok(fourth);
    const node = forest.nodes.get(fourth!)!;
    assert.equal(node.san, 'Nc6');
    assert.equal(node.plyIndex, 4);

    const expanded = computeExpandedForActivePath(forest, fourth);
    const pathSans = ['e4', 'e5', 'Nf3', 'Nc6'];
    let cur = root;
    for (const san of pathSans) {
      assert.ok(expanded.has(cur), `parent before ${san} expanded`);
      cur = forest.nodes.get(cur)!.childIds.find((id) => forest.nodes.get(id)?.san === san)!;
    }
    assert.ok(expanded.has(fourth!));

    const laid = layoutVisibleTree(forest, expanded, fourth);
    const labels = new Set(laid.map((n) => n.label));
    assert.ok(labels.has('Nc6'), '4th ply visible');
    assert.ok(labels.has('e5'));
    assert.ok(labels.has('Nf3'));
    assert.ok(labels.has('Bc4') && labels.has('d3'), 'continuations of active visible');
    assert.ok(labels.has('Qf3'), 'alternative to Nf3 stays visible');
    const c5 = laid.find((n) => n.label === 'c5');
    assert.ok(c5, 'alternative to e5 stays visible');
    assert.equal(laid.filter((n) => n.label === 'Nf3').length, 1);
    assert.equal(node.fen.split(/\s+/)[1], 'w');
  });

  it('navigating to Qf3 keeps FEN and graphic selection synchronized', () => {
    const forest = italianForest();
    const qf3 = findNodeBySans(forest, ['e4', 'e5', 'Qf3']);
    assert.ok(qf3, 'Qf3 line must be representable');
    const node = forest.nodes.get(qf3!)!;
    assert.equal(node.san, 'Qf3');
    assert.equal(node.plyIndex, 3);

    const laid = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, qf3),
      qf3,
    );
    const active = laid.find((n) => n.isActive);
    assert.ok(active);
    assert.equal(active!.id, qf3);
    assert.equal(active!.label, 'Qf3');
    // Board SoT is the selected node FEN (Black to move after Qf3).
    assert.equal(node.fen.split(/\s+/)[1], 'b');
    assert.ok(laid.some((n) => n.label === 'Nf3' && n.isAlternative));
    assert.ok(laid.some((n) => n.label === 'Nc6' && n.isContinuation));
  });

  it('collapses inactive branch descendants when changing continuation', () => {
    const forest = italianForest();
    const bc4 = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])!;
    const rowsBc4 = collectVisibleTreeRows(
      forest,
      computeExpandedForActivePath(forest, bc4),
      bc4,
    );
    assert.ok(rowsBc4.some((r) => r.node.san === 'Bc4' && r.isActive));
    assert.ok(rowsBc4.some((r) => r.node.san === 'd3' && r.isAlternative));

    const d3 = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6', 'd3'])!;
    const rowsD3 = collectVisibleTreeRows(
      forest,
      computeExpandedForActivePath(forest, d3),
      d3,
    );
    assert.ok(rowsD3.some((r) => r.node.san === 'd3' && r.isActive));
    assert.ok(rowsD3.some((r) => r.node.san === 'Bc4' && r.isAlternative));
  });

  it('back-navigation collapses deeper descendants', () => {
    const forest = italianForest();
    const bc4 = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])!;
    const nc6 = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6'])!;
    const deep = collectVisibleTreeRows(
      forest,
      computeExpandedForActivePath(forest, bc4),
      bc4,
    );
    assert.ok(deep.some((r) => r.node.san === 'Bc4' && r.isActive));

    const back = collectVisibleTreeRows(
      forest,
      computeExpandedForActivePath(forest, nc6),
      nc6,
    );
    assert.ok(back.some((r) => r.node.san === 'Bc4' && r.isContinuation));
    assert.ok(back.some((r) => r.node.san === 'd3' && r.isContinuation));
  });
});

describe('list ↔ graphic share expansion policy', () => {
  it('same expanded set drives both collectVisible and layoutVisible', () => {
    const forest = italianForest();
    const id = findNodeBySans(forest, ['e4', 'e5', 'Nf3'])!;
    const expanded = computeExpandedForActivePath(forest, id);
    const rows = collectVisibleTreeRows(forest, expanded, id);
    const laid = layoutVisibleTree(forest, expanded, id);
    assert.deepEqual(
      rows.map((r) => r.node.id).sort(),
      laid.map((n) => n.id).sort(),
    );
  });

  it('layout is vertical (increasing y with ply)', () => {
    const forest = italianForest();
    const id = findNodeBySans(forest, ['e4', 'e5', 'Qf3', 'Nc6'])!;
    const laid = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, id),
      id,
    );
    const bySan = new Map(laid.map((n) => [n.label, n]));
    assert.ok(bySan.get('●')!.y < bySan.get('e4')!.y);
    assert.ok(bySan.get('e4')!.y < bySan.get('e5')!.y);
    assert.ok(bySan.get('e5')!.y < bySan.get('Qf3')!.y);
    assert.ok(bySan.get('Qf3')!.y < bySan.get('Nc6')!.y);
  });

  it('active path highlighted orange flags', () => {
    const forest = italianForest();
    const id = findNodeBySans(forest, ['e4', 'e5', 'Qf3'])!;
    const laid = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, id),
      id,
    );
    const path = laid
      .filter((n) => n.onActivePath)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((n) => n.label);
    assert.deepEqual(
      path.filter((l) => l !== '●'),
      ['e4', 'e5', 'Qf3'],
    );
    assert.ok(laid.find((n) => n.label === 'Qf3')!.isActive);
    assert.ok(laid.find((n) => n.label === 'Nf3')!.isAlternative);
  });
});

describe('transpositions remain navigable', () => {
  it('marks transposition nodes without merging identities', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'a', pathId: 'p1', pathSans: ['d4', 'Nf6', 'c4', 'e6'] }),
        line({ fileId: 'b', pathId: 'p2', pathSans: ['c4', 'e6', 'd4', 'Nf6'] }),
      ],
    });
    const leaves = [...forest.nodes.values()].filter((n) => n.lineKeysEnding.length > 0);
    const withX = leaves.filter((n) => n.transpositionNodeIds.length > 0);
    assert.ok(withX.length >= 2);
    const active = withX[0]!;
    const laid = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, active.id),
      active.id,
    );
    assert.ok(laid.some((n) => n.id === active.id && n.hasTranspose));
  });
});

describe('side filtering contract in screen wiring', () => {
  it('tree screen uses shared expansion and scoped panel', () => {
    const src = read('app/openings/tree.tsx');
    const panel = read('components/openings/tree/OpeningTreeScopePanel.tsx');
    assert.match(src, /OpeningTreeScopePanel/);
    assert.match(src, /computeExpandedForActivePath/);
    assert.match(src, /persistSide/);
    assert.doesNotMatch(src, /statsSide\.all/);
    assert.doesNotMatch(src, /treeBuiltIn/);
    assert.match(panel, /tree-exploration-branch/);
    assert.match(panel, /tree-exploration-global/);
    assert.match(panel, /tree-side-white/);
    assert.match(panel, /tree-side-black/);
    assert.match(panel, /tree-filter-camp/);
    assert.match(src, /tree-list-toggle/);
    assert.doesNotMatch(src, /tree-health-open/);
  });

  it('graphic and list are controlled by shared expanded prop', () => {
    const graphic = read('components/openings/tree/OpeningTreeGraphic.tsx');
    const vertical = read('components/openings/tree/OpeningTreeVertical.tsx');
    assert.match(graphic, /expanded: ReadonlySet/);
    assert.match(vertical, /expanded: ReadonlySet/);
    assert.doesNotMatch(graphic, /useState<Set<OpeningTreeNodeId>>/);
    assert.doesNotMatch(vertical, /useState<Set<OpeningTreeNodeId>>/);
    assert.match(graphic, /layoutVisibleTree/);
    assert.match(graphic, /tree-fullscreen/);
    assert.match(vertical, /collectVisibleTreeRows/);
  });

  it('continuations are SAN buttons — no silent first-child next', () => {
    const sheet = read('components/openings/tree/OpeningTreeNodeSheet.tsx');
    assert.match(sheet, /tree-cont-/);
    assert.match(sheet, /pickContinuation/);
    assert.doesNotMatch(sheet, /tree-node-next/);
    assert.match(sheet, /tree-node-root/);
  });

  it('i18n FR/EN keys for new UX zones exist', () => {
    const msg = read('lib/i18n/messages.ts');
    for (const key of [
      'treeDisplayType',
      'treeRepertoireSection',
      'treeAllFoldersSide',
      'treeGoRoot',
      'treePickContinuation',
      'treeFit',
      'treeFullscreen',
      'treeUnevaluated',
    ]) {
      assert.match(msg, new RegExp(`openings\\.${key}`));
    }
    assert.match(msg, /Type d.affichage/);
    assert.match(msg, /Display type/);
    assert.match(msg, /D.but de l.ouverture/);
    assert.match(msg, /Start of opening/);
    assert.doesNotMatch(msg, /treeMasterySection|treeShowMastery|treeHideMastery/);
  });

  it('mastery stats are always on — no mastery toggle section', () => {
    const panel = read('components/openings/tree/OpeningTreeScopePanel.tsx');
    const screen = read('app/openings/tree.tsx');
    const graphic = read('components/openings/tree/OpeningTreeGraphic.tsx');
    const vertical = read('components/openings/tree/OpeningTreeVertical.tsx');
    assert.doesNotMatch(panel, /tree-mastery-toggle/);
    assert.doesNotMatch(panel, /tree-mastery-body/);
    assert.doesNotMatch(panel, /showMastery|masteryOpen|onShowMasteryChange/);
    assert.doesNotMatch(screen, /showMastery|setShowMastery|masteryOpen/);
    assert.doesNotMatch(screen, /showStats=\{/);
    assert.match(screen, /buildOpeningTreeModel\(\{\s*\.\.\.request, mode,/);
    assert.match(vertical, /buildOpeningTreeNodeStats/);
    assert.match(vertical, /tree-node-mastery-/);
    assert.match(graphic, /masteryByNode/);
    assert.match(graphic, /tree-graph-mastery-/);
  });
});

describe('large repertoire expand policy', () => {
  it('does not expand hundreds of nodes when selecting a deep leaf', () => {
    const lines: OpeningTreeLineRef[] = [];
    for (let i = 0; i < 80; i += 1) {
      lines.push(
        line({
          fileId: `f${i}`,
          pathId: `p${i}`,
          pathSans: ['e4', i % 2 === 0 ? 'e5' : 'c5', 'Nf3', i % 2 === 0 ? 'Nc6' : 'd6', 'd4'],
        }),
      );
    }
    const forest = buildOpeningTree({ lines });
    assert.ok(forest.nodeCount > 8);
    const leaf = findNodeBySans(forest, ['e4', 'e5', 'Nf3', 'Nc6', 'd4'])!;
    const expanded = computeExpandedForActivePath(forest, leaf);
    const laid = layoutVisibleTree(forest, expanded, leaf);
    assert.ok(laid.length < forest.nodeCount);
    assert.ok(laid.length < 30, `expected compact visible set, got ${laid.length}`);
    assert.ok(laid.some((n) => n.label === 'd4' && n.isActive));
  });
});
