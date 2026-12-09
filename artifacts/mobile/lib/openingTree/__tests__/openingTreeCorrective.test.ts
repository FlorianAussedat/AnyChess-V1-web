import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { it } from 'node:test';
import { Chess } from 'chess.js';
import { OpeningStatsStore } from '../../openingStats/OpeningStatsStore.ts';
import { buildOpeningTreeModel } from '../buildModel.ts';
import { buildOpeningTree, openingTreePathToRoot } from '../buildTree.ts';
import {
  deepSelectionScroll,
  OPENING_TREE_ROW_HEIGHT,
} from '../deepSelectionScroll.ts';
import {
  loadOpeningTreeUiPrefs,
  saveOpeningTreeUiPrefs,
} from '../treeUiPrefs.ts';
import { openingTreeRequestGate } from '../modelRequest.ts';
import type { OpeningTreeLineRef } from '../types.ts';
import {
  boundedCameraOffset,
  cameraForVisible,
  cameraForNavigation,
  collectVisibleTreeRows,
  computeExpandedForActivePath,
  findNodeBySans,
  layoutBounds,
  layoutVisibleTree,
} from '../visibility.ts';

const DEFAULT_FEN = new Chess().fen();

function line(
  index: number,
  pathSans: string[],
  startFen = DEFAULT_FEN,
): OpeningTreeLineRef {
  return {
    fileId: `file-${index}`,
    pathId: `path-${index}`,
    folderId: 'white',
    folderName: 'White',
    displayName: `Line ${index}`,
    side: 'white',
    contentRevision: 0,
    pathSans,
    startFen,
    favorite: false,
    tags: [],
  };
}

function legalPath(seed: number, depth: number): string[] {
  const chess = new Chess();
  const path: string[] = [];
  while (path.length < depth) {
    const moves = chess.moves();
    if (!moves.length) break;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    path.push(chess.move(moves[seed % moves.length]!).san);
  }
  return path;
}

it('fits the entire visible layout at 10, 20 and 40 plies and recenters independently', () => {
  const path = legalPath(42, 40);
  assert.equal(path.length, 40);
  const forest = buildOpeningTree({
    lines: [line(0, path), line(1, ['d4', 'd5'])],
  });
  const viewport = { w: 336, h: 218 };
  for (const ply of [10, 20, 40]) {
    const id = findNodeBySans(forest, path.slice(0, ply))!;
    const expanded = computeExpandedForActivePath(forest, id);
    const nodes = layoutVisibleTree(forest, expanded, id).map((node) => ({
      ...node,
      x: node.x + 530,
      y: node.y - 220,
    }));
    const bounds = layoutBounds(nodes);
    const fit = cameraForVisible(bounds, viewport);
    assert.ok(fit.scale < 0.55);
    assert.ok(fit.x >= 0 && fit.x + bounds.width * fit.scale <= viewport.w);
    assert.ok(fit.y >= 0 && fit.y + bounds.height * fit.scale <= viewport.h);
    const active = nodes.find((node) => node.id === id)!;
    const center = cameraForVisible(bounds, viewport, active, 1);
    assert.equal(center.x + active.x - bounds.minX, viewport.w / 2);
    assert.equal(center.y + active.y - bounds.minY, viewport.h / 2);
    const fullscreen = cameraForVisible(bounds, { w: 360, h: 680 });
    assert.ok(fullscreen.scale > fit.scale);
  }
  assert.equal(boundedCameraOffset(10000, 336, 500), 264);
  assert.equal(boundedCameraOffset(-10000, 336, 500), -236);
});

it('keeps custom FEN counters and navigates back to the current root', () => {
  const customFen = DEFAULT_FEN.replace('0 1', '17 34');
  const forest = buildOpeningTree({
    lines: [line(0, ['Nf3', 'Nf6']), line(1, ['Nf3'], customFen)],
  });
  assert.equal(forest.roots.length, 2);
  const customRoot = forest.roots.find(
    (root) => forest.nodes.get(root)?.fen === customFen,
  )!;
  const id = findNodeBySans(forest, ['Nf3'], customRoot)!;
  assert.equal(openingTreePathToRoot(forest, id)[0]?.id, customRoot);
  assert.equal(forest.nodes.get(id)?.moveNumber, 34);
  assert.match(forest.nodes.get(id)!.fen, / b KQkq - 18 34$/);
});

it('bounds retries for a deep row and cancels obsolete timers', async () => {
  const indices: number[] = [];
  const offsets: number[] = [];
  const list = {
    scrollToIndex: ({ index }: { index: number }) => indices.push(index),
    scrollToOffset: ({ offset }: { offset: number }) => offsets.push(offset),
  };
  const old = deepSelectionScroll(150, () => list);
  old.scroll();
  old.failed(150);
  old.cancel();
  const current = deepSelectionScroll(240, () => list);
  current.scroll();
  current.failed(150);
  current.failed(240);
  await delay(100);
  current.failed(240);
  await delay(100);
  current.failed(240);
  await delay(100);
  current.cancel();
  assert.deepEqual(indices, [150, 240, 240, 240]);
  assert.deepEqual(
    offsets,
    [150, 240, 240].map((index) => index * OPENING_TREE_ROW_HEIGHT),
  );
});

it('preserves simultaneous camp and display preference writes', async () => {
  await saveOpeningTreeUiPrefs({ side: 'white', view: 'graphic' });
  await Promise.all([
    saveOpeningTreeUiPrefs({ side: 'black' }),
    saveOpeningTreeUiPrefs({ view: 'vertical' }),
  ]);
  assert.deepEqual(await loadOpeningTreeUiPrefs(), {
    side: 'black',
    view: 'vertical',
    // Lot 07 reading mode is part of the prefs object; concurrent camp/view
    // writes must not drop the default / prior readingMode.
    readingMode: 'standard',
  });
});

it('loads statistics only on demand and reuses the displayed forest', async (t) => {
  const load = t.mock.method(
    OpeningStatsStore.prototype,
    'loadAll',
    async () => ({
      sessions: [],
      events: [],
    }),
  );
  const input = { folders: [], files: [], side: 'black' as const };
  const first = await buildOpeningTreeModel(input);
  assert.equal(load.mock.callCount(), 1);
  assert.ok(first.timings.statsLoadMs >= 0);
  const reused = await buildOpeningTreeModel({
    ...input,
    reuseForest: first.forest,
  });
  assert.equal(load.mock.callCount(), 2);
  assert.equal(reused.forest, first.forest);
  assert.equal(reused.timings.forestMs, 0);
  assert.equal(reused.timings.transposeMs, 0);
});

it('keeps list and graph in sync when switching variants in an 800-node repertoire', () => {
  const lines = Array.from({ length: 100 }, (_, index) =>
    line(index, legalPath(index + 42, 13)),
  );
  const started = performance.now();
  const forest = buildOpeningTree({ lines });
  const buildMs = performance.now() - started;
  assert.ok(forest.nodeCount > 800);
  const timings = { expansionMs: 0, rowsMs: 0, layoutMs: 0 };
  let previousVariant: string | null = null;
  for (const entry of lines) {
    const id = findNodeBySans(forest, entry.pathSans)!;
    const beforeExpand = performance.now();
    const expanded = computeExpandedForActivePath(forest, id);
    const beforeRows = performance.now();
    const rows = collectVisibleTreeRows(forest, expanded, id);
    const beforeLayout = performance.now();
    const nodes = layoutVisibleTree(forest, expanded, id);
    timings.expansionMs += beforeRows - beforeExpand;
    timings.rowsMs += beforeLayout - beforeRows;
    timings.layoutMs += performance.now() - beforeLayout;
    assert.equal(rows.find((row) => row.isActive)?.node.id, id);
    assert.equal(nodes.find((node) => node.isActive)?.id, id);
    assert.deepEqual(
      nodes.map((node) => node.id).sort(),
      rows.map((row) => row.node.id).sort(),
    );
    assert.ok(nodes.length < 80);
    if (previousVariant && previousVariant !== id) {
      assert.ok(!expanded.has(previousVariant));
    }
    previousVariant = id;
  }
  console.log(
    'OPENING_TREE_CORRECTIVE_MODEL',
    JSON.stringify({
      nodes: forest.nodeCount,
      buildMs,
      transpositionMs: forest.transposeMs,
      selections: lines.length,
      ...timings,
    }),
  );
});

it('publishes only the current request when rapid side and folder loads complete out of order', async () => {
  const requests = openingTreeRequestGate();
  const published: string[] = [];
  const load = (scope: string, ms: number) => {
    const id = requests.start();
    return delay(ms, scope).then((result) => {
      if (requests.isCurrent(id)) published.push(result);
    });
  };
  await Promise.all([
    load('white', 30),
    load('black', 20),
    load('black/sicilian', 1),
  ]);
  assert.deepEqual(published, ['black/sicilian']);
  const obsolete = load('white', 1);
  requests.invalidate();
  await obsolete;
  assert.deepEqual(published, ['black/sicilian']);
});

it('keeps reading zoom through deep navigation and frames direct continuations', () => {
  const path = legalPath(42, 22);
  const forest = buildOpeningTree({ lines: [line(0, path)] });
  const viewport = { w: 340, h: 214 };
  const card = { width: 104, height: 48 };
  const manualZoom = 1.2;
  for (const ply of [0, 4, 10, 20]) {
    const id = findNodeBySans(forest, path.slice(0, ply))!;
    const nodes = layoutVisibleTree(
      forest,
      computeExpandedForActivePath(forest, id),
      id,
    );
    const bounds = layoutBounds(nodes);
    const active = nodes.find((node) => node.isActive)!;
    const continuations = nodes.filter((node) => node.isContinuation);
    assert.equal(continuations.length, 1);
    const camera = cameraForNavigation(
      bounds,
      viewport,
      active,
      continuations,
      manualZoom,
      card,
    );
    assert.equal(camera.scale, manualZoom);
    for (const node of [active, ...continuations]) {
      const x = camera.x + (node.x - bounds.minX) * camera.scale;
      const y = camera.y + (node.y - bounds.minY) * camera.scale;
      assert.ok(
        x - (card.width * manualZoom) / 2 >= 0 &&
          x + (card.width * manualZoom) / 2 <= viewport.w,
      );
      assert.ok(
        y - (card.height * manualZoom) / 2 >= 0 &&
          y + (card.height * manualZoom) / 2 <= viewport.h,
      );
    }
    if (ply >= 10) assert.ok(cameraForVisible(bounds, viewport).scale < 0.55);
  }
});
