/**
 * Pure, immutable graph editing operations. Every function returns a new Graph
 * (or a Result) and never mutates its input. IDs are derived deterministically
 * from the graph's existing IDs, so the same edit sequence always yields the
 * same graph.
 */
import { builtinRegistry, type NodeRegistry } from '../nodes/registry';
import { defaultValueFor, typeOfValue, isValue } from '../runtime/values';
import { checkConnection } from '../validation/connection';
import {
  SCHEMA_VERSION,
  err,
  ok,
  type Edge,
  type Graph,
  type NodeConfig,
  type NodeInstance,
  type PortRef,
  type Position,
  type Result,
  type Value,
  type ValueType,
  type VariableDecl,
} from '../types';

export const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function createGraph(name = 'Untitled'): Graph {
  return { schemaVersion: SCHEMA_VERSION, metadata: { name }, nodes: [], edges: [], variables: [] };
}

/**
 * `${prefix}${k}` with k one greater than the largest numeric suffix in use.
 * Only canonical decimal suffixes that are safe integers count; if max+1 would
 * not be a safe integer, the smallest unused k is chosen instead. Never returns
 * an id that is already in `existing`.
 */
export function nextId(prefix: string, existing: Iterable<string>): string {
  const used = new Set(existing);
  let max = 0;
  for (const id of used) {
    if (!id.startsWith(prefix)) continue;
    const suffix = id.slice(prefix.length);
    if (!/^[1-9][0-9]*$/.test(suffix)) continue;
    const k = Number(suffix);
    if (Number.isSafeInteger(k) && k > max) max = k;
  }
  if (Number.isSafeInteger(max + 1) && !used.has(`${prefix}${max + 1}`)) return `${prefix}${max + 1}`;
  for (let k = 1; ; k++) if (!used.has(`${prefix}${k}`)) return `${prefix}${k}`;
}

export function getNode(graph: Graph, id: string): NodeInstance | undefined {
  return graph.nodes.find((n) => n.id === id);
}

// ------------------------------------------------------------------ nodes

export function addNode(
  graph: Graph,
  type: string,
  position: Position,
  registry: NodeRegistry = builtinRegistry,
  config?: NodeConfig,
): Result<{ graph: Graph; nodeId: string }> {
  const def = registry.get(type);
  if (!def) return err(`Unknown node type "${type}"`);
  const id = nextId('n', graph.nodes.map((n) => n.id));
  const node: NodeInstance = {
    id,
    type,
    position: sanitizePosition(position),
    config: { ...def.defaultConfig(), ...config },
  };
  return ok({ graph: { ...graph, nodes: [...graph.nodes, node] }, nodeId: id });
}

/** Removes a node and every edge attached to it. */
export function removeNode(graph: Graph, id: string): Graph {
  if (!getNode(graph, id)) return graph;
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => n.id !== id),
    edges: graph.edges.filter((e) => e.from.node !== id && e.to.node !== id),
  };
}

/** Returns the same graph object when the position does not change. */
export function moveNode(graph: Graph, id: string, position: Position): Graph {
  const p = sanitizePosition(position);
  return mapNode(graph, id, (n) => (n.position.x === p.x && n.position.y === p.y ? n : { ...n, position: p }));
}

/** Returns the same graph object when every patched value is already set. */
export function updateNodeConfig(graph: Graph, id: string, patch: Readonly<Record<string, Value>>): Graph {
  return mapNode(graph, id, (n) =>
    Object.entries(patch).every(([k, v]) => Object.hasOwn(n.config, k) && Object.is(n.config[k], v))
      ? n
      : { ...n, config: { ...n.config, ...patch } },
  );
}

// ------------------------------------------------------------------ edges

/**
 * Connects output `from` to input `to` after checking compatibility.
 * Single-occupancy rules are enforced by replacement:
 *  - a data input holds at most one edge (the old one is replaced);
 *  - an exec output holds at most one edge (the old one is replaced).
 * Connecting an identical edge twice is a no-op.
 */
export function connect(
  graph: Graph,
  from: PortRef,
  to: PortRef,
  registry: NodeRegistry = builtinRegistry,
): Result<{ graph: Graph; edgeId: string; replaced: string[] }> {
  const check = checkConnection(graph, from, to, registry);
  if (!check.ok) return err(check.reason);

  const same = graph.edges.find(
    (e) => e.from.node === from.node && e.from.port === from.port && e.to.node === to.node && e.to.port === to.port,
  );
  if (same) return ok({ graph, edgeId: same.id, replaced: [] });

  const replaced = graph.edges.filter((e) =>
    check.kind === 'data'
      ? e.kind === 'data' && e.to.node === to.node && e.to.port === to.port
      : e.kind === 'exec' && e.from.node === from.node && e.from.port === from.port,
  );
  const replacedIds = new Set(replaced.map((e) => e.id));
  const edge: Edge = {
    id: nextId('e', graph.edges.map((e) => e.id)),
    kind: check.kind,
    from: { node: from.node, port: from.port },
    to: { node: to.node, port: to.port },
  };
  return ok({
    graph: { ...graph, edges: [...graph.edges.filter((e) => !replacedIds.has(e.id)), edge] },
    edgeId: edge.id,
    replaced: [...replacedIds],
  });
}

export function disconnect(graph: Graph, edgeId: string): Graph {
  if (!graph.edges.some((e) => e.id === edgeId)) return graph;
  return { ...graph, edges: graph.edges.filter((e) => e.id !== edgeId) };
}

// ------------------------------------------------------------------ variables

export function addVariable(graph: Graph, decl: VariableDecl): Result<Graph> {
  const problem = checkVariableDecl(decl, graph.variables);
  if (problem) return err(problem);
  return ok({ ...graph, variables: [...graph.variables, { ...decl }] });
}

/**
 * Updates a variable. Renaming rewrites every node that references it.
 * Changing the type resets the initial value when it no longer fits.
 */
export function updateVariable(
  graph: Graph,
  name: string,
  patch: { name?: string; type?: ValueType; initial?: Value },
): Result<Graph> {
  const current = graph.variables.find((v) => v.name === name);
  if (!current) return err(`Unknown variable "${name}"`);
  const type = patch.type ?? current.type;
  let initial = patch.initial ?? current.initial;
  if (typeOfValue(initial) !== type) initial = patch.initial === undefined ? defaultValueFor(type) : initial;
  const next: VariableDecl = { name: patch.name ?? current.name, type, initial };
  const problem = checkVariableDecl(next, graph.variables.filter((v) => v.name !== name));
  if (problem) return err(problem);

  if (next.name === current.name && next.type === current.type && Object.is(next.initial, current.initial)) {
    return ok(graph);
  }
  const renamed = next.name !== name;
  return ok({
    ...graph,
    variables: graph.variables.map((v) => (v.name === name ? next : v)),
    nodes: renamed
      ? graph.nodes.map((n) =>
          n.config['variable'] === name ? { ...n, config: { ...n.config, variable: next.name } } : n,
        )
      : graph.nodes,
  });
}

/** Removes the declaration. Nodes that still reference it become validation errors. */
export function removeVariable(graph: Graph, name: string): Graph {
  return { ...graph, variables: graph.variables.filter((v) => v.name !== name) };
}

export function renameGraph(graph: Graph, name: string): Graph {
  return { ...graph, metadata: { ...graph.metadata, name } };
}

function checkVariableDecl(decl: VariableDecl, others: readonly VariableDecl[]): string | null {
  if (!VARIABLE_NAME_PATTERN.test(decl.name)) {
    return `Invalid variable name "${decl.name}" (letters, digits and _; must not start with a digit)`;
  }
  if (others.some((v) => v.name === decl.name)) return `Variable "${decl.name}" already exists`;
  if (!isValue(decl.initial) || typeOfValue(decl.initial) !== decl.type) {
    return `Initial value of "${decl.name}" must be a ${decl.type}`;
  }
  return null;
}

// ------------------------------------------------------------------ helpers

function mapNode(graph: Graph, id: string, f: (n: NodeInstance) => NodeInstance): Graph {
  let changed = false;
  const nodes = graph.nodes.map((n) => {
    if (n.id !== id) return n;
    const m = f(n);
    if (m !== n) changed = true;
    return m;
  });
  return changed ? { ...graph, nodes } : graph;
}

function sanitizePosition(p: Position): Position {
  const fix = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
  return { x: fix(p.x), y: fix(p.y) };
}
