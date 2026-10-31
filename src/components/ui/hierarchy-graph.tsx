import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * HierarchyGraph — a controlled, pannable / zoomable top-to-bottom tree renderer.
 *
 * The caller passes the currently VISIBLE nodes (filter by your own expand/collapse
 * state), a `renderNode` slot for each node's visual, and optional edge-highlight sets.
 * The component computes a tidy top-down layout, draws the connecting edges, and handles
 * pan (drag background) + zoom (wheel, or the imperative handle). It is design-system
 * agnostic: all node visuals come from `renderNode`.
 */
export interface HierarchyGraphNode {
  id: string;
  parentId: string | null;
}

/** Which way the tree grows from the root. */
export type HierarchyDirection = 'down' | 'right';
/**
 * Layout algorithm:
 * - 'tidy'     — contour-packed Reingold–Tilford (parents centered over children)
 * - 'elk'      — raw elkjs 'layered'
 * - 'elk-left' — our custom left-aligned tidy (parents over their first child → straight left edge)
 */
export type HierarchyAlgorithm = 'tidy' | 'elk' | 'elk-left';

export interface HierarchyGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  fit: () => void;
  centerOn: (id: string) => void;
  /** recompute the layout (re-runs async ELK) and re-frame the view */
  relayout: () => void;
}

export interface HierarchyGraphProps {
  nodes: HierarchyGraphNode[];
  renderNode: (id: string) => React.ReactNode;
  /** fixed width for every node, or a per-node width function (e.g. sized to its content) */
  nodeWidth?: number | ((id: string) => number);
  nodeHeight?: number;
  hGap?: number;
  vGap?: number;
  /** child ids whose edge (to their parent) should be drawn highlighted; others dim */
  activeEdgeChildIds?: Set<string>;
  className?: string;
  onBackgroundClick?: () => void;
  /** allow interactive zoom (wheel / pinch); default true. When false, only panning is allowed. */
  zoomable?: boolean;
  /**
   * connector line style:
   * - 'elbow'  — sharp lines with rounded bends (step)
   * - 'smooth' — flowy bezier curve (default)
   */
  edgeStyle?: 'elbow' | 'smooth';
  /** corner radius for the bends of orthogonal edges (default 14) */
  edgeCornerRadius?: number;
  /** draw horizontal generation bands behind the tree + a left rail of generation numbers (default false) */
  showGenerationBands?: boolean;
  /** label for a generation given its 0-based depth (default: depth + 1) */
  generationLabel?: (depth: number) => React.ReactNode;
  /** short caption rendered vertically along the generation rail (e.g. "GENERATIONS") */
  generationAxisLabel?: React.ReactNode;
  /** which generation rows get the shaded band: 1 = shade even generations (default), 0 = shade odd */
  bandParity?: 0 | 1;
  /**
   * Node ids from the root down to a focused node (root first). When set, the layout
   * straightens this lineage into a single vertical spine and arranges the rest of the
   * tree around it, so the focused node and all its ancestors line up centered.
   */
  focusPath?: string[];
  /** which way the tree grows (default 'down') */
  direction?: HierarchyDirection;
  /** layout algorithm (default 'tidy') */
  algorithm?: HierarchyAlgorithm;
}

/** Sharp (orthogonal) connector along either axis, with rounded bends. */
function elbowPath(fx: number, fy: number, tx: number, ty: number, vertical: boolean, radius: number): string {
  if (vertical) return orthogonalPath(fx, fy, tx, ty, radius);
  // horizontal-primary: across, down/up, across
  const mid = (fx + tx) / 2;
  const dy = ty - fy;
  if (Math.abs(dy) < 0.5) return `M${fx},${fy} L${tx},${ty}`;
  const dirY = Math.sign(dy);
  const dirX = Math.sign(tx - fx) || 1;
  const r = Math.max(0, Math.min(radius, Math.abs(dy) / 2, Math.abs(mid - fx), Math.abs(tx - mid)));
  return [
    `M${fx},${fy}`,
    `L${mid - dirX * r},${fy}`,
    `Q${mid},${fy} ${mid},${fy + dirY * r}`,
    `L${mid},${ty - dirY * r}`,
    `Q${mid},${ty} ${mid + dirX * r},${ty}`,
    `L${tx},${ty}`,
  ].join(' ');
}

/** Smooth (bezier) connector along either axis. */
function smoothPath(fx: number, fy: number, tx: number, ty: number, vertical: boolean): string {
  if (vertical) {
    const mid = (fy + ty) / 2;
    return `M${fx},${fy} C${fx},${mid} ${tx},${mid} ${tx},${ty}`;
  }
  const mid = (fx + tx) / 2;
  return `M${fx},${fy} C${mid},${fy} ${mid},${ty} ${tx},${ty}`;
}

/** Sharp (orthogonal) connector: straight down, across, and down again, with rounded bends. */
function orthogonalPath(px: number, py: number, cx: number, cy: number, radius: number): string {
  const midY = (py + cy) / 2;
  const dx = cx - px;
  if (Math.abs(dx) < 0.5) return `M${px},${py} L${cx},${cy}`;
  const dir = Math.sign(dx);
  const r = Math.max(0, Math.min(radius, Math.abs(dx) / 2, Math.abs(midY - py), Math.abs(cy - midY)));
  return [
    `M${px},${py}`,
    `L${px},${midY - r}`,
    `Q${px},${midY} ${px + dir * r},${midY}`,
    `L${cx - dir * r},${midY}`,
    `Q${cx},${midY} ${cx},${midY + r}`,
    `L${cx},${cy}`,
  ].join(' ');
}

interface Pos {
  x: number;
  y: number;
  depth: number;
}

/** One node in the working tree used by the Reingold–Tilford / Buchheim layout. */
interface WNode {
  id: string;
  children: WNode[];
  parent: WNode | null;
  depth: number;
  number: number; // 1-based index among its siblings
  ancestor: WNode;
  thread: WNode | null;
  prelim: number;
  mod: number;
  shift: number;
  change: number;
}

/**
 * Tidy top-down layout via Buchheim/Walker (linear-time Reingold–Tilford). Unlike a naive
 * leaf-cursor layout, this compares subtree contours so a shallow branch tucks in beside a
 * deep sibling instead of being pushed past its entire span — which removes the large
 * triangular gaps you'd otherwise get in unbalanced trees.
 */
function computeLayout(
  nodes: HierarchyGraphNode[],
  nodeWidthOf: (id: string) => number,
  nodeHeight: number,
  hGap: number,
  vGap: number,
  /** for each parent on the focus path, which child continues the path (aligns them) */
  pathChildOf: Map<string, string> | undefined,
  direction: HierarchyDirection,
  /** place each parent over its FIRST child (straight leading edge) instead of centering */
  leftAlign = false
) {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const n of nodes) {
    if (n.parentId && ids.has(n.parentId)) {
      const arr = children.get(n.parentId) ?? [];
      arr.push(n.id);
      children.set(n.parentId, arr);
    } else {
      roots.push(n.id);
    }
  }

  // Compute on two abstract axes — "cross" (siblings spread) and "along" (root→leaf) — then map
  // to screen x/y per direction. The sibling gap and level gap swap for horizontal layouts.
  const isVertical = direction === 'down';
  const crossGap = isVertical ? hGap : vGap;
  const alongGap = isVertical ? vGap : hGap;
  const crossSize = (id: string) => (isVertical ? nodeWidthOf(id) : nodeHeight);
  const alongSize = (id: string) => (isVertical ? nodeHeight : nodeWidthOf(id));
  // prelim positions are node CENTERS on the cross axis; neighbours stay a half-size + gap apart.
  const sep = (a: string, b: string) => crossSize(a) / 2 + crossSize(b) / 2 + crossGap;

  const pos = new Map<string, Pos>();
  const crossOf = new Map<string, number>();
  const depthOf = new Map<string, number>();
  const emptyLevels: { along: number; size: number }[] = [];

  if (nodes.length === 0) {
    return { pos, children, width: 1, height: nodeHeight, maxDepth: 0, levels: emptyLevels, isVertical, alongGap };
  }

  // On the focus path, reorder a node's children so the path child sits in the middle — this
  // centers the straightened spine within the tree instead of leaving it pinned to one side.
  const orderedChildIds = (id: string): string[] => {
    const kids = children.get(id) ?? [];
    const pc = pathChildOf?.get(id);
    if (!pc || kids.length < 3 || !kids.includes(pc)) return kids;
    const others = kids.filter((c) => c !== pc);
    const left = Math.floor(others.length / 2);
    return [...others.slice(0, left), pc, ...others.slice(left)];
  };

  // Build the working tree, with a virtual super-root (depth -1) over every real root.
  const build = (id: string, parent: WNode | null, depth: number, number: number): WNode => {
    const node: WNode = {
      id,
      children: [],
      parent,
      depth,
      number,
      ancestor: null as unknown as WNode,
      thread: null,
      prelim: 0,
      mod: 0,
      shift: 0,
      change: 0,
    };
    node.ancestor = node;
    node.children = orderedChildIds(id).map((k, i) => build(k, node, depth + 1, i + 1));
    return node;
  };
  const vroot: WNode = {
    id: '',
    children: [],
    parent: null,
    depth: -1,
    number: 1,
    ancestor: null as unknown as WNode,
    thread: null,
    prelim: 0,
    mod: 0,
    shift: 0,
    change: 0,
  };
  vroot.ancestor = vroot;
  vroot.children = roots.map((r, i) => build(r, vroot, 0, i + 1));

  const leftSibling = (v: WNode): WNode | null => {
    const p = v.parent;
    return p && v.number > 1 ? p.children[v.number - 2] : null;
  };
  const nextLeft = (v: WNode): WNode | null => (v.children.length ? v.children[0] : v.thread);
  const nextRight = (v: WNode): WNode | null =>
    v.children.length ? v.children[v.children.length - 1] : v.thread;

  const moveSubtree = (wm: WNode, wp: WNode, shift: number) => {
    const subtrees = wp.number - wm.number;
    wp.change -= shift / subtrees;
    wp.shift += shift;
    wm.change += shift / subtrees;
    wp.prelim += shift;
    wp.mod += shift;
  };

  const executeShifts = (v: WNode) => {
    let shift = 0;
    let change = 0;
    for (let i = v.children.length - 1; i >= 0; i--) {
      const w = v.children[i];
      w.prelim += shift;
      w.mod += shift;
      change += w.change;
      shift += w.shift + change;
    }
  };

  const ancestorOf = (vim: WNode, v: WNode, defaultAncestor: WNode): WNode =>
    vim.ancestor.parent === v.parent ? vim.ancestor : defaultAncestor;

  const apportion = (v: WNode, defaultAncestor: WNode): WNode => {
    const w = leftSibling(v);
    if (w == null) return defaultAncestor;
    let vip: WNode = v;
    let vop: WNode = v;
    let vim: WNode = w;
    let vom: WNode = v.parent!.children[0];
    let sip = vip.mod;
    let sop = vop.mod;
    let sim = vim.mod;
    let som = vom.mod;
    while (nextRight(vim) != null && nextLeft(vip) != null) {
      vim = nextRight(vim)!;
      vip = nextLeft(vip)!;
      vom = nextLeft(vom)!;
      vop = nextRight(vop)!;
      vop.ancestor = v;
      const shift = vim.prelim + sim - (vip.prelim + sip) + sep(vim.id, vip.id);
      if (shift > 0) {
        moveSubtree(ancestorOf(vim, v, defaultAncestor), v, shift);
        sip += shift;
        sop += shift;
      }
      sim += vim.mod;
      sip += vip.mod;
      som += vom.mod;
      sop += vop.mod;
    }
    if (nextRight(vim) != null && nextRight(vop) == null) {
      vop.thread = nextRight(vim);
      vop.mod += sim - sop;
    }
    if (nextLeft(vip) != null && nextLeft(vom) == null) {
      vom.thread = nextLeft(vip);
      vom.mod += sip - som;
      defaultAncestor = v;
    }
    return defaultAncestor;
  };

  const firstWalk = (v: WNode) => {
    if (v.children.length === 0) {
      const w = leftSibling(v);
      v.prelim = w ? w.prelim + sep(w.id, v.id) : 0;
      return;
    }
    let defaultAncestor = v.children[0];
    for (const c of v.children) {
      firstWalk(c);
      defaultAncestor = apportion(c, defaultAncestor);
    }
    executeShifts(v);
    // Normally a parent is centered over all its children. On the focus path, center it over
    // the path child instead — recursively this aligns the whole lineage into one vertical spine.
    const focusChildId = pathChildOf?.get(v.id);
    const focusChild = focusChildId ? v.children.find((c) => c.id === focusChildId) : undefined;
    const midpoint = focusChild
      ? focusChild.prelim
      : leftAlign
        ? v.children[0].prelim // align over the first child → straight left edge
        : 0.5 * (v.children[0].prelim + v.children[v.children.length - 1].prelim);
    const w = leftSibling(v);
    if (w) {
      v.prelim = w.prelim + sep(w.id, v.id);
      v.mod = v.prelim - midpoint;
    } else {
      v.prelim = midpoint;
    }
  };

  const secondWalk = (v: WNode, m: number) => {
    // prelim is the node's cross-axis center.
    if (v.depth >= 0) {
      crossOf.set(v.id, v.prelim + m);
      depthOf.set(v.id, v.depth);
    }
    for (const c of v.children) secondWalk(c, m + v.mod);
  };

  firstWalk(vroot);
  secondWalk(vroot, -vroot.prelim);

  let maxDepth = 0;
  depthOf.forEach((d) => {
    maxDepth = Math.max(maxDepth, d);
  });

  // along-axis (root→leaf) offset per level, honouring per-level max node size + reversal
  const levelExtent = new Array(maxDepth + 1).fill(0);
  depthOf.forEach((d, id) => {
    levelExtent[d] = Math.max(levelExtent[d], alongSize(id));
  });
  const levelStart = new Array(maxDepth + 1).fill(0);
  for (let d = 1; d <= maxDepth; d++) levelStart[d] = levelStart[d - 1] + levelExtent[d - 1] + alongGap;
  const alongPos = (d: number) => levelStart[d];

  // normalise the cross axis so the minimum node edge sits at 0
  let minCross = Infinity;
  crossOf.forEach((c, id) => {
    minCross = Math.min(minCross, c - crossSize(id) / 2);
  });
  if (!isFinite(minCross)) minCross = 0;

  let maxX = 0;
  let maxY = 0;
  crossOf.forEach((c, id) => {
    const d = depthOf.get(id) ?? 0;
    const crossCenter = c - minCross;
    const along = alongPos(d);
    const box: Pos = isVertical
      ? { x: crossCenter - nodeWidthOf(id) / 2, y: along, depth: d }
      : { x: along, y: crossCenter - nodeHeight / 2, depth: d };
    pos.set(id, box);
    maxX = Math.max(maxX, box.x + nodeWidthOf(id));
    maxY = Math.max(maxY, box.y + nodeHeight);
  });

  const levels: { along: number; size: number }[] = [];
  for (let d = 0; d <= maxDepth; d++) levels.push({ along: alongPos(d), size: levelExtent[d] });

  return {
    pos,
    children,
    width: Math.max(maxX, 1),
    height: Math.max(maxY, nodeHeight),
    maxDepth,
    levels,
    isVertical,
    alongGap,
  };
}

type LayoutResult = ReturnType<typeof computeLayout>;

/**
 * Layout via ELK (elkjs) 'layered' — the same engine ReactFlow's ELK example uses. Async, so it
 * runs off the main compute path; elkjs is dynamically imported so it only loads when selected.
 */
async function runElk(
  nodes: HierarchyGraphNode[],
  nodeWidthOf: (id: string) => number,
  nodeHeight: number,
  hGap: number,
  vGap: number,
  direction: HierarchyDirection
): Promise<LayoutResult> {
  const ElkCtor = (await import('elkjs/lib/elk.bundled.js')).default;
  const elk = new ElkCtor();
  const isVertical = direction === 'down';
  const elkDir = direction === 'right' ? 'RIGHT' : 'DOWN';

  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.parentId && ids.has(n.parentId)) {
      const arr = children.get(n.parentId) ?? [];
      arr.push(n.id);
      children.set(n.parentId, arr);
    }
  }

  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': elkDir,
      'elk.layered.spacing.nodeNodeBetweenLayers': String(isVertical ? vGap : hGap),
      'elk.spacing.nodeNode': String(isVertical ? hGap : vGap),
    },
    children: nodes.map((n) => ({ id: n.id, width: nodeWidthOf(n.id), height: nodeHeight })),
    edges: nodes
      .filter((n) => n.parentId && ids.has(n.parentId))
      .map((n) => ({ id: `e-${n.id}`, sources: [n.parentId as string], targets: [n.id] })),
  };

  const res = await elk.layout(graph);
  const raw = (res.children ?? []).map((c: { id: string; x?: number; y?: number; width?: number }) => ({
    id: c.id,
    x: c.x ?? 0,
    y: c.y ?? 0,
    w: c.width ?? 0,
  }));
  // normalise to origin so the leading node is flush (ELK output starts at an arbitrary offset)
  let minX = Infinity;
  let minY = Infinity;
  for (const c of raw) {
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
  }
  if (!isFinite(minX)) minX = 0;
  if (!isFinite(minY)) minY = 0;

  const pos = new Map<string, Pos>();
  const alongOf = new Map<string, number>();
  const levelSize = new Map<number, number>();
  let maxX = 0;
  let maxY = 0;
  for (const c of raw) {
    const x = c.x - minX;
    const y = c.y - minY;
    pos.set(c.id, { x, y, depth: 0 });
    maxX = Math.max(maxX, x + c.w);
    maxY = Math.max(maxY, y + nodeHeight);
    const alongV = Math.round(isVertical ? y : x);
    alongOf.set(c.id, alongV);
    levelSize.set(alongV, Math.max(levelSize.get(alongV) ?? 0, isVertical ? nodeHeight : c.w));
  }

  // ELK's layered algorithm puts each generation on its own layer → group by along position for bands
  const alongValues = Array.from(levelSize.keys()).sort((a, b) => a - b);
  const alongIndex = new Map(alongValues.map((v, i) => [v, i]));
  pos.forEach((p, id) => {
    p.depth = alongIndex.get(alongOf.get(id) ?? 0) ?? 0;
  });
  const levels = alongValues.map((along) => ({ along, size: levelSize.get(along) ?? nodeHeight }));

  return {
    pos,
    children,
    width: Math.max(maxX, 1),
    height: Math.max(maxY, nodeHeight),
    maxDepth: Math.max(0, alongValues.length - 1),
    levels,
    isVertical,
    alongGap: isVertical ? vGap : hGap,
  };
}

/** The computed layout: node top-left positions, per-generation bands, and overall extent. */
export type HierarchyLayoutResult = LayoutResult;

export interface HierarchyLayoutOptions {
  /** fixed width for every node, or a per-node width function */
  nodeWidth: number | ((id: string) => number);
  nodeHeight?: number;
  hGap?: number;
  vGap?: number;
  direction?: HierarchyDirection;
  algorithm?: HierarchyAlgorithm;
}

/**
 * Standalone version of the layout the HierarchyGraph runs internally — exposed so other renderers
 * (e.g. a ReactFlow-based view) can lay a tree out identically, honouring the same algorithm /
 * direction / gaps and getting the same `pos` (top-left corners) and `levels` (generation bands).
 * Async because the 'elk' algorithm loads elkjs on demand; 'tidy' / 'elk-left' resolve synchronously.
 */
export async function computeHierarchyLayout(
  nodes: HierarchyGraphNode[],
  opts: HierarchyLayoutOptions
): Promise<HierarchyLayoutResult> {
  const nodeWidthOf = typeof opts.nodeWidth === 'function' ? opts.nodeWidth : () => opts.nodeWidth as number;
  const nodeHeight = opts.nodeHeight ?? 54;
  const hGap = opts.hGap ?? 24;
  const vGap = opts.vGap ?? 24;
  const direction = opts.direction ?? 'down';
  const algorithm = opts.algorithm ?? 'tidy';
  if (algorithm === 'elk') return runElk(nodes, nodeWidthOf, nodeHeight, hGap, vGap, direction);
  return computeLayout(nodes, nodeWidthOf, nodeHeight, hGap, vGap, undefined, direction, algorithm === 'elk-left');
}

export const HierarchyGraph = React.forwardRef<HierarchyGraphHandle, HierarchyGraphProps>(
  function HierarchyGraph(
    {
      nodes,
      renderNode,
      nodeWidth = 168,
      nodeHeight = 64,
      hGap = 26,
      vGap = 62,
      activeEdgeChildIds,
      className,
      onBackgroundClick,
      zoomable = true,
      edgeStyle = 'smooth',
      edgeCornerRadius = 14,
      showGenerationBands = false,
      generationLabel,
      generationAxisLabel,
      bandParity = 1,
      focusPath,
      direction = 'down',
      algorithm = 'tidy',
    },
    ref
  ) {
    const wrapRef = React.useRef<HTMLDivElement>(null);
    const [view, setView] = React.useState({ x: 0, y: 0, k: 1 });
    const drag = React.useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(
      null
    );

    const nodeWidthOf = React.useCallback(
      (id: string) => (typeof nodeWidth === 'function' ? nodeWidth(id) : nodeWidth),
      [nodeWidth]
    );

    const pathKey = focusPath ? focusPath.join('>') : '';
    const pathChildOf = React.useMemo(() => {
      if (!focusPath || focusPath.length < 2) return undefined;
      const m = new Map<string, string>();
      for (let i = 0; i < focusPath.length - 1; i++) m.set(focusPath[i], focusPath[i + 1]);
      return m;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathKey]);

    // sync layouts compute inline; only raw ELK is async (elk-left is our custom left-aligned tidy)
    const syncLayout = React.useMemo(
      () =>
        computeLayout(nodes, nodeWidthOf, nodeHeight, hGap, vGap, pathChildOf, direction, algorithm === 'elk-left'),
      [nodes, nodeWidthOf, nodeHeight, hGap, vGap, pathChildOf, direction, algorithm]
    );
    const [elkLayout, setElkLayout] = React.useState<LayoutResult | null>(null);
    // bumped by relayout() to force a recompute (e.g. re-run ELK) even when inputs are unchanged
    const [relayoutNonce, setRelayoutNonce] = React.useState(0);
    React.useEffect(() => {
      if (algorithm !== 'elk') {
        setElkLayout(null);
        return;
      }
      let cancelled = false;
      runElk(nodes, nodeWidthOf, nodeHeight, hGap, vGap, direction)
        .then((r) => {
          if (!cancelled) setElkLayout(r);
        })
        .catch(() => {
          if (!cancelled) setElkLayout(null);
        });
      return () => {
        cancelled = true;
      };
    }, [algorithm, nodes, nodeWidthOf, nodeHeight, hGap, vGap, direction, relayoutNonce]);

    const { pos, children, width, height, levels, isVertical, alongGap } =
      algorithm === 'elk' && elkLayout ? elkLayout : syncLayout;

    // Keep the content within the viewport — no panning/scrolling into blank space
    // above, below, or to the sides of the graph.
    const clampView = React.useCallback(
      (v: { x: number; y: number; k: number }) => {
        const el = wrapRef.current;
        if (!el) return v;
        const vw = el.clientWidth;
        const vh = el.clientHeight;
        const W = width * v.k;
        const H = height * v.k;
        // Margins are per-axis: a small pad on the "along" axis (before the first / after the last
        // generation) to keep it compact, and a wider gutter on the rail side of the "cross" axis.
        const railGutter = showGenerationBands ? 96 : 40;
        const alongPad = 8;
        const farPad = 40;
        let xMax: number, xMin: number, yMax: number, yMin: number;
        if (isVertical) {
          xMax = railGutter; // rail sits on the left
          xMin = vw - farPad - W;
          yMax = alongPad; // first generation near the top
          yMin = vh - alongPad - H;
        } else {
          yMax = railGutter; // rail sits on top
          yMin = vh - farPad - H;
          xMax = alongPad; // first generation near the left
          xMin = vw - alongPad - W;
        }
        // when content is smaller than the viewport, align to the leading edge (left / top)
        // rather than centering, so the tree hugs the corner instead of floating in the middle
        const x = xMin > xMax ? xMax : Math.min(xMax, Math.max(xMin, v.x));
        const y = yMin > yMax ? yMax : Math.min(yMax, Math.max(yMin, v.y));
        return { ...v, x, y };
      },
      [width, height, showGenerationBands, isVertical]
    );

    const centerContent = React.useCallback(
      (k = view.k) => {
        const el = wrapRef.current;
        if (!el) return;
        const x = (el.clientWidth - width * k) / 2;
        setView(clampView({ x, y: 72, k }));
      },
      [width, view.k, clampView]
    );

    const fit = React.useCallback(() => {
      const el = wrapRef.current;
      if (!el) return;
      const k = Math.max(Math.min(1, (el.clientWidth - 48) / width, (el.clientHeight - 48) / height), 0.15);
      const x = (el.clientWidth - width * k) / 2;
      const y = (el.clientHeight - height * k) / 2;
      setView(clampView({ x, y, k }));
    }, [width, height, clampView]);

    const centerOn = React.useCallback(
      (id: string) => {
        const el = wrapRef.current;
        const p = pos.get(id);
        if (!el || !p) return;
        setView((v) =>
          clampView({
            x: el.clientWidth / 2 - (p.x + nodeWidthOf(id) / 2) * v.k,
            y: el.clientHeight / 3 - (p.y + nodeHeight / 2) * v.k,
            k: v.k,
          })
        );
      },
      [pos, nodeWidthOf, nodeHeight, clampView]
    );

    React.useImperativeHandle(ref, () => ({
      zoomIn: () => zoomable && setView((v) => ({ ...v, k: Math.min(2, v.k * 1.2) })),
      zoomOut: () => zoomable && setView((v) => ({ ...v, k: Math.max(0.15, v.k / 1.2) })),
      resetView: () => centerContent(1),
      fit,
      centerOn,
      relayout: () => {
        setRelayoutNonce((n) => n + 1); // re-run async ELK
        setView(clampView({ x: Number.MAX_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER, k: 1.05 }));
      },
    }));

    // initial view once we have a size. Frame the top-left: content wider than the
    // viewport left-aligns (clamp caps x), narrower content centers. This keeps a
    // left-leaning spine on screen rather than pushing it off under the rail.
    const didInit = React.useRef(false);
    React.useEffect(() => {
      if (didInit.current || width <= 0 || nodes.length === 0) return;
      const el = wrapRef.current;
      if (!el) return;
      didInit.current = true;
      const k = 1.05;
      // align to the leading (rail-side) corner: first generation + rail both flush
      setView(clampView({ x: Number.MAX_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER, k }));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [width, nodes]);

    // when the visible layout changes (expand / collapse), re-clamp so we never
    // end up showing blank space beyond the graph.
    React.useEffect(() => {
      if (!didInit.current) return;
      setView((v) => clampView(v));
    }, [width, height, clampView]);

    const onPointerDown = (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      setView((v) => clampView({ ...v, x: d.vx + dx, y: d.vy + dy }));
    };
    const onPointerUp = (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (d && !d.moved) onBackgroundClick?.();
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    };
    // Native (non-passive) wheel listener so preventDefault reliably works — this both drives
    // pan/zoom and stops horizontal trackpad swipes from navigating browser history.
    React.useEffect(() => {
      const el = wrapRef.current;
      if (!el) return;
      const handler = (e: WheelEvent) => {
        // ctrl / ⌘ + wheel zooms toward the cursor (only when zooming is enabled)
        if (zoomable && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          const rect = el.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          setView((v) => {
            const k = Math.min(2, Math.max(0.15, v.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
            const ratio = k / v.k;
            return clampView({ k, x: mx - (mx - v.x) * ratio, y: my - (my - v.y) * ratio });
          });
          return;
        }
        if (e.deltaX === 0 && e.deltaY === 0) return;
        e.preventDefault();
        setView((v) => clampView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      };
      el.addEventListener('wheel', handler, { passive: false });
      return () => el.removeEventListener('wheel', handler);
    }, [zoomable, clampView]);

    // parent→child connector anchors depend on direction (exit the parent on the leaf-ward side)
    const anchors = (pp: Pos, pw: number, cp: Pos, cw: number) =>
      direction === 'right'
        ? { fx: pp.x + pw, fy: pp.y + nodeHeight / 2, tx: cp.x, ty: cp.y + nodeHeight / 2 }
        : { fx: pp.x + pw / 2, fy: pp.y + nodeHeight, tx: cp.x + cw / 2, ty: cp.y };
    const edges: { id: string; d: string; active: boolean }[] = [];
    children.forEach((kids, pid) => {
      const pp = pos.get(pid);
      if (!pp) return;
      for (const kid of kids) {
        const cp = pos.get(kid);
        if (!cp) continue;
        const { fx, fy, tx, ty } = anchors(pp, nodeWidthOf(pid), cp, nodeWidthOf(kid));
        edges.push({
          id: kid,
          d:
            edgeStyle === 'elbow'
              ? elbowPath(fx, fy, tx, ty, isVertical, edgeCornerRadius)
              : smoothPath(fx, fy, tx, ty, isVertical),
          active: !!activeEdgeChildIds?.has(kid),
        });
      }
    });

    return (
      <div
        ref={wrapRef}
        className={cn('relative h-full w-full overflow-hidden touch-none select-none', className)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ cursor: drag.current ? 'grabbing' : 'grab', overscrollBehavior: 'none' }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          {showGenerationBands &&
            levels.map((lv, d) => {
              // tile the bands within the content bounds (no overhang before first / after last gen)
              const alongTotal = isVertical ? height : width;
              const start = Math.max(0, lv.along - alongGap / 2);
              const end = Math.min(alongTotal, lv.along + lv.size + alongGap / 2);
              return (
                <div
                  key={`band-${d}`}
                  className={cn('pointer-events-none absolute', d % 2 === bandParity && 'bg-foreground/[0.05]')}
                  style={
                    isVertical
                      ? { left: -4000, width: width + 8000, top: start, height: end - start }
                      : { top: -4000, height: height + 8000, left: start, width: end - start }
                  }
                />
              );
            })}
          <svg
            className="pointer-events-none absolute left-0 top-0 overflow-visible text-border"
            width={width}
            height={height}
          >
            {edges.map((e) => (
              <path
                key={e.id}
                d={e.d}
                fill="none"
                stroke={e.active ? 'hsl(var(--primary))' : 'currentColor'}
                strokeWidth={e.active ? 2.5 : 1.75}
                strokeOpacity={e.active ? 1 : 0.85}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          </svg>
          {nodes.map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            return (
              <div
                key={n.id}
                className="absolute"
                style={{ left: p.x, top: p.y, width: nodeWidthOf(n.id) }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {renderNode(n.id)}
              </div>
            );
          })}
        </div>

        {showGenerationBands && (
          <div
            className={cn(
              'pointer-events-none absolute z-10',
              isVertical
                ? 'inset-y-0 left-0 w-20 bg-gradient-to-r from-background via-background/85 to-transparent'
                : 'inset-x-0 top-0 h-20 bg-gradient-to-b from-background via-background/85 to-transparent'
            )}
          >
            {generationAxisLabel != null &&
              (isVertical ? (
                <div
                  className="absolute top-1/2 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.25em] text-muted-foreground/60"
                  style={{ left: 9, transform: 'translate(-50%, -50%) rotate(-90deg)' }}
                >
                  {generationAxisLabel}
                </div>
              ) : (
                <div className="absolute left-3 top-1.5 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.25em] text-muted-foreground/60">
                  {generationAxisLabel}
                </div>
              ))}
            {levels.map((lv, d) => {
              const alongCenter = lv.along + lv.size / 2;
              const label = generationLabel ? generationLabel(d) : d + 1;
              return isVertical ? (
                <div
                  key={`gen-${d}`}
                  className="absolute flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/85 text-[11px] font-semibold text-muted-foreground shadow-sm backdrop-blur"
                  style={{ left: 26, top: view.y + alongCenter * view.k }}
                >
                  {label}
                </div>
              ) : (
                <div
                  key={`gen-${d}`}
                  className="absolute flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card/85 text-[11px] font-semibold text-muted-foreground shadow-sm backdrop-blur"
                  style={{ top: 32, left: view.x + alongCenter * view.k }}
                >
                  {label}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);
