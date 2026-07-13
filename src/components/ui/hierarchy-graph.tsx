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

export interface HierarchyGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  fit: () => void;
  centerOn: (id: string) => void;
}

export interface HierarchyGraphProps {
  nodes: HierarchyGraphNode[];
  renderNode: (id: string) => React.ReactNode;
  nodeWidth?: number;
  nodeHeight?: number;
  hGap?: number;
  vGap?: number;
  /** child ids whose edge (to their parent) should be drawn highlighted; others dim */
  activeEdgeChildIds?: Set<string>;
  className?: string;
  onBackgroundClick?: () => void;
}

interface Pos {
  x: number;
  y: number;
  depth: number;
}

function computeLayout(
  nodes: HierarchyGraphNode[],
  nodeWidth: number,
  nodeHeight: number,
  hGap: number,
  vGap: number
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
  const pos = new Map<string, Pos>();
  const slot = nodeWidth + hGap;
  const rowH = nodeHeight + vGap;
  let cursor = 0;
  const place = (id: string, depth: number): number => {
    const kids = children.get(id) ?? [];
    let x: number;
    if (kids.length === 0) {
      x = cursor * slot;
      cursor += 1;
    } else {
      const kxs = kids.map((k) => place(k, depth + 1));
      x = (kxs[0] + kxs[kxs.length - 1]) / 2;
    }
    pos.set(id, { x, y: depth * rowH, depth });
    return x;
  };
  roots.forEach((r) => place(r, 0));
  let maxX = 0;
  let maxY = 0;
  pos.forEach((p) => {
    maxX = Math.max(maxX, p.x + nodeWidth);
    maxY = Math.max(maxY, p.y + nodeHeight);
  });
  return { pos, children, width: Math.max(maxX, nodeWidth), height: Math.max(maxY, nodeHeight) };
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
    },
    ref
  ) {
    const wrapRef = React.useRef<HTMLDivElement>(null);
    const [view, setView] = React.useState({ x: 0, y: 0, k: 1 });
    const drag = React.useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(
      null
    );

    const { pos, children, width, height } = React.useMemo(
      () => computeLayout(nodes, nodeWidth, nodeHeight, hGap, vGap),
      [nodes, nodeWidth, nodeHeight, hGap, vGap]
    );

    const centerContent = React.useCallback(
      (k = view.k) => {
        const el = wrapRef.current;
        if (!el) return;
        const x = (el.clientWidth - width * k) / 2;
        setView({ x: Math.max(x, 16), y: 32, k });
      },
      [width, view.k]
    );

    const fit = React.useCallback(() => {
      const el = wrapRef.current;
      if (!el) return;
      const k = Math.min(1, (el.clientWidth - 48) / width, (el.clientHeight - 48) / height);
      const x = (el.clientWidth - width * k) / 2;
      const y = (el.clientHeight - height * k) / 2;
      setView({ x: Math.max(x, 16), y: Math.max(y, 16), k: Math.max(k, 0.15) });
    }, [width, height]);

    const centerOn = React.useCallback(
      (id: string) => {
        const el = wrapRef.current;
        const p = pos.get(id);
        if (!el || !p) return;
        setView((v) => ({
          x: el.clientWidth / 2 - (p.x + nodeWidth / 2) * v.k,
          y: el.clientHeight / 3 - (p.y + nodeHeight / 2) * v.k,
          k: v.k,
        }));
      },
      [pos, nodeWidth, nodeHeight]
    );

    React.useImperativeHandle(ref, () => ({
      zoomIn: () => setView((v) => ({ ...v, k: Math.min(2, v.k * 1.2) })),
      zoomOut: () => setView((v) => ({ ...v, k: Math.max(0.15, v.k / 1.2) })),
      resetView: () => centerContent(1),
      fit,
      centerOn,
    }));

    // initial view once we have a size: put the top (root) node at top-center
    const didInit = React.useRef(false);
    React.useEffect(() => {
      if (didInit.current || width <= 0 || nodes.length === 0) return;
      const el = wrapRef.current;
      const first = pos.get(nodes[0].id);
      if (!el || !first) return;
      didInit.current = true;
      const k = 0.85;
      setView({ x: el.clientWidth / 2 - (first.x + nodeWidth / 2) * k, y: 92, k });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [width, nodes]);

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
      setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
    };
    const onPointerUp = (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (d && !d.moved) onBackgroundClick?.();
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    };
    const onWheel = (e: React.WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setView((v) => {
        const k = Math.min(2, Math.max(0.15, v.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
        const ratio = k / v.k;
        return { k, x: mx - (mx - v.x) * ratio, y: my - (my - v.y) * ratio };
      });
    };

    const hasActive = !!activeEdgeChildIds && activeEdgeChildIds.size > 0;
    const edges: { id: string; d: string; active: boolean }[] = [];
    children.forEach((kids, pid) => {
      const pp = pos.get(pid);
      if (!pp) return;
      const px = pp.x + nodeWidth / 2;
      const py = pp.y + nodeHeight;
      for (const kid of kids) {
        const cp = pos.get(kid);
        if (!cp) continue;
        const cx = cp.x + nodeWidth / 2;
        const cy = cp.y;
        const midY = (py + cy) / 2;
        edges.push({
          id: kid,
          d: `M${px},${py} C${px},${midY} ${cx},${midY} ${cx},${cy}`,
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
        onWheel={onWheel}
        style={{ cursor: drag.current ? 'grabbing' : 'grab' }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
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
                strokeWidth={e.active ? 2.5 : 1.25}
                strokeOpacity={hasActive ? (e.active ? 1 : 0.15) : 0.5}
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
                style={{ left: p.x, top: p.y, width: nodeWidth }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {renderNode(n.id)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }
);
