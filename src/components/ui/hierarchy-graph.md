# HierarchyGraph

A controlled, pannable / zoomable **top-to-bottom tree** renderer. Design-system agnostic:
you pass the visible nodes and a `renderNode` slot; the component computes a tidy top-down
layout, draws the connecting edges, and handles pan (drag the background) and zoom (wheel /
imperative handle). Built for large hierarchies where you show a filtered subset (expand /
collapse handled by the caller).

## Import

```tsx
import {
  HierarchyGraph,
  type HierarchyGraphHandle,
} from '@allsetlabs/forge/components/ui/hierarchy-graph';
```

## Usage

```tsx
const ref = useRef<HierarchyGraphHandle>(null);

<HierarchyGraph
  ref={ref}
  nodes={visible.map((p) => ({ id: p.id, parentId: p.parentId }))}
  renderNode={(id) => <MyNodeCard id={id} />}
  activeEdgeChildIds={hoverLineage} // Set<string>: these edges highlight, others dim
  onBackgroundClick={() => setSelected(null)}
/>;

// imperative controls (e.g. from a toolbar)
ref.current?.fit();
ref.current?.zoomIn();
ref.current?.centerOn(nodeId);
```

## Props

| Prop                 | Type                              | Default | Notes                                             |
| -------------------- | --------------------------------- | ------- | ------------------------------------------------- |
| `nodes`              | `{ id, parentId }[]`              | —       | The **visible** nodes; filter by expand state.    |
| `renderNode`         | `(id) => ReactNode`               | —       | Your node visual (styling lives here).            |
| `nodeWidth/Height`   | `number`                          | 168/64  | Layout box per node.                              |
| `hGap` / `vGap`      | `number`                          | 26/62   | Gaps between siblings / rows.                     |
| `activeEdgeChildIds` | `Set<string>`                     | —       | Edges (by child id) to highlight; others dim.     |
| `onBackgroundClick`  | `() => void`                      | —       | Fires on a click (not drag) of the background.    |

## Imperative handle

`zoomIn` · `zoomOut` · `resetView` · `fit` · `centerOn(id)`.

Edges use `currentColor` (default) and `hsl(var(--primary))` when active, so they inherit
forge theme tokens. Node visuals are entirely up to `renderNode`.
