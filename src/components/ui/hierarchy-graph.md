# HierarchyGraph

A controlled, pannable / zoomable **top-to-bottom tree** renderer. Design-system agnostic:
you pass the visible nodes and a `renderNode` slot; the component computes a tidy top-down
layout, draws the connecting edges, and handles pan (drag the background, or scroll the mouse
wheel / trackpad on both axes) and zoom (⌘/ctrl + wheel, or the imperative handle). Panning is
clamped to the content bounds — you can't scroll into blank space beyond the graph. Built for
large hierarchies where you show a filtered subset (expand / collapse handled by the caller).

Optional extras: disable interactive zoom (`zoomable={false}`), draw sharp orthogonal
connectors with rounded bends (`edgeStyle="orthogonal"`), and render horizontal generation
bands with a left rail of generation numbers (`showGenerationBands`).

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
| `zoomable`           | `boolean`                         | `true`  | `false` disables interactive zoom (only panning). |
| `edgeStyle`          | `'curved' \| 'orthogonal'`        | `curved`| `orthogonal` = sharp lines with rounded bends.    |
| `edgeCornerRadius`   | `number`                          | 14      | Bend radius for orthogonal edges.                 |
| `showGenerationBands`| `boolean`                         | `false` | Horizontal bands + left rail of generation nums.  |
| `generationLabel`    | `(depth) => ReactNode`            | `d+1`   | Label for each generation (0-based depth).        |
| `generationAxisLabel`| `ReactNode`                       | —       | Caption rendered vertically along the rail.       |

## Imperative handle

`zoomIn` · `zoomOut` · `resetView` · `fit` · `centerOn(id)`. (`zoomIn`/`zoomOut` are no-ops when
`zoomable` is `false`.)

Edges use `currentColor` (default) and `hsl(var(--primary))` when active, so they inherit
forge theme tokens. Node visuals are entirely up to `renderNode`.

## Standalone layout

Import `computeHierarchyLayout`, `HierarchyLayoutOptions` and `HierarchyLayoutResult` from the same module when another renderer needs identical tree positions. Await the helper for all algorithms because ELK loads asynchronously. `nodeWidth` is required and accepts a number or `(id) => width`; the optional defaults are nodeHeight 54, hGap 24, vGap 24, direction `down` and algorithm `tidy`.

The result contains the same node top-left position map, generation bands and overall extent used by HierarchyGraph. Supported directions are `down` and `right`; algorithms are `tidy`, `elk-left` and `elk`. The helper does not apply the component's optional focused-lineage path. ReactFlow consumers should reuse the shared [flow graph primitives](flow-graph.md).
