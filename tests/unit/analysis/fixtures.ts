/** Object-literal graph constructors and a malformed-graph arbitrary for analysis tests. */
import * as fc from 'fast-check';
import type { Diagnostic, Edge, Graph, NodeInstance, VariableDecl } from '../../../src/core';

const P = { x: 0, y: 0 };
export const node = (id: string, type: string, config: Record<string, string | number | boolean> = {}): NodeInstance => ({
  id,
  type,
  position: P,
  config,
});
export const exec = (id: string, from: string, fromPort: string, to: string, toPort = 'in'): Edge => ({
  id,
  kind: 'exec',
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});
export const data = (id: string, from: string, to: string, toPort: string, fromPort = 'out'): Edge => ({
  id,
  kind: 'data',
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});
export const graph = (nodes: NodeInstance[], edges: Edge[] = [], variables: VariableDecl[] = []): Graph => ({
  schemaVersion: 1,
  metadata: { name: 'analysis' },
  nodes,
  edges,
  variables,
});

/** The historical (pre-structured) view of a diagnostic. */
export const legacyView = (d: Diagnostic) => {
  const v: Record<string, string> = { severity: d.severity, code: d.code, message: d.message };
  if (d.nodeId !== undefined) v['nodeId'] = d.nodeId;
  if (d.edgeId !== undefined) v['edgeId'] = d.edgeId;
  return v;
};

// ---- arbitrary of small, frequently malformed graphs
const NODE_IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const EDGE_IDS = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
const TYPES = [
  'flow.entry',
  'flow.entry',
  'flow.branch',
  'value.number',
  'value.string',
  'math.arithmetic',
  'logic.compare',
  'var.set',
  'var.get',
  'io.print',
  'io.print',
  'bogus.type',
];
const PORTS = ['in', 'next', 'out', 'a', 'b', 'value', 'condition', 'true', 'false', 'nope'];

const configArb = fc.record(
  {
    value: fc.oneof(fc.integer({ min: -5, max: 5 }), fc.constant(Number.NaN), fc.string({ maxLength: 3 })),
    op: fc.constantFrom('add', 'sub', 'lt', 'eq', 'bogus'),
    variable: fc.constantFrom('', 'x', 'y', 'missing'),
  },
  { requiredKeys: [] },
);
const nodeArb = fc
  .record({ id: fc.constantFrom(...NODE_IDS), type: fc.constantFrom(...TYPES), config: configArb })
  .map(({ id, type, config }) => node(id, type, config));
const anyEdgeArb = fc
  .record({
    id: fc.constantFrom(...EDGE_IDS),
    kind: fc.constantFrom('exec' as const, 'data' as const),
    from: fc.constantFrom(...NODE_IDS, 'zz'),
    fromPort: fc.constantFrom(...PORTS),
    to: fc.constantFrom(...NODE_IDS, 'zz'),
    toPort: fc.constantFrom(...PORTS),
  })
  .map(
    ({ id, kind, from, fromPort, to, toPort }): Edge => ({
      id,
      kind,
      from: { node: from, port: fromPort },
      to: { node: to, port: toPort },
    }),
  );
/** Edges between plausible ports, so occupancy, typing, cycles and liveness are exercised. */
const plausibleEdgeArb = fc.oneof(
  fc
    .record({
      id: fc.constantFrom(...EDGE_IDS),
      from: fc.constantFrom(...NODE_IDS),
      fromPort: fc.constantFrom('next', 'true', 'false'),
      to: fc.constantFrom(...NODE_IDS),
    })
    .map(({ id, from, fromPort, to }) => exec(id, from, fromPort, to)),
  fc
    .record({
      id: fc.constantFrom(...EDGE_IDS),
      from: fc.constantFrom(...NODE_IDS),
      to: fc.constantFrom(...NODE_IDS),
      toPort: fc.constantFrom('a', 'b', 'value', 'condition'),
    })
    .map(({ id, from, to, toPort }) => data(id, from, to, toPort)),
);
const edgeArb = fc.oneof({ weight: 1, arbitrary: anyEdgeArb }, { weight: 3, arbitrary: plausibleEdgeArb });
const variableArb = fc
  .record({
    name: fc.constantFrom('x', 'y', 'x', '1bad', ''),
    type: fc.constantFrom('number' as const, 'string' as const, 'boolean' as const),
    initial: fc.oneof(fc.integer(), fc.string({ maxLength: 2 }), fc.boolean()),
  })
  .map((v): VariableDecl => v);

export const malformedGraphArb: fc.Arbitrary<Graph> = fc
  .record({
    nodes: fc.array(nodeArb, { maxLength: 9 }),
    edges: fc.array(edgeArb, { maxLength: 14 }),
    variables: fc.array(variableArb, { maxLength: 3 }),
  })
  // Mostly unique edge ids (so parallel edges are common), with "e1" kept as a deliberate duplicate.
  .map(({ nodes, edges, variables }) =>
    graph(nodes, edges.map((e, i) => (e.id === 'e1' ? e : { ...e, id: `u${i}` })), variables),
  );
