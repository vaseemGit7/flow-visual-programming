import { describe, expect, it } from 'vitest';
import {
  addNode,
  addVariable,
  connect,
  createGraph,
  moveNode,
  removeNode,
  removeVariable,
  renameGraph,
  SCHEMA_VERSION,
  updateNodeConfig,
  updateVariable,
  validateGraph,
  type Graph,
} from '../../src/core';
import { GraphBuilder, codes, snapshot, unwrap } from './helpers';

const suffix = (id: string) => Number(/(\d+)$/.exec(id)![1]);

describe('graph creation', () => {
  it('createGraph returns an empty graph at the current schema version', () => {
    const g = createGraph('My program');
    expect(g.schemaVersion).toBe(SCHEMA_VERSION);
    expect(g.metadata.name).toBe('My program');
    expect(g.nodes).toEqual([]);
    expect(g.edges).toEqual([]);
    expect(g.variables).toEqual([]);
  });

  it('renameGraph changes only the name and leaves the input intact', () => {
    const g = createGraph('a');
    const before = snapshot(g);
    const g2 = renameGraph(g, 'b');
    expect(g2.metadata.name).toBe('b');
    expect(g).toEqual(before);
  });
});

describe('addNode', () => {
  it('adds a node with the given type, position and default config', () => {
    const g = createGraph();
    const before = snapshot(g);
    const r = unwrap(addNode(g, 'math.arithmetic', { x: 5, y: 7 }));
    expect(r.graph.nodes).toHaveLength(1);
    const n = r.graph.nodes[0]!;
    expect(n.id).toBe(r.nodeId);
    expect(n.type).toBe('math.arithmetic');
    expect(n.position).toEqual({ x: 5, y: 7 });
    expect(typeof n.config).toBe('object');
    expect(g).toEqual(before); // immutability
  });

  it('accepts an explicit config', () => {
    const r = unwrap(addNode(createGraph(), 'value.number', { x: 0, y: 0 }, undefined, { value: 42 }));
    expect(r.graph.nodes[0]!.config.value).toBe(42);
  });

  it('rejects an unknown node type', () => {
    const r = addNode(createGraph(), 'no.such.type', { x: 0, y: 0 });
    expect(r.ok).toBe(false);
  });

  it('assigns ids n<k> with k = max existing numeric suffix + 1', () => {
    const b = new GraphBuilder();
    const a = b.entry();
    const c = b.print();
    const d = b.print();
    for (const id of [a, c, d]) expect(id).toMatch(/^n\d+$/);
    expect(suffix(c)).toBe(suffix(a) + 1);
    expect(suffix(d)).toBe(suffix(c) + 1);
    // removing a middle node must not cause the next id to collide or go backwards
    b.graph = removeNode(b.graph, c);
    const e = b.print();
    expect(suffix(e)).toBe(suffix(d) + 1);
    expect(new Set(b.graph.nodes.map((n) => n.id)).size).toBe(b.graph.nodes.length);
  });

  it('edge ids are e<k> and also increase', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p1 = b.print();
    const p2 = b.print();
    const e1 = b.exec(e, p1);
    const e2 = b.exec(p1, p2);
    expect(e1).toMatch(/^e\d+$/);
    expect(suffix(e2)).toBe(suffix(e1) + 1);
  });

  it('the same edit sequence produces the same graph (deterministic ids)', () => {
    const build = () => {
      const b = new GraphBuilder('det');
      b.variable('x', 'number', 1);
      const e = b.entry();
      const s = b.set('x', b.arith('add', b.get('x'), b.num(2)));
      const p = b.print(b.get('x'));
      b.chain(e, s, p);
      return b.graph;
    };
    expect(build()).toEqual(build());
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
  });
});

describe('moveNode / updateNodeConfig / removeNode', () => {
  it('moveNode changes only the position', () => {
    const b = new GraphBuilder();
    const n = b.num(3);
    const g = b.graph;
    const before = snapshot(g);
    const g2 = moveNode(g, n, { x: 100, y: -20 });
    expect(g2.nodes.find((x) => x.id === n)!.position).toEqual({ x: 100, y: -20 });
    expect(g2.nodes.find((x) => x.id === n)!.config).toEqual(g.nodes.find((x) => x.id === n)!.config);
    expect(g).toEqual(before);
  });

  it('updateNodeConfig merges the patch into the config', () => {
    const b = new GraphBuilder();
    const n = b.arith('add');
    const g = b.graph;
    const before = snapshot(g);
    const g2 = updateNodeConfig(g, n, { op: 'mul' });
    expect(g2.nodes.find((x) => x.id === n)!.config.op).toBe('mul');
    expect(g).toEqual(before);
    expect(g.nodes.find((x) => x.id === n)!.config.op).toBe('add');
  });

  it('removeNode removes the node and every edge attached to it', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const n1 = b.num(1);
    const n2 = b.num(2);
    const add = b.arith('add', n1, n2);
    const p = b.print(add);
    const p2 = b.print(n1);
    b.chain(e, p, p2);
    const g = b.graph;
    const before = snapshot(g);
    const g2 = removeNode(g, p);
    expect(g2.nodes.map((n) => n.id)).not.toContain(p);
    for (const edge of g2.edges) {
      expect(edge.from.node).not.toBe(p);
      expect(edge.to.node).not.toBe(p);
    }
    // unrelated edges survive: n1 -> add.a, n2 -> add.b, n1 -> p2.value
    expect(g2.edges).toHaveLength(3);
    expect(g).toEqual(before);
  });
});

describe('variables', () => {
  it('addVariable adds a declaration and leaves the input intact', () => {
    const g = createGraph();
    const before = snapshot(g);
    const g2 = unwrap(addVariable(g, { name: 'count', type: 'number', initial: 3 }));
    expect(g2.variables).toEqual([{ name: 'count', type: 'number', initial: 3 }]);
    expect(g).toEqual(before);
  });

  it.each(['', '1abc', 'a-b', 'a b', 'ä', 'x.y'])('rejects invalid variable name %j', (name) => {
    expect(addVariable(createGraph(), { name, type: 'number', initial: 0 }).ok).toBe(false);
  });

  it.each(['_', 'a', 'A1', '_x_9', 'camelCase'])('accepts valid variable name %j', (name) => {
    expect(addVariable(createGraph(), { name, type: 'number', initial: 0 }).ok).toBe(true);
  });

  it('rejects duplicate variable names', () => {
    const g = unwrap(addVariable(createGraph(), { name: 'x', type: 'number', initial: 0 }));
    expect(addVariable(g, { name: 'x', type: 'string', initial: '' }).ok).toBe(false);
  });

  it.each([
    ['number', 'zero'],
    ['number', true],
    ['string', 5],
    ['boolean', 'true'],
    ['boolean', 0],
  ] as const)('rejects initial value of the wrong type (%s, %j)', (type, initial) => {
    expect(addVariable(createGraph(), { name: 'v', type, initial }).ok).toBe(false);
  });

  it('rejects a non-finite numeric initial value', () => {
    expect(addVariable(createGraph(), { name: 'v', type: 'number', initial: NaN }).ok).toBe(false);
    expect(addVariable(createGraph(), { name: 'v', type: 'number', initial: Infinity }).ok).toBe(false);
  });

  it('rename updates every node that references the variable', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    b.variable('y', 'number', 0);
    const e = b.entry();
    const s = b.set('x', b.num(1));
    const gx = b.get('x');
    const gy = b.get('y');
    const p = b.print(gx);
    b.chain(e, s, p);
    const g = b.graph;
    const before = snapshot(g);
    const g2 = unwrap(updateVariable(g, 'x', { name: 'renamed' }));
    expect(g2.variables.map((v) => v.name)).toEqual(['renamed', 'y']);
    expect(g2.nodes.find((n) => n.id === s)!.config.variable).toBe('renamed');
    expect(g2.nodes.find((n) => n.id === gx)!.config.variable).toBe('renamed');
    expect(g2.nodes.find((n) => n.id === gy)!.config.variable).toBe('y');
    expect(validateGraph(g2).valid).toBe(true);
    expect(g).toEqual(before);
  });

  it('rename to an invalid or already-used name is rejected', () => {
    let g: Graph = unwrap(addVariable(createGraph(), { name: 'x', type: 'number', initial: 0 }));
    g = unwrap(addVariable(g, { name: 'y', type: 'number', initial: 0 }));
    expect(updateVariable(g, 'x', { name: 'y' }).ok).toBe(false);
    expect(updateVariable(g, 'x', { name: '9bad' }).ok).toBe(false);
  });

  it('updating an unknown variable is rejected', () => {
    expect(updateVariable(createGraph(), 'nope', { initial: 1 }).ok).toBe(false);
  });

  it('changing the initial value works and wrong-typed initial is rejected', () => {
    const g = unwrap(addVariable(createGraph(), { name: 'x', type: 'number', initial: 0 }));
    expect(unwrap(updateVariable(g, 'x', { initial: 9 })).variables[0]!.initial).toBe(9);
    expect(updateVariable(g, 'x', { initial: 'nine' }).ok).toBe(false);
  });

  it('type change leaves an initial value of the new type', () => {
    const g = unwrap(addVariable(createGraph(), { name: 'x', type: 'number', initial: 4 }));
    for (const [type, js] of [
      ['string', 'string'],
      ['boolean', 'boolean'],
      ['number', 'number'],
    ] as const) {
      const g2 = unwrap(updateVariable(g, 'x', { type }));
      expect(g2.variables[0]!.type).toBe(type);
      expect(typeof g2.variables[0]!.initial).toBe(js);
    }
    const g3 = unwrap(updateVariable(g, 'x', { type: 'string', initial: 'hi' }));
    expect(g3.variables[0]).toEqual({ name: 'x', type: 'string', initial: 'hi' });
  });

  it('removeVariable removes the declaration; referencing nodes become validation errors', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    const e = b.entry();
    const p = b.print(b.get('x'));
    b.chain(e, p);
    expect(validateGraph(b.graph).valid).toBe(true);
    const before = snapshot(b.graph);
    const g2 = removeVariable(b.graph, 'x');
    expect(g2.variables).toEqual([]);
    expect(b.graph).toEqual(before);
    const v = validateGraph(g2);
    expect(v.valid).toBe(false);
    expect(codes(v.diagnostics)).toContain('INVALID_CONFIG');
  });

  it('connect does not mutate its input graph', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print();
    const before = snapshot(b.graph);
    const r = unwrap(connect(b.graph, { node: e, port: 'next' }, { node: p, port: 'in' }));
    expect(r.graph.edges).toHaveLength(1);
    expect(b.graph).toEqual(before);
  });
});
