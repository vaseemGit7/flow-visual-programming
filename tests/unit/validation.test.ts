import { describe, expect, it } from 'vitest';
import {
  createGraph,
  updateVariable,
  validateGraph,
  type Diagnostic,
  type Edge,
  type Graph,
  type NodeInstance,
  type VariableDecl,
} from '../../src/core';
import { GraphBuilder, codes, unwrap } from './helpers';

const P = { x: 0, y: 0 };
const node = (id: string, type: string, config: Record<string, string | number | boolean> = {}): NodeInstance => ({
  id,
  type,
  position: P,
  config,
});
const exec = (id: string, from: string, fromPort: string, to: string, toPort = 'in'): Edge => ({
  id,
  kind: 'exec',
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});
const data = (id: string, from: string, to: string, toPort: string, fromPort = 'out'): Edge => ({
  id,
  kind: 'data',
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});
const graph = (nodes: NodeInstance[], edges: Edge[] = [], variables: VariableDecl[] = []): Graph => ({
  schemaVersion: 1,
  metadata: { name: 'literal' },
  nodes,
  edges,
  variables,
});

/** entry → print(number 1) — a valid baseline. */
const baseNodes = () => [node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'value.number', { value: 1 })];
const baseEdges = () => [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'value')];

const errorsOf = (g: Graph) => validateGraph(g).diagnostics.filter((d) => d.severity === 'error');
const warningsOf = (g: Graph) => validateGraph(g).diagnostics.filter((d) => d.severity === 'warning');
const find = (ds: readonly Diagnostic[], code: string) => ds.filter((d) => d.code === code);

function expectError(g: Graph, code: string, extra?: Partial<Diagnostic>) {
  const r = validateGraph(g);
  expect(r.valid).toBe(false);
  const hits = find(r.diagnostics, code).filter((d) => d.severity === 'error');
  expect(hits.length, `expected ${code} in ${JSON.stringify(r.diagnostics)}`).toBeGreaterThan(0);
  if (extra) expect(hits).toContainEqual(expect.objectContaining(extra));
  for (const d of r.diagnostics) expect(typeof d.message).toBe('string');
}

describe('validateGraph — baseline', () => {
  it('the baseline literal graph is valid with no diagnostics', () => {
    const r = validateGraph(graph(baseNodes(), baseEdges()));
    expect(r).toEqual({ valid: true, diagnostics: [] });
  });

  it('a graph built through the ops is valid', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    b.chain(e, b.print(b.str('hi')));
    expect(validateGraph(b.graph).valid).toBe(true);
  });

  it('diagnostics are deterministic', () => {
    const g = graph(
      [node('n1', 'flow.entry'), node('n1', 'io.print'), node('n9', 'weird.type'), node('n4', 'math.arithmetic', { op: 'pow' })],
      [exec('e1', 'n1', 'next', 'zz'), exec('e1', 'n1', 'next', 'n9')],
    );
    expect(validateGraph(g)).toEqual(validateGraph(g));
    expect(validateGraph(structuredClone(g))).toEqual(validateGraph(g));
  });

  it('does not mutate its input', () => {
    const g = graph(baseNodes(), baseEdges());
    const before = structuredClone(g);
    validateGraph(g);
    expect(g).toEqual(before);
  });
});

describe('validateGraph — error codes', () => {
  it('DUPLICATE_NODE_ID', () => {
    expectError(graph([...baseNodes(), node('n3', 'value.number', { value: 2 })], baseEdges()), 'DUPLICATE_NODE_ID');
  });

  it('DUPLICATE_EDGE_ID', () => {
    const nodes = [...baseNodes(), node('n4', 'io.print'), node('n5', 'value.number', { value: 2 })];
    const edges = [...baseEdges(), exec('e1', 'n2', 'next', 'n4'), data('e3', 'n5', 'n4', 'value')];
    expectError(graph(nodes, edges), 'DUPLICATE_EDGE_ID');
  });

  it('DUPLICATE_VARIABLE', () => {
    expectError(
      graph(baseNodes(), baseEdges(), [
        { name: 'x', type: 'number', initial: 0 },
        { name: 'x', type: 'number', initial: 1 },
      ]),
      'DUPLICATE_VARIABLE',
    );
  });

  it('INVALID_VARIABLE: bad name', () => {
    expectError(graph(baseNodes(), baseEdges(), [{ name: '1x', type: 'number', initial: 0 }]), 'INVALID_VARIABLE');
  });

  it('INVALID_VARIABLE: initial of the wrong type', () => {
    expectError(graph(baseNodes(), baseEdges(), [{ name: 'x', type: 'number', initial: 'zero' }]), 'INVALID_VARIABLE');
    expectError(graph(baseNodes(), baseEdges(), [{ name: 'b', type: 'boolean', initial: 1 }]), 'INVALID_VARIABLE');
  });

  it('UNKNOWN_NODE_TYPE', () => {
    expectError(graph([...baseNodes(), node('n4', 'mystery.node')], baseEdges()), 'UNKNOWN_NODE_TYPE', { nodeId: 'n4' });
  });

  it('NO_ENTRY (empty graph and graph without entry)', () => {
    expectError(createGraph(), 'NO_ENTRY');
    expectError(graph([node('n2', 'io.print'), node('n3', 'value.number', { value: 1 })], [data('e2', 'n3', 'n2', 'value')]), 'NO_ENTRY');
  });

  it('MULTIPLE_ENTRIES', () => {
    expectError(graph([...baseNodes(), node('n4', 'flow.entry')], baseEdges()), 'MULTIPLE_ENTRIES');
  });

  it('INVALID_CONFIG: unknown arithmetic op', () => {
    const nodes = [...baseNodes(), node('n4', 'math.arithmetic', { op: 'pow' })];
    const edges = [
      exec('e1', 'n1', 'next', 'n2'),
      data('e2', 'n4', 'n2', 'value'),
      data('e3', 'n3', 'n4', 'a'),
      data('e4', 'n3', 'n4', 'b'),
    ];
    expectError(graph(nodes, edges), 'INVALID_CONFIG', { nodeId: 'n4' });
  });

  it('INVALID_CONFIG: unknown compare op', () => {
    const nodes = [...baseNodes(), node('n4', 'logic.compare', { op: 'approx' })];
    const edges = [
      exec('e1', 'n1', 'next', 'n2'),
      data('e2', 'n4', 'n2', 'value'),
      data('e3', 'n3', 'n4', 'a'),
      data('e4', 'n3', 'n4', 'b'),
    ];
    expectError(graph(nodes, edges), 'INVALID_CONFIG', { nodeId: 'n4' });
  });

  it('INVALID_CONFIG: Set Variable with no variable selected / unknown variable', () => {
    for (const variable of ['', 'ghost']) {
      const nodes = [...baseNodes(), node('n4', 'var.set', { variable })];
      const edges = [...baseEdges(), exec('e3', 'n2', 'next', 'n4'), data('e4', 'n3', 'n4', 'value')];
      expectError(graph(nodes, edges), 'INVALID_CONFIG', { nodeId: 'n4' });
    }
  });

  it('INVALID_CONFIG: Get Variable with unknown variable', () => {
    const nodes = [node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'var.get', { variable: 'ghost' })];
    expectError(graph(nodes, baseEdges()), 'INVALID_CONFIG', { nodeId: 'n3' });
  });

  it('INVALID_CONFIG: non-finite number constant', () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      const nodes = [node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'value.number', { value })];
      expectError(graph(nodes, baseEdges()), 'INVALID_CONFIG', { nodeId: 'n3' });
    }
  });

  it('DANGLING_EDGE', () => {
    expectError(graph(baseNodes(), [...baseEdges(), exec('e3', 'n2', 'next', 'ghost')]), 'DANGLING_EDGE', { edgeId: 'e3' });
    expectError(graph(baseNodes(), [...baseEdges(), data('e3', 'ghost', 'n2', 'value')]), 'DANGLING_EDGE', { edgeId: 'e3' });
  });

  it('UNKNOWN_PORT', () => {
    const nodes = [...baseNodes(), node('n4', 'io.print')];
    expectError(graph(nodes, [...baseEdges(), exec('e3', 'n2', 'bogus', 'n4')]), 'UNKNOWN_PORT', { edgeId: 'e3' });
    expectError(graph(baseNodes(), [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'nope')]), 'UNKNOWN_PORT', {
      edgeId: 'e2',
    });
  });

  it('UNKNOWN_PORT: edge drawn from an input port', () => {
    const nodes = [...baseNodes(), node('n4', 'io.print')];
    expectError(graph(nodes, [...baseEdges(), exec('e3', 'n2', 'in', 'n4')]), 'UNKNOWN_PORT', { edgeId: 'e3' });
  });

  it('EDGE_KIND_MISMATCH: edge kind does not match the port kinds', () => {
    const asData: Edge = { ...exec('e1', 'n1', 'next', 'n2'), kind: 'data' };
    expectError(graph(baseNodes(), [asData, data('e2', 'n3', 'n2', 'value')]), 'EDGE_KIND_MISMATCH', { edgeId: 'e1' });
    const asExec: Edge = { ...data('e2', 'n3', 'n2', 'value'), kind: 'exec' };
    expectError(graph(baseNodes(), [exec('e1', 'n1', 'next', 'n2'), asExec]), 'EDGE_KIND_MISMATCH', { edgeId: 'e2' });
  });

  it('EDGE_KIND_MISMATCH: exec port wired to data port', () => {
    const e: Edge = { id: 'e2', kind: 'data', from: { node: 'n3', port: 'out' }, to: { node: 'n2', port: 'in' } };
    expectError(graph(baseNodes(), [exec('e1', 'n1', 'next', 'n2'), e]), 'EDGE_KIND_MISMATCH', { edgeId: 'e2' });
  });

  it('TYPE_MISMATCH: number into boolean input', () => {
    const nodes = [node('n1', 'flow.entry'), node('n2', 'flow.branch'), node('n3', 'value.number', { value: 1 })];
    const edges = [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'condition')];
    expectError(graph(nodes, edges), 'TYPE_MISMATCH', { edgeId: 'e2' });
  });

  it('TYPE_MISMATCH: string into number input', () => {
    const nodes = [...baseNodes(), node('n4', 'math.arithmetic', { op: 'add' }), node('n5', 'value.string', { value: 'x' })];
    const edges = [
      exec('e1', 'n1', 'next', 'n2'),
      data('e2', 'n4', 'n2', 'value'),
      data('e3', 'n5', 'n4', 'a'),
      data('e4', 'n3', 'n4', 'b'),
    ];
    expectError(graph(nodes, edges), 'TYPE_MISMATCH', { edgeId: 'e3' });
  });

  it('TYPE_MISMATCH: changing a variable type invalidates an existing edge', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    const e = b.entry();
    const s = b.set('x', b.num(5));
    b.chain(e, s);
    expect(validateGraph(b.graph).valid).toBe(true);
    const g2 = unwrap(updateVariable(b.graph, 'x', { type: 'string' }));
    expectError(g2, 'TYPE_MISMATCH');
  });

  it('TYPE_MISMATCH: Get Variable output type changes with the variable type', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    const e = b.entry();
    const p = b.print(b.arith('add', b.get('x'), b.num(1)));
    b.chain(e, p);
    expect(validateGraph(b.graph).valid).toBe(true);
    expectError(unwrap(updateVariable(b.graph, 'x', { type: 'boolean' })), 'TYPE_MISMATCH');
  });

  it('MULTIPLE_INPUT_EDGES', () => {
    const nodes = [...baseNodes(), node('n4', 'value.number', { value: 2 })];
    expectError(graph(nodes, [...baseEdges(), data('e3', 'n4', 'n2', 'value')]), 'MULTIPLE_INPUT_EDGES', { nodeId: 'n2' });
  });

  it('MULTIPLE_EXEC_EDGES', () => {
    const nodes = [...baseNodes(), node('n4', 'io.print')];
    const edges = [...baseEdges(), exec('e3', 'n1', 'next', 'n4'), data('e4', 'n3', 'n4', 'value')];
    expectError(graph(nodes, edges), 'MULTIPLE_EXEC_EDGES', { nodeId: 'n1' });
  });

  it('DATA_CYCLE: self loop and indirect cycle', () => {
    const self = graph(
      [...baseNodes(), node('n4', 'math.arithmetic', { op: 'add' })],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n4', 'n2', 'value'), data('e3', 'n4', 'n4', 'a'), data('e4', 'n3', 'n4', 'b')],
    );
    expectError(self, 'DATA_CYCLE');
    const indirect = graph(
      [...baseNodes(), node('n4', 'math.arithmetic', { op: 'add' }), node('n5', 'math.arithmetic', { op: 'add' })],
      [
        exec('e1', 'n1', 'next', 'n2'),
        data('e2', 'n4', 'n2', 'value'),
        data('e3', 'n5', 'n4', 'a'),
        data('e4', 'n4', 'n5', 'a'),
        data('e5', 'n3', 'n4', 'b'),
        data('e6', 'n3', 'n5', 'b'),
      ],
    );
    expectError(indirect, 'DATA_CYCLE');
  });

  it('exec cycles are not errors', () => {
    const g = graph(
      [...baseNodes(), node('n4', 'io.print')],
      [...baseEdges(), exec('e3', 'n2', 'next', 'n4'), exec('e4', 'n4', 'next', 'n2'), data('e5', 'n3', 'n4', 'value')],
    );
    expect(validateGraph(g).valid).toBe(true);
  });
});

describe('validateGraph — liveness, MISSING_INPUT and UNREACHABLE', () => {
  it('MISSING_INPUT is an error on a live exec node', () => {
    const g = graph([node('n1', 'flow.entry'), node('n2', 'io.print')], [exec('e1', 'n1', 'next', 'n2')]);
    expectError(g, 'MISSING_INPUT', { nodeId: 'n2' });
  });

  it('MISSING_INPUT is an error on a live pure node feeding a live exec node', () => {
    const g = graph(
      [...baseNodes(), node('n4', 'math.arithmetic', { op: 'add' })],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n4', 'n2', 'value'), data('e3', 'n3', 'n4', 'a')],
    );
    expectError(g, 'MISSING_INPUT', { nodeId: 'n4' });
  });

  it('MISSING_INPUT is an error on a pure node feeding a live node transitively', () => {
    const g = graph(
      [
        ...baseNodes(),
        node('n4', 'math.arithmetic', { op: 'add' }),
        node('n5', 'math.arithmetic', { op: 'mul' }),
      ],
      [
        exec('e1', 'n1', 'next', 'n2'),
        data('e2', 'n4', 'n2', 'value'),
        data('e3', 'n5', 'n4', 'a'),
        data('e4', 'n3', 'n4', 'b'),
        data('e5', 'n3', 'n5', 'a'),
      ],
    );
    expectError(g, 'MISSING_INPUT', { nodeId: 'n5' });
  });

  it('MISSING_INPUT is a warning on an unreachable exec node, which is also UNREACHABLE', () => {
    const g = graph([...baseNodes(), node('n4', 'io.print')], baseEdges());
    const r = validateGraph(g);
    expect(r.valid).toBe(true);
    expect(errorsOf(g)).toEqual([]);
    const w = warningsOf(g);
    expect(w).toContainEqual(expect.objectContaining({ code: 'MISSING_INPUT', severity: 'warning', nodeId: 'n4' }));
    expect(w).toContainEqual(expect.objectContaining({ code: 'UNREACHABLE', severity: 'warning', nodeId: 'n4' }));
  });

  it('MISSING_INPUT is a warning on a dangling pure node that feeds nothing', () => {
    const g = graph([...baseNodes(), node('n4', 'math.arithmetic', { op: 'add' })], baseEdges());
    const r = validateGraph(g);
    expect(r.valid).toBe(true);
    const hits = find(r.diagnostics, 'MISSING_INPUT').filter((d) => d.nodeId === 'n4');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.severity).toBe('warning');
  });

  it('MISSING_INPUT is a warning on a pure node feeding only an unreachable node', () => {
    const g = graph(
      [...baseNodes(), node('n4', 'io.print'), node('n5', 'math.arithmetic', { op: 'add' })],
      [...baseEdges(), data('e3', 'n5', 'n4', 'value')],
    );
    const r = validateGraph(g);
    expect(r.valid).toBe(true);
    expect(find(r.diagnostics, 'MISSING_INPUT').filter((d) => d.nodeId === 'n5').every((d) => d.severity === 'warning')).toBe(true);
    expect(find(r.diagnostics, 'MISSING_INPUT').some((d) => d.nodeId === 'n5')).toBe(true);
  });

  it('UNREACHABLE warning alone does not make the graph invalid', () => {
    const g = graph(
      [...baseNodes(), node('n4', 'io.print')],
      [...baseEdges(), data('e3', 'n3', 'n4', 'value')],
    );
    const r = validateGraph(g);
    expect(r.valid).toBe(true);
    expect(r.diagnostics).toEqual([expect.objectContaining({ code: 'UNREACHABLE', severity: 'warning', nodeId: 'n4' })]);
  });

  it('an unconnected branch exec output is not a diagnostic', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const br = b.branch(b.compare('lt', b.num(1), b.num(2)));
    b.exec(e, br);
    b.exec(br, b.print(b.str('yes')), 'true');
    expect(validateGraph(b.graph)).toEqual({ valid: true, diagnostics: [] });
  });

  it('an empty graph has NO_ENTRY and nothing else of severity error besides it', () => {
    expect(codes(errorsOf(createGraph()))).toEqual(['NO_ENTRY']);
  });
});
