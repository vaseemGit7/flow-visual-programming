/**
 * GraphIndex: O(N+E) lookup tables over an immutable Graph.
 *
 * Built once per (graph, registry) pair and kept in a small most-recently-used
 * cache, so consumers working on the same graph share one index and no consumer
 * rescans `graph.edges`.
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
/**
 * Most recently used indexes. Deliberately small: an editor keeps up to 100
 * graph versions in undo history, and indexing every one of them (~10 MB at
 * 10k nodes) would hold far more memory than the graphs themselves. Typical
 * access touches one or two graphs at a time (validate, then run or connect).
 */
export const GRAPH_INDEX_CACHE_SIZE = 4;
const recent: GraphIndex[] = [];

export function getGraphIndex(graph: Graph, registry: NodeRegistry = builtinRegistry): GraphIndex {
  const at = recent.findIndex((x) => x.graph === graph && x.registry === registry);
  if (at === 0) return recent[0]!;
  if (at > 0) {
    const [hit] = recent.splice(at, 1);
    recent.unshift(hit!);
    return hit!;
  }
  const index = buildIndex(graph, registry);
  recent.unshift(index);
  if (recent.length > GRAPH_INDEX_CACHE_SIZE) recent.length = GRAPH_INDEX_CACHE_SIZE;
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
  // Edge tables are built on first use: the validator does not need them, and
  // building four keyed maps for every graph version dominated validation time.
  let edgeTables: EdgeTables | null = null;
  const tables = (): EdgeTables => (edgeTables ??= buildEdgeTables(graph.edges));
  return {
    graph,
    registry,
    ctx,
    nodes,
    defs,
    ports,
    get edgesIntoPort() {
      return tables().intoPort;
    },
    get edgesOutOfPort() {
      return tables().outOfPort;
    },
    get edgesFrom() {
      return tables().from;
    },
    get edgesTo() {
      return tables().to;
    },
  };
}

interface EdgeTables {
  readonly intoPort: Map<string, Edge[]>;
  readonly outOfPort: Map<string, Edge[]>;
  readonly from: Map<string, Edge[]>;
  readonly to: Map<string, Edge[]>;
}

function buildEdgeTables(edges: readonly Edge[]): EdgeTables {
  const t: EdgeTables = { intoPort: new Map(), outOfPort: new Map(), from: new Map(), to: new Map() };
  for (const e of edges) {
    push(t.intoPort, portKey(e.to.node, e.to.port), e);
    push(t.outOfPort, portKey(e.from.node, e.from.port), e);
    push(t.from, e.from.node, e);
    push(t.to, e.to.node, e);
  }
  return t;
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
