import { describe, expect, it } from 'vitest';
import { connect, runGraph, validateGraph, type Graph, type PortRef } from '../../src/core';
import { GraphBuilder, countingLoop, snapshot, texts, unwrap } from './helpers';

const ref = (node: string, port: string): PortRef => ({ node, port });

function rejected(g: Graph, from: PortRef, to: PortRef) {
  const before = snapshot(g);
  const r = connect(g, from, to);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(typeof r.error).toBe('string');
  expect(g).toEqual(before);
}

describe('valid connections', () => {
  it('connects exec output to exec input with kind exec', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print();
    const r = unwrap(connect(b.graph, ref(e, 'next'), ref(p, 'in')));
    expect(r.graph.edges).toEqual([{ id: r.edgeId, kind: 'exec', from: ref(e, 'next'), to: ref(p, 'in') }]);
    expect(r.replaced).toEqual([]);
  });

  it('connects a data output to a same-typed data input with kind data', () => {
    const b = new GraphBuilder();
    const n = b.num(1);
    const a = b.arith('add');
    const r = unwrap(connect(b.graph, ref(n, 'out'), ref(a, 'a')));
    expect(r.graph.edges).toEqual([{ id: r.edgeId, kind: 'data', from: ref(n, 'out'), to: ref(a, 'a') }]);
  });

  it('any-typed input accepts number, string and boolean', () => {
    const b = new GraphBuilder();
    const p = b.print();
    for (const src of [b.num(1), b.str('s'), b.compare('lt')]) {
      expect(connect(b.graph, ref(src, 'out'), ref(p, 'value')).ok).toBe(true);
    }
  });

  it('boolean output feeds branch condition; variable-typed ports follow the variable type', () => {
    const b = new GraphBuilder();
    b.variable('flag', 'boolean', false).variable('n', 'number', 0);
    // NB: create nodes before reading b.graph (argument evaluation order).
    const br = b.branch();
    const cmp = b.compare('eq');
    const getFlag = b.get('flag');
    const setN = b.set('n');
    const three = b.num(3);
    const threeStr = b.str('3');
    const getN = b.get('n');
    const add = b.arith('add');
    const g = b.graph;
    expect(connect(g, ref(cmp, 'out'), ref(br, 'condition')).ok).toBe(true);
    expect(connect(g, ref(getFlag, 'out'), ref(br, 'condition')).ok).toBe(true);
    expect(connect(g, ref(three, 'out'), ref(setN, 'value')).ok).toBe(true);
    expect(connect(g, ref(threeStr, 'out'), ref(setN, 'value')).ok).toBe(false);
    expect(connect(g, ref(getN, 'out'), ref(add, 'a')).ok).toBe(true);
    expect(connect(g, ref(getFlag, 'out'), ref(add, 'a')).ok).toBe(false);
  });

  it('a pure output may fan out to several inputs', () => {
    const b = new GraphBuilder();
    const n = b.num(2);
    const a = b.arith('mul');
    b.data(n, a, 'a');
    b.data(n, a, 'b');
    expect(b.graph.edges).toHaveLength(2);
  });
});

describe('rejected connections', () => {
  it('exec → data and data → exec', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print();
    const n = b.num(1);
    rejected(b.graph, ref(e, 'next'), ref(p, 'value'));
    rejected(b.graph, ref(n, 'out'), ref(p, 'in'));
  });

  it('type mismatches: number → boolean, string → number, boolean → number', () => {
    const b = new GraphBuilder();
    const br = b.branch();
    const a = b.arith('add');
    const one = b.num(1);
    const oneStr = b.str('1');
    const cmp = b.compare('eq');
    rejected(b.graph, ref(one, 'out'), ref(br, 'condition'));
    rejected(b.graph, ref(oneStr, 'out'), ref(a, 'a'));
    rejected(b.graph, ref(cmp, 'out'), ref(a, 'b'));
    rejected(b.graph, ref(oneStr, 'out'), ref(br, 'condition'));
  });

  it('any-typed output (Get Variable of an unknown variable) cannot feed a concrete input', () => {
    const b = new GraphBuilder();
    const g = b.get('doesNotExist');
    const add = b.arith('add');
    const br = b.branch();
    rejected(b.graph, ref(g, 'out'), ref(add, 'a'));
    rejected(b.graph, ref(g, 'out'), ref(br, 'condition'));
    // ...but it may feed an any-typed input
    const p = b.print();
    expect(connect(b.graph, ref(g, 'out'), ref(p, 'value')).ok).toBe(true);
  });

  it('input → input and output → output', () => {
    const b = new GraphBuilder();
    const p1 = b.print();
    const p2 = b.print();
    const n1 = b.num(1);
    const n2 = b.num(2);
    const a = b.arith('add');
    rejected(b.graph, ref(p1, 'in'), ref(p2, 'in'));
    rejected(b.graph, ref(a, 'a'), ref(p1, 'value'));
    rejected(b.graph, ref(n1, 'out'), ref(n2, 'out'));
    rejected(b.graph, ref(p1, 'next'), ref(p2, 'next'));
  });

  it('unknown ports and unknown nodes', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print();
    rejected(b.graph, ref(e, 'bogus'), ref(p, 'in'));
    rejected(b.graph, ref(e, 'next'), ref(p, 'bogus'));
    rejected(b.graph, ref('nope', 'next'), ref(p, 'in'));
    rejected(b.graph, ref(e, 'next'), ref('nope', 'in'));
  });

  it('data self-loop', () => {
    const b = new GraphBuilder();
    const a = b.arith('add');
    rejected(b.graph, ref(a, 'out'), ref(a, 'a'));
  });

  it('indirect data cycles', () => {
    const b = new GraphBuilder();
    const a1 = b.arith('add');
    const a2 = b.arith('add');
    const a3 = b.arith('add');
    b.data(a1, a2, 'a');
    b.data(a2, a3, 'a');
    rejected(b.graph, ref(a2, 'out'), ref(a1, 'b'));
    rejected(b.graph, ref(a3, 'out'), ref(a1, 'a'));
  });
});

describe('exec cycles', () => {
  it('are allowed and produce valid, runnable loops', () => {
    const g = countingLoop(3);
    expect(validateGraph(g).valid).toBe(true);
    expect(texts(runGraph(g))).toEqual(['0', '1', '2']);
  });

  it('exec edge back into an earlier node is accepted', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p1 = b.print(b.num(1));
    const p2 = b.print(b.num(2));
    b.chain(e, p1, p2);
    expect(connect(b.graph, ref(p2, 'next'), ref(p1, 'in')).ok).toBe(true);
  });
});

describe('replacement semantics', () => {
  it('a second edge into a data input replaces the first', () => {
    const b = new GraphBuilder();
    const n1 = b.num(1);
    const n2 = b.num(2);
    const p = b.print();
    const first = b.data(n1, p, 'value');
    const r = unwrap(connect(b.graph, ref(n2, 'out'), ref(p, 'value')));
    expect(r.replaced).toEqual([first]);
    const into = r.graph.edges.filter((e) => e.to.node === p && e.to.port === 'value');
    expect(into).toHaveLength(1);
    expect(into[0]!.from).toEqual(ref(n2, 'out'));
    expect(r.graph.edges.some((e) => e.id === first)).toBe(false);
  });

  it('a second edge out of an exec output replaces the first', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p1 = b.print();
    const p2 = b.print();
    const first = b.exec(e, p1);
    const r = unwrap(connect(b.graph, ref(e, 'next'), ref(p2, 'in')));
    expect(r.replaced).toEqual([first]);
    const out = r.graph.edges.filter((x) => x.from.node === e && x.from.port === 'next');
    expect(out).toHaveLength(1);
    expect(out[0]!.to).toEqual(ref(p2, 'in'));
  });

  it('an exec input accepts many incoming edges', () => {
    const b = new GraphBuilder();
    const p1 = b.print();
    const p2 = b.print();
    const target = b.print();
    b.exec(p1, target);
    const r = unwrap(connect(b.graph, ref(p2, 'next'), ref(target, 'in')));
    expect(r.replaced).toEqual([]);
    expect(r.graph.edges.filter((x) => x.to.node === target)).toHaveLength(2);
  });

  it('a data output may feed many inputs without replacement', () => {
    const b = new GraphBuilder();
    const n = b.num(1);
    const p1 = b.print();
    b.data(n, p1, 'value');
    const p2 = b.print();
    const r = unwrap(connect(b.graph, ref(n, 'out'), ref(p2, 'value')));
    expect(r.replaced).toEqual([]);
  });

  it('connecting an identical edge twice is a no-op', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print();
    const n = b.num(1);
    const ex = b.exec(e, p);
    const d = b.data(n, p, 'value');
    const g = b.graph;
    const r1 = unwrap(connect(g, ref(e, 'next'), ref(p, 'in')));
    expect(r1.graph).toEqual(g);
    expect(r1.edgeId).toBe(ex);
    expect(r1.replaced).toEqual([]);
    const r2 = unwrap(connect(g, ref(n, 'out'), ref(p, 'value')));
    expect(r2.graph).toEqual(g);
    expect(r2.edgeId).toBe(d);
    expect(r2.replaced).toEqual([]);
  });
});
