/**
 * Active-path visibility for the interactive openings tree.
 *
 * The graphic and list views share one expansion policy derived from the
 * selected node — never a second independent expanded store that can drift
 * from the board position.
 */
import type {
  OpeningTreeForest,
  OpeningTreeNode,
  OpeningTreeNodeId,
} from './types.ts';
import { openingTreePathToRoot } from './buildTree.ts';

export const OPENING_TREE_LAYOUT = {
  /** Horizontal gap between sibling leaf columns. */
  colGap: 116,
  /** Vertical gap between successive plies (top → bottom). */
  rowGap: 72,
  /** Radius used by the SVG renderer for hit targets. */
  nodeRadius: 24,
  /** Half node width (52) + gutter so lateral siblings are not clipped. */
  padding: 80,
} as const;

export type OpeningTreeLaidOutNode = {
  id: OpeningTreeNodeId;
  x: number;
  y: number;
  label: string;
  movePrefix: string;
  parentId: OpeningTreeNodeId | null;
  lineCount: number;
  isEnding: boolean;
  hasTranspose: boolean;
  collapsedChildren: number;
  onActivePath: boolean;
  isActive: boolean;
  isContinuation: boolean;
  isAlternative: boolean;
};

export type OpeningTreeVisibleRow = {
  node: OpeningTreeNode;
  depth: number;
  onActivePath: boolean;
  isActive: boolean;
  isContinuation: boolean;
  isAlternative: boolean;
};

/**
 * Expand ancestors + the active node (so direct continuations appear).
 * Keep siblings of every path node visible by expanding their parents.
 * Do not expand siblings themselves — that collapses inactive descendants.
 */
export function computeExpandedForActivePath(
  forest: OpeningTreeForest,
  activeId: OpeningTreeNodeId | null,
): Set<OpeningTreeNodeId> {
  const expanded = new Set<OpeningTreeNodeId>();
  for (const root of forest.roots) expanded.add(root);

  if (!activeId || !forest.nodes.has(activeId)) return expanded;

  const path = openingTreePathToRoot(forest, activeId);
  for (const node of path) {
    expanded.add(node.id);
  }
  return expanded;
}

export function activePathIdSet(
  forest: OpeningTreeForest,
  activeId: OpeningTreeNodeId | null,
): Set<OpeningTreeNodeId> {
  if (!activeId || !forest.nodes.has(activeId)) return new Set();
  return new Set(openingTreePathToRoot(forest, activeId).map((n) => n.id));
}

function classifyNode(
  node: OpeningTreeNode,
  activeId: OpeningTreeNodeId | null,
  pathSet: ReadonlySet<OpeningTreeNodeId>,
): Pick<
  OpeningTreeVisibleRow,
  'onActivePath' | 'isActive' | 'isContinuation' | 'isAlternative'
> {
  const isActive = activeId === node.id;
  const onActivePath = pathSet.has(node.id);
  const isContinuation = Boolean(
    activeId && node.parentId === activeId && !onActivePath,
  );
  const isAlternative =
    !onActivePath &&
    !isContinuation &&
    Boolean(node.parentId && pathSet.has(node.parentId));
  return { onActivePath, isActive, isContinuation, isAlternative };
}

/** Depth-first visible rows for the list view. */
export function collectVisibleTreeRows(
  forest: OpeningTreeForest,
  expanded: ReadonlySet<OpeningTreeNodeId>,
  activeId: OpeningTreeNodeId | null,
): OpeningTreeVisibleRow[] {
  const pathSet = activePathIdSet(forest, activeId);
  const out: OpeningTreeVisibleRow[] = [];
  const walk = (id: OpeningTreeNodeId, depth: number) => {
    const node = forest.nodes.get(id);
    if (!node) return;
    out.push({
      node,
      depth,
      ...classifyNode(node, activeId, pathSet),
    });
    if (expanded.has(id)) {
      for (const child of node.childIds) walk(child, depth + 1);
    }
  };
  for (const root of forest.roots) walk(root, 0);
  return out;
}

/**
 * Vertical branched layout: successive plies top → bottom, siblings left → right.
 * Only expanded branches participate — never force-fit the whole forest.
 */
/** Expand every node — used by the global exploration mode. */
export function expandAllNodeIds(
  forest: OpeningTreeForest,
): Set<OpeningTreeNodeId> {
  return new Set(forest.nodes.keys());
}

/**
 * Soft ceiling for simultaneous React node shells in the global view.
 * Layout still covers the full forest; the canvas culls by viewport and
 * applies LOD below this threshold when zoomed out.
 *
 * Historical 6000 was too high for Pixel (native OOM / huge views). Keep the
 * full model; only mount a small viewport-local shell budget.
 */
export const OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT = 450;

/** Even tighter budget when strongly zoomed out (structure overview). */
export const OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT = 120;

export function layoutVisibleTree(
  forest: OpeningTreeForest,
  expanded: ReadonlySet<OpeningTreeNodeId>,
  activeId: OpeningTreeNodeId | null,
): OpeningTreeLaidOutNode[] {
  const pathSet = activePathIdSet(forest, activeId);
  const out: OpeningTreeLaidOutNode[] = [];
  let leaf = 0;

  const place = (id: OpeningTreeNodeId, depth: number): number => {
    const node = forest.nodes.get(id);
    if (!node) return leaf;
    const showChildren = expanded.has(id);
    const children = showChildren ? node.childIds : [];
    let xCenter: number;
    if (children.length === 0) {
      xCenter = leaf * OPENING_TREE_LAYOUT.colGap + OPENING_TREE_LAYOUT.padding;
      leaf += 1;
    } else {
      const xs = children.map((c) => place(c, depth + 1));
      xCenter = (Math.min(...xs) + Math.max(...xs)) / 2;
    }
    const flags = classifyNode(node, activeId, pathSet);
    out.push({
      id,
      x: xCenter,
      y: depth * OPENING_TREE_LAYOUT.rowGap + OPENING_TREE_LAYOUT.padding,
      label: node.san ?? '●',
      movePrefix: node.playedBy
        ? `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}`
        : '',
      parentId: node.parentId,
      lineCount: node.lineKeysThrough.length,
      isEnding: node.lineKeysEnding.length > 0,
      hasTranspose: node.transpositionNodeIds.length > 0,
      collapsedChildren: showChildren ? 0 : node.childIds.length,
      ...flags,
    });
    return xCenter;
  };

  for (const root of forest.roots) place(root, 0);
  return out;
}

/**
 * Update selection/path flags without recomputing x/y (pan/zoom/select stay cheap).
 */
export function applyActiveFlagsToLayout(
  nodes: readonly OpeningTreeLaidOutNode[],
  forest: OpeningTreeForest,
  activeId: OpeningTreeNodeId | null,
): OpeningTreeLaidOutNode[] {
  const pathSet = activePathIdSet(forest, activeId);
  let changed = false;
  const next = nodes.map((layout) => {
    const node = forest.nodes.get(layout.id);
    if (!node) return layout;
    const flags = classifyNode(node, activeId, pathSet);
    if (
      flags.isActive === layout.isActive &&
      flags.onActivePath === layout.onActivePath &&
      flags.isContinuation === layout.isContinuation &&
      flags.isAlternative === layout.isAlternative
    ) {
      return layout;
    }
    changed = true;
    return { ...layout, ...flags };
  });
  return changed ? next : nodes.slice();
}

export function layoutBounds(nodes: readonly OpeningTreeLaidOutNode[]): {
  width: number;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (nodes.length === 0) {
    return { width: 320, height: 240, minX: 0, minY: 0, maxX: 320, maxY: 240 };
  }
  const pad = OPENING_TREE_LAYOUT.padding;
  const minX = Math.min(...nodes.map((n) => n.x)) - pad;
  const maxX = Math.max(...nodes.map((n) => n.x)) + pad;
  const minY = Math.min(...nodes.map((n) => n.y)) - pad;
  const maxY = Math.max(...nodes.map((n) => n.y)) + pad;
  return {
    width: maxX - minX,
    height: maxY - minY,
    minX,
    minY,
    maxX,
    maxY,
  };
}

export function fitScaleForVisible(
  bounds: { width: number; height: number },
  viewportW: number,
  viewportH: number,
): number {
  return Math.min(
    1.6,
    (viewportW * 0.94) / bounds.width,
    (viewportH * 0.94) / bounds.height,
  );
}

/**
 * Cull laid-out nodes to the camera viewport (world space).
 * Does not recompute layout — pan/zoom/select stay cheap.
 */
export function cullLaidOutNodes(
  nodes: readonly OpeningTreeLaidOutNode[],
  input: {
    cameraX: number;
    cameraY: number;
    scale: number;
    viewportW: number;
    viewportH: number;
    minX: number;
    minY: number;
    margin?: number;
  },
): OpeningTreeLaidOutNode[] {
  const margin = input.margin ?? 140;
  if (!input.viewportW || !input.viewportH || input.scale <= 0) {
    return nodes.slice();
  }
  const left = (-input.cameraX) / input.scale - margin;
  const top = (-input.cameraY) / input.scale - margin;
  const right = left + input.viewportW / input.scale + margin * 2;
  const bottom = top + input.viewportH / input.scale + margin * 2;
  return nodes.filter((node) => {
    const x = node.x - input.minX;
    const y = node.y - input.minY;
    return x >= left && x <= right && y >= top && y <= bottom;
  });
}

/** Level-of-detail: when strongly zoomed out, keep path + sampled leaves. */
export function lodLaidOutNodes(
  nodes: readonly OpeningTreeLaidOutNode[],
  scale: number,
  options?: {
    selectedId?: OpeningTreeNodeId | null;
    minScale?: number;
    /** Apply LOD once the laid-out set reaches this size (default 400). */
    minNodeCount?: number;
  },
): OpeningTreeLaidOutNode[] {
  const minScale = options?.minScale ?? 0.45;
  const minNodeCount = options?.minNodeCount ?? 400;
  if (scale >= minScale || nodes.length < minNodeCount) return nodes.slice();
  const selected = options?.selectedId ?? null;
  const stride = scale < 0.25 ? 4 : scale < 0.35 ? 3 : 2;
  const kept = new Set<OpeningTreeNodeId>();
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    if (
      node.isActive ||
      node.onActivePath ||
      (selected && node.id === selected) ||
      node.collapsedChildren > 0 ||
      index % stride === 0
    ) {
      kept.add(node.id);
    }
  }
  // Re-attach parents of kept nodes so LOD does not break branch continuity.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const id of [...kept]) {
    let parentId = byId.get(id)?.parentId ?? null;
    while (parentId) {
      if (kept.has(parentId)) break;
      kept.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
  return nodes.filter((node) => kept.has(node.id));
}

/**
 * Cull → LOD → hard soft-cap (never truncates the forest model — only React shells).
 * Prefer path / selected / continuations when capping.
 */
export function selectViewportLaidOutNodes(
  nodes: readonly OpeningTreeLaidOutNode[],
  input: {
    cameraX: number;
    cameraY: number;
    scale: number;
    viewportW: number;
    viewportH: number;
    minX: number;
    minY: number;
    selectedId?: OpeningTreeNodeId | null;
    softLimit?: number;
    margin?: number;
  },
): OpeningTreeLaidOutNode[] {
  const softLimit = input.softLimit ?? OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT;
  const culled = cullLaidOutNodes(nodes, {
    cameraX: input.cameraX,
    cameraY: input.cameraY,
    scale: input.scale,
    viewportW: input.viewportW,
    viewportH: input.viewportH,
    minX: input.minX,
    minY: input.minY,
    margin: input.margin ?? 260,
  });
  const lod = lodLaidOutNodes(culled, input.scale, {
    selectedId: input.selectedId ?? null,
    minScale: 0.4,
  });
  if (lod.length <= softLimit) return lod;
  const priority = (node: OpeningTreeLaidOutNode): number => {
    if (node.isActive) return 0;
    if (input.selectedId && node.id === input.selectedId) return 1;
    if (node.onActivePath) return 2;
    if (node.isContinuation || node.isAlternative) return 3;
    if (node.collapsedChildren > 0) return 4;
    return 5;
  };
  return [...lod]
    .sort((a, b) => priority(a) - priority(b) || a.y - b.y || a.x - b.x)
    .slice(0, softLimit);
}

/** Both the SVG and the camera use coordinates relative to the layout bounds. */
export function cameraForVisible(
  bounds: ReturnType<typeof layoutBounds>,
  viewport: { w: number; h: number },
  target?: { x: number; y: number },
  scale = fitScaleForVisible(bounds, viewport.w, viewport.h),
) {
  return {
    scale,
    x:
      viewport.w / 2 -
      (target ? target.x - bounds.minX : bounds.width / 2) * scale,
    y:
      viewport.h / 2 -
      (target ? target.y - bounds.minY : bounds.height / 2) * scale,
  };
}

/** Keep the selection readable, shifting just enough to include next moves and lateral alternatives. */
export function cameraForNavigation(
  bounds: ReturnType<typeof layoutBounds>,
  viewport: { w: number; h: number },
  active: { x: number; y: number } | undefined,
  neighbors: readonly { x: number; y: number }[],
  scale: number,
  card: { width: number; height: number },
) {
  const camera = cameraForVisible(bounds, viewport, active, scale);
  if (!active || neighbors.length === 0) return camera;

  function keepInView(
    center: number,
    origin: number,
    extent: number,
    size: number,
    coordinates: number[],
  ) {
    const margin = (size * scale) / 2 + 6;
    const first = (Math.min(...coordinates) - origin) * scale;
    const last = (Math.max(...coordinates) - origin) * scale;
    const lower = margin - first;
    const upper = extent - margin - last;
    return lower <= upper ? Math.max(lower, Math.min(upper, center)) : center;
  }

  return {
    scale,
    x: keepInView(camera.x, bounds.minX, viewport.w, card.width, [
      active.x,
      ...neighbors.map((node) => node.x),
    ]),
    y: keepInView(camera.y, bounds.minY, viewport.h, card.height, [
      active.y,
      ...neighbors.map((node) => node.y),
    ]),
  };
}

export function boundedCameraOffset(
  offset: number,
  viewport: number,
  extent: number,
): number {
  'worklet';
  const gutter = Math.min(72, viewport / 3);
  return Math.max(
    Math.min(viewport - extent - gutter, -gutter),
    Math.min(viewport - gutter, offset),
  );
}

/** Resolve a node id from a SAN path under a given root (or first matching root). */
export function findNodeBySans(
  forest: OpeningTreeForest,
  sans: readonly string[],
  rootId?: OpeningTreeNodeId,
): OpeningTreeNodeId | null {
  const roots = rootId ? [rootId] : forest.roots;
  for (const start of roots) {
    let cur = forest.nodes.get(start);
    if (!cur) continue;
    let ok = true;
    for (const san of sans) {
      const nextId = cur.childIds.find(
        (cid) => forest.nodes.get(cid)?.san === san,
      );
      if (!nextId) {
        ok = false;
        break;
      }
      cur = forest.nodes.get(nextId);
      if (!cur) {
        ok = false;
        break;
      }
    }
    if (ok && cur) return cur.id;
  }
  return null;
}
