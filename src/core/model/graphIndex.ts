/**
 * GraphIndex: O(N+E) lookup tables over an immutable Graph.
 *
 * Built once per (graph, registry) pair and cached in a WeakMap, so every
 * consumer (validator, interpreter, connection checks, UI) shares one index and
 * no consumer rescans `graph.edges`.
 *
 * The index tolerates malformed graphs: on duplicate node ids the first node
 * wins, unknown node types have no definition/ports, and edges to missing
 * nodes are still listed by endpoint. Every list preserves graph order (node
 * order, then edge order), so anything derived from the index is deterministic.
 */
import type { DefinitionContext, NodeDefinition, NodePorts } from '../nodes/definition';
import { builtinRegistry, definitionContext, type NodeRegistry } from '../nodes/registry';
import type { Edge, Graph, NodeInstance } from '../types';

export interface GraphIndex {
  readonly graph: Graph;
  readonly registry: NodeRegistry;
  readonly ctx: DefinitionContext;
  /** First node with each id. */
  readonly nodes: ReadonlyMap<string, NodeInstance>;
  /** Definitions of nodes whose type is registered. */
  readonly defs: ReadonlyMap<string, NodeDefinition>;
  /** Resolved ports of nodes whose type is registered. */
  readonly ports: ReadonlyMap<string, NodePorts>;
  /** Edges by `${node}:${port}` of their target input (all kinds). */
  readonly edgesIntoPort: ReadonlyMap<string, readonly Edge[]>;
  /** Edges by `${node}:${port}` of their source output (all kinds). */
  readonly edgesOutOfPort: ReadonlyMap<string, readonly Edge[]>;
  /** Edges by source node / target node (all kinds). */
  readonly edgesFrom: ReadonlyMap<string, readonly Edge[]>;
  readonly edgesTo: ReadonlyMap<string, readonly Edge[]>;
}

export const portKey = (node: string, port: string): string => `${node}:${port}`;

const EMPTY: readonly Edge[] = [];
const cache = new WeakMap<Graph, Map<NodeRegistry, GraphIndex>>();

export function getGraphIndex(graph: Graph, registry: NodeRegistry = builtinRegistry): GraphIndex {
  let perRegistry = cache.get(graph);
  if (!perRegistry) {
    perRegistry = new Map();
    cache.set(graph, perRegistry);
  }
  let index = perRegistry.get(registry);
  if (!index) {
    index = buildIndex(graph, registry);
    perRegistry.set(registry, index);
  }
  return index;
}

function buildIndex(graph: Graph, registry: NodeRegistry): GraphIndex {
  const ctx = definitionContext(graph);
  const nodes = new Map<string, NodeInstance>();
  const defs = new Map<string, NodeDefinition>();
  const ports = new Map<string, NodePorts>();
  for (const n of graph.nodes) {
    if (nodes.has(n.id)) continue;
    nodes.set(n.id, n);
    const def = registry.get(n.type);
    if (!def) continue;
    defs.set(n.id, def);
    ports.set(n.id, def.ports(n, ctx));
  }
  const edgesIntoPort = new Map<string, Edge[]>();
  const edgesOutOfPort = new Map<string, Edge[]>();
  const edgesFrom = new Map<string, Edge[]>();
  const edgesTo = new Map<string, Edge[]>();
  for (const e of graph.edges) {
    push(edgesIntoPort, portKey(e.to.node, e.to.port), e);
    push(edgesOutOfPort, portKey(e.from.node, e.from.port), e);
    push(edgesFrom, e.from.node, e);
    push(edgesTo, e.to.node, e);
  }
  return { graph, registry, ctx, nodes, defs, ports, edgesIntoPort, edgesOutOfPort, edgesFrom, edgesTo };
}

export function edgesFrom(index: GraphIndex, node: string): readonly Edge[] {
  return index.edgesFrom.get(node) ?? EMPTY;
}
export function edgesTo(index: GraphIndex, node: string): readonly Edge[] {
  return index.edgesTo.get(node) ?? EMPTY;
}

/**
 * Nodes that can reach `node` by following data edges forwards (its transitive
 * producers), including `node` itself. Iterative; O(N+E).
 */
export function dataAncestors(index: GraphIndex, node: string): Set<string> {
  const seen = new Set<string>([node]);
  const stack = [node];
  while (stack.length > 0) {
    for (const e of edgesTo(index, stack.pop()!)) {
      if (e.kind === 'data' && !seen.has(e.from.node)) {
        seen.add(e.from.node);
        stack.push(e.from.node);
      }
    }
  }
  return seen;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
