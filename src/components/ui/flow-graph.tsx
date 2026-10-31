/**
 * Flow graph primitives — a thin re-export of @xyflow/react (ReactFlow v12) plus its base
 * stylesheet. The dependency lives in this package, so consuming modules import it from here to
 * get a single, deduped ReactFlow module instance (ReactFlow relies on React context, which
 * breaks if two copies are loaded). Compose your own nodes/edges and style them with forge tokens.
 *
 * Usage:
 *   import {
 *     ReactFlow, Background, BackgroundVariant, Handle, Position, Panel,
 *   } from '@allsetlabs/forge/components/ui/flow-graph';
 */
import '@xyflow/react/dist/style.css';

export * from '@xyflow/react';
