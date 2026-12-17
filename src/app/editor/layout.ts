/** Resolves each node's definition, ports and on-canvas size (no React). */
import {
  builtinRegistry,
  definitionContext,
  portsOf,
  type Graph,
  type NodeDefinition,
  type NodeInstance,
  type NodePorts,
} from '../../core';
import { nodeSize, portPosition, type Point, type Rect, type Size } from './geometry';

export interface NodeLayout {
  readonly node: NodeInstance;
  readonly def: NodeDefinition | undefined;
  /** Null when the node type is unknown. */
  readonly ports: NodePorts | null;
  readonly summary: string;
  readonly size: Size;
}

export function layoutNodes(graph: Graph): Map<string, NodeLayout> {
  const ctx = definitionContext(graph);
  const out = new Map<string, NodeLayout>();
  for (const node of graph.nodes) {
    const def = builtinRegistry.get(node.type);
    const ports = portsOf(node, ctx);
    let summary = '';
    try {
      summary = def?.summary?.(node) ?? '';
    } catch {
      summary = '';
    }
    out.set(node.id, {
      node,
      def,
      ports,
      summary,
      size: nodeSize(ports?.inputs.length ?? 0, ports?.outputs.length ?? 0, summary !== ''),
    });
  }
  return out;
}

export function nodeRect(l: NodeLayout): Rect {
  return { x: l.node.position.x, y: l.node.position.y, ...l.size };
}

/** World position of a port anchor, or null if the port does not exist. */
export function portAnchor(l: NodeLayout, direction: 'in' | 'out', portId: string): Point | null {
  const list = direction === 'in' ? l.ports?.inputs : l.ports?.outputs;
  const index = list?.findIndex((p) => p.id === portId) ?? -1;
  if (index < 0) return null;
  return portPosition(l.node.position, direction, index, l.summary !== '');
}

/** Estimated size of a node of `type` before it exists (default config, no variables). */
export function estimateSize(type: string): Size {
  const def = builtinRegistry.get(type);
  if (!def) return nodeSize(0, 0, false);
  const probe: NodeInstance = { id: '_', type, position: { x: 0, y: 0 }, config: def.defaultConfig() };
  const ports = def.ports(probe, definitionContext({ variables: [] }));
  const summary = def.summary?.(probe) ?? '';
  return nodeSize(ports.inputs.length, ports.outputs.length, summary !== '');
}
