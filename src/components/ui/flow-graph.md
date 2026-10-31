# flow-graph

A thin re-export of [`@xyflow/react`](https://reactflow.dev) (ReactFlow v12) plus its base
stylesheet. `@xyflow/react` is a dependency of this package, so **always import ReactFlow through
this module** rather than adding `@xyflow/react` to a consuming module — that guarantees one deduped
ReactFlow instance (ReactFlow uses React context, which breaks with two copies loaded).

```tsx
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  Panel,
  Handle,
  Position,
  type Node,
  type Edge,
  type Connection,
  type NodeProps,
} from '@allsetlabs/forge/components/ui/flow-graph';
```

## Styling with forge tokens

The base stylesheet is imported for you. Style the graph with our theme:

- Set `colorMode="dark"` on `<ReactFlow>` to match the app's dark surfaces.
- Color edges / the live connection line with our primary: `style={{ stroke: 'oklch(var(--primary))' }}`
  (our CSS variables are oklch triplets — `oklch(var(--primary))`, not `hsl(...)`).
- Dotted background: `<Background variant={BackgroundVariant.Dots} color="oklch(var(--muted-foreground) / 0.28)" />`
- Build custom nodes as ordinary forge-styled elements and attach `<Handle>`s. Add the `nodrag`
  class to any interactive control inside a node (inputs, buttons) so it doesn't start a node drag.

## Example

```tsx
const nodeTypes = { person: PersonFlowNode };

<ReactFlow
  nodes={nodes}
  edges={edges}
  nodeTypes={nodeTypes}
  colorMode="dark"
  isValidConnection={(c) => canConnect(c.source, c.target)}
  onConnect={(c) => connect(c.source, c.target)}
  onEdgeClick={(_, edge) => disconnect(edge)}
  proOptions={{ hideAttribution: true }}
>
  <Background variant={BackgroundVariant.Dots} />
</ReactFlow>;
```
