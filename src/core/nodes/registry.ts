import type { Graph, NodeInstance, VariableDecl } from '../types';
import { BUILTIN_NODES } from './builtins';
import type { DefinitionContext, NodeDefinition, NodePorts, PortDef } from './definition';

/**
 * Lookup table of node definitions. A registry is a plain value so future
 * milestones can compose libraries (builtins + project-local + plugins).
 */
export interface NodeRegistry {
  get(type: string): NodeDefinition | undefined;
  list(): readonly NodeDefinition[];
}

export function createRegistry(defs: readonly NodeDefinition[]): NodeRegistry {
  const map = new Map<string, NodeDefinition>();
  for (const d of defs) {
    if (map.has(d.type)) throw new Error(`Duplicate node type "${d.type}"`);
    map.set(d.type, d);
  }
  const list = [...defs];
  return { get: (t) => map.get(t), list: () => list };
}

export const builtinRegistry: NodeRegistry = createRegistry(BUILTIN_NODES);

export function definitionContext(graph: Pick<Graph, 'variables'>): DefinitionContext {
  const variables = new Map<string, VariableDecl>();
  for (const v of graph.variables) if (!variables.has(v.name)) variables.set(v.name, v);
  return { variables };
}

/** Resolved ports for a node, or null if its type is unknown. */
export function portsOf(
  node: NodeInstance,
  ctx: DefinitionContext,
  registry: NodeRegistry = builtinRegistry,
): NodePorts | null {
  const def = registry.get(node.type);
  return def ? def.ports(node, ctx) : null;
}

export function findPort(ports: NodePorts, direction: 'in' | 'out', id: string): PortDef | undefined {
  return (direction === 'in' ? ports.inputs : ports.outputs).find((p) => p.id === id);
}
