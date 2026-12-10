/**
 * Lot 13C — graphic default, global exploration helpers, viewport cull/LOD.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import {
  applyActiveFlagsToLayout,
  buildOpeningTree,
  computeExpandedForActivePath,
  cullLaidOutNodes,
  expandAllNodeIds,
  layoutBounds,
  layoutVisibleTree,
  lodLaidOutNodes,
  OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT,
  OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT,
  selectViewportLaidOutNodes,
  type OpeningTreeLineRef,
} from '../index.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function line(
  partial: Partial<OpeningTreeLineRef> &
    Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'folder',
    displayName: partial.pathId,
    folderName: 'F',
    side: 'white',
    contentRevision: 0,
    startFen: DEFAULT_FEN,
    favorite: false,
    tags: [],
    ...partial,
  };
}

describe('Lot 13C tree exploration', () => {
  it('expandAll lays out every node once (no infinite loop on transpose)', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'a',
          pathId: 'p1',
          pathSans: ['e4', 'e5', 'Nf3', 'Nc6'],
        }),
        line({
          fileId: 'b',
          pathId: 'p2',
          pathSans: ['e4', 'c5', 'Nf3', 'd6'],
        }),
        line({
          fileId: 'c',
          pathId: 'p3',
          pathSans: ['e4', 'e5', 'Nf3', 'Nf6'],
        }),
      ],
    });
    const expanded = expandAllNodeIds(forest);
    assert.equal(expanded.size, forest.nodes.size);
    const laid = layoutVisibleTree(forest, expanded, null);
    assert.equal(laid.length, forest.nodes.size);
    const ids = new Set(laid.map((n) => n.id));
    assert.equal(ids.size, laid.length);
  });

  it('selection flag updates do not move coordinates', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'a',
          pathId: 'p1',
          pathSans: ['e4', 'e5', 'Nf3'],
        }),
      ],
    });
    const leaf = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const base = layoutVisibleTree(forest, expandAllNodeIds(forest), null);
    const next = applyActiveFlagsToLayout(base, forest, leaf.id);
    assert.equal(next.length, base.length);
    for (let i = 0; i < base.length; i += 1) {
      assert.equal(next[i]!.x, base[i]!.x);
      assert.equal(next[i]!.y, base[i]!.y);
    }
    assert.ok(next.some((n) => n.id === leaf.id && n.isActive));
  });

  it('cull + lod keep path nodes and parent continuity for large layouts', () => {
    const lines: OpeningTreeLineRef[] = [];
    const replies = ['e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'Nf6', 'g6', 'b6', 'Nc6'];
    for (let i = 0; i < 80; i += 1) {
      lines.push(
        line({
          fileId: `f${i}`,
          pathId: `p${i}`,
          pathSans: [
            i % 2 === 0 ? 'e4' : 'd4',
            replies[i % replies.length]!,
            i % 2 === 0 ? 'Nf3' : 'c4',
            replies[(i + 3) % replies.length]!,
            i % 2 === 0 ? 'd4' : 'Nc3',
            replies[(i + 5) % replies.length]!,
          ],
        }),
      );
    }
    const forest = buildOpeningTree({ lines });
    const laid = layoutVisibleTree(forest, expandAllNodeIds(forest), null);
    assert.ok(laid.length >= 40);
    const bounds = layoutBounds(laid);
    const active = laid[Math.floor(laid.length / 2)]!;
    const flagged = applyActiveFlagsToLayout(laid, forest, active.id);
    // Place a small viewport over the middle of the layout (world coords).
    const midX = bounds.width / 2;
    const midY = bounds.height / 2;
    const culled = cullLaidOutNodes(flagged, {
      cameraX: -(midX - 80),
      cameraY: -(midY - 80),
      scale: 1,
      viewportW: 160,
      viewportH: 160,
      minX: bounds.minX,
      minY: bounds.minY,
      margin: 40,
    });
    assert.ok(culled.length > 0);
    assert.ok(culled.length < flagged.length);
    const lod = lodLaidOutNodes(flagged, 0.2, {
      selectedId: active.id,
      minNodeCount: 20,
    });
    assert.ok(lod.some((n) => n.id === active.id));
    assert.ok(lod.length < flagged.length);
    const lodIds = new Set(lod.map((n) => n.id));
    for (const node of lod) {
      if (!node.parentId) continue;
      assert.ok(
        lodIds.has(node.parentId),
        `LOD must keep parent ${node.parentId} for ${node.id}`,
      );
    }
  });

  it('selectViewportLaidOutNodes enforces soft Pixel-safe cap without truncating model', () => {
    assert.ok(OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT <= 800);
    assert.ok(
      OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT <
        OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT,
    );
    // Synthetic dense layout (forest model stays untouched — soft cap is React shells only).
    const laid = Array.from({ length: 120 }, (_, i) => ({
      id: `n${i}` as never,
      x: (i % 20) * 116,
      y: Math.floor(i / 20) * 72,
      label: `m${i}`,
      movePrefix: `${i}.`,
      parentId: i === 0 ? null : (`n${i - 1}` as never),
      lineCount: 1,
      isEnding: false,
      hasTranspose: false,
      collapsedChildren: 0,
      onActivePath: i < 3,
      isActive: i === 2,
      isContinuation: false,
      isAlternative: false,
    }));
    const bounds = layoutBounds(laid);
    const soft = selectViewportLaidOutNodes(laid, {
      cameraX: 0,
      cameraY: 0,
      scale: 0.2,
      viewportW: 400,
      viewportH: 700,
      minX: bounds.minX,
      minY: bounds.minY,
      selectedId: 'n2' as never,
      softLimit: 40,
      margin: 50_000,
    });
    assert.ok(soft.length <= 40);
    assert.ok(soft.length > 0);
    assert.ok(soft.some((n) => n.isActive));
    assert.ok(laid.length > soft.length);
  });

  it('branch expansion remains narrower than global', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'a',
          pathId: 'p1',
          pathSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
        }),
        line({
          fileId: 'b',
          pathId: 'p2',
          pathSans: ['d4', 'd5', 'c4', 'e6', 'Nc3'],
        }),
      ],
    });
    const leaf = [...forest.nodes.values()].find((n) => n.san === 'Bb5')!;
    const branch = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, leaf.id),
      leaf.id,
    );
    const global = layoutVisibleTree(
      forest,
      expandAllNodeIds(forest),
      leaf.id,
    );
    assert.ok(global.length > branch.length);
  });

  it('screens wire Lot 13C contracts', () => {
    const tree = read('app/openings/tree.tsx');
    const panel = read('components/openings/tree/OpeningTreeScopePanel.tsx');
    const manage = read('app/openings/manage.tsx');
    const importUi = read('components/library/PersonalGameImport.tsx');
    const graphic = read('components/openings/tree/OpeningTreeGraphic.tsx');
    assert.match(tree, /expandAllNodeIds/);
    assert.match(tree, /tree-list-toggle/);
    assert.match(panel, /tree-exploration-branch/);
    assert.match(panel, /tree-exploration-global/);
    assert.match(panel, /tree-filter-exploration/);
    assert.doesNotMatch(tree, /tree-health-open/);
    assert.match(manage, /manage-repertoire-health/);
    assert.match(manage, /RepertoireDuplicateGroups/);
    assert.match(importUi, /fetchChessComPublicGamesPgn/);
    assert.match(importUi, /fetchLichessPublicGamesPgn/);
    assert.match(importUi, /parties-platform-fetch/);
    assert.match(importUi, /autoCommitSingleGame/);
    assert.doesNotMatch(importUi, /Linking\.openURL/);
    assert.match(graphic, /selectViewportLaidOutNodes/);
    assert.match(graphic, /OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT/);
    assert.match(graphic, /tree-layout-loading/);
    assert.match(graphic, /ANDROID_SAFE_WORLD_EDGE/);
    assert.match(graphic, /worldWindow/);
    assert.match(graphic, /overviewMode/);
    assert.match(graphic, /OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT/);
    assert.match(importUi, /fetchGen/);
    assert.match(importUi, /mountedRef/);
    assert.match(importUi, /UNFILED_GAME_FOLDER_ID/);
    assert.ok(OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT <= 500);
    assert.ok(OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT <= 150);
  });
});
