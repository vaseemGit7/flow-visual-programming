/** Structured fields (primary, related, params, derived ids) for every diagnostic code. */
import { describe, expect, it } from 'vitest';
import { validateGraph, type Graph } from '../../../src/core';
import { MAX_CYCLE_RELATED } from '../../../src/core/analysis/passes/cycles';
import type { Diagnostic } from '../../../src/core/analysis';
import { data, exec, graph, node } from './fixtures';

const base = () => [node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'value.number', { value: 1 })];
const baseEdges = () => [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'value')];

function only(g: Graph, code: string): Diagnostic {
  const hits = validateGraph(g).diagnostics.filter((d) => d.code === code);
  expect(hits, JSON.stringify(validateGraph(g).diagnostics)).toHaveLength(1);
  return hits[0]!;
}

describe('structured diagnostics', () => {
  it('DUPLICATE_VARIABLE: primary/related variable', () => {
    const d = only(graph(base(), baseEdges(), [
      { name: 'x', type: 'number', initial: 0 },
      { name: 'x', type: 'number', initial: 1 },
    ]), 'DUPLICATE_VARIABLE');
    expect(d.primary).toEqual({ kind: 'variable', name: 'x' });
    expect(d.related).toEqual([{ location: { kind: 'variable', name: 'x' }, label: 'first declared here' }]);
    expect(d.params).toEqual({ name: 'x' });
    expect(d).not.toHaveProperty('nodeId');
    expect(d).not.toHaveProperty('edgeId');
  });

  it('INVALID_VARIABLE: name and initial-value variants', () => {
    const ds = validateGraph(graph(base(), baseEdges(), [{ name: '1x', type: 'number', initial: 'no' }])).diagnostics;
    expect(ds.map((d) => [d.code, d.params, d.primary])).toEqual([
      ['INVALID_VARIABLE', { name: '1x', problem: 'name' }, { kind: 'variable', name: '1x' }],
      ['INVALID_VARIABLE', { name: '1x', problem: 'initial', type: 'number' }, { kind: 'variable', name: '1x' }],
    ]);
  });

  it('DUPLICATE_NODE_ID: primary node, related first occurrence', () => {
    const d = only(graph([...base(), node('n2', 'io.print')], baseEdges()), 'DUPLICATE_NODE_ID');
    expect(d.primary).toEqual({ kind: 'node', nodeId: 'n2' });
    expect(d.related).toEqual([{ location: { kind: 'node', nodeId: 'n2' }, label: 'first use of this id' }]);
    expect(d.nodeId).toBe('n2');
  });

  it('UNKNOWN_NODE_TYPE', () => {
    const d = only(graph([...base(), node('n9', 'nope')], baseEdges()), 'UNKNOWN_NODE_TYPE');
    expect(d).toMatchObject({ primary: { kind: 'node', nodeId: 'n9' }, params: { nodeId: 'n9', type: 'nope' }, nodeId: 'n9' });
  });

  it('NO_ENTRY: graph location, no ids', () => {
    const d = only(graph([node('n2', 'io.print')]), 'NO_ENTRY');
    expect(d.primary).toEqual({ kind: 'graph' });
    expect(d.related).toEqual([]);
    expect(d).not.toHaveProperty('nodeId');
  });

  it('MULTIPLE_ENTRIES: related is the first entry', () => {
    const d = only(graph([...base(), node('n4', 'flow.entry')], baseEdges()), 'MULTIPLE_ENTRIES');
    expect(d.primary).toEqual({ kind: 'node', nodeId: 'n4' });
    expect(d.related).toEqual([{ location: { kind: 'node', nodeId: 'n1' }, label: 'first Program Entry' }]);
    expect(d.params).toEqual({ nodeId: 'n4', count: 2 });
  });

  it('INVALID_CONFIG: node primary, problem param', () => {
    const g = graph([node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'value.number', { value: Number.NaN })], baseEdges());
    const d = only(g, 'INVALID_CONFIG');
    expect(d.primary).toEqual({ kind: 'node', nodeId: 'n3' });
    expect(d.nodeId).toBe('n3');
    expect(d.params['title']).toBe('Number');
    expect(typeof d.params['problem']).toBe('string');
    expect(d.message).toBe(`Number: ${d.params['problem']}`);
  });

  it('DUPLICATE_EDGE_ID: edge primary and related', () => {
    const d = only(graph(base(), [...baseEdges(), exec('e1', 'n1', 'next', 'n2')]), 'DUPLICATE_EDGE_ID');
    expect(d.primary).toEqual({ kind: 'edge', edgeId: 'e1' });
    expect(d.related).toEqual([{ location: { kind: 'edge', edgeId: 'e1' }, label: 'first use of this id' }]);
    expect(d.edgeId).toBe('e1');
    expect(d).not.toHaveProperty('nodeId');
  });

  it('DANGLING_EDGE: related lists the missing endpoints', () => {
    const d = only(graph(base(), [...baseEdges(), exec('e9', 'ghost', 'next', 'n2')]), 'DANGLING_EDGE');
    expect(d.primary).toEqual({ kind: 'edge', edgeId: 'e9' });
    expect(d.related).toEqual([{ location: { kind: 'node', nodeId: 'ghost' }, label: 'source node does not exist' }]);
    expect(d.edgeId).toBe('e9');
  });

  it('UNKNOWN_PORT: primary is the missing port, both ids kept', () => {
    const d = only(graph(base(), [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'bogus')]), 'UNKNOWN_PORT');
    expect(d.primary).toEqual({ kind: 'port', nodeId: 'n2', port: 'bogus', direction: 'in' });
    expect(d.related).toEqual([{ location: { kind: 'edge', edgeId: 'e2' }, label: 'this edge' }]);
    expect(d).toMatchObject({ nodeId: 'n2', edgeId: 'e2' });
    const src = only(graph(base(), [exec('e1', 'n1', 'bad', 'n2'), data('e2', 'n3', 'n2', 'value')]), 'UNKNOWN_PORT');
    expect(src.primary).toEqual({ kind: 'port', nodeId: 'n1', port: 'bad', direction: 'out' });
    expect(src).toMatchObject({ nodeId: 'n1', edgeId: 'e1' });
  });

  it('EDGE_KIND_MISMATCH: edge primary, both ports related', () => {
    const d = only(graph(base(), [exec('e1', 'n1', 'next', 'n2'), { ...data('e2', 'n3', 'n2', 'value'), kind: 'exec' }]), 'EDGE_KIND_MISMATCH');
    expect(d.primary).toEqual({ kind: 'edge', edgeId: 'e2' });
    expect(d.related.map((r) => r.location)).toEqual([
      { kind: 'port', nodeId: 'n3', port: 'out', direction: 'out' },
      { kind: 'port', nodeId: 'n2', port: 'value', direction: 'in' },
    ]);
    expect(d.params).toEqual({ edgeId: 'e2', kind: 'exec', fromType: 'number', toType: 'any' });
  });

  it('TYPE_MISMATCH: input port primary, edge and source port related', () => {
    const g = graph(
      [...base(), node('n4', 'value.string', { value: 's' }), node('n5', 'math.arithmetic', { op: 'add' })],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n5', 'n2', 'value'), data('e3', 'n4', 'n5', 'a'), data('e4', 'n3', 'n5', 'b')],
    );
    const d = only(g, 'TYPE_MISMATCH');
    expect(d.primary).toEqual({ kind: 'port', nodeId: 'n5', port: 'a', direction: 'in' });
    expect(d.related).toEqual([
      { location: { kind: 'edge', edgeId: 'e3' }, label: 'this edge' },
      { location: { kind: 'port', nodeId: 'n4', port: 'out', direction: 'out' }, label: 'produces string' },
    ]);
    expect(d.params).toEqual({ edgeId: 'e3', fromType: 'string', toType: 'number', port: 'a' });
    expect(d).toMatchObject({ nodeId: 'n5', edgeId: 'e3' });
  });

  it('MULTIPLE_INPUT_EDGES: input port primary, each edge related, no edgeId', () => {
    const g = graph([...base(), node('n4', 'value.number', { value: 2 })], [...baseEdges(), data('e3', 'n4', 'n2', 'value')]);
    const d = only(g, 'MULTIPLE_INPUT_EDGES');
    expect(d.primary).toEqual({ kind: 'port', nodeId: 'n2', port: 'value', direction: 'in' });
    expect(d.related.map((r) => r.location)).toEqual([
      { kind: 'edge', edgeId: 'e2' },
      { kind: 'edge', edgeId: 'e3' },
    ]);
    expect(d.params).toEqual({ nodeId: 'n2', port: 'value', count: 2 });
    expect(d.nodeId).toBe('n2');
    expect(d).not.toHaveProperty('edgeId');
  });

  it('MULTIPLE_EXEC_EDGES: exec output port primary, each edge related', () => {
    const g = graph([...base(), node('n4', 'io.print')], [...baseEdges(), exec('e3', 'n1', 'next', 'n4'), data('e4', 'n3', 'n4', 'value')]);
    const d = only(g, 'MULTIPLE_EXEC_EDGES');
    expect(d.primary).toEqual({ kind: 'port', nodeId: 'n1', port: 'next', direction: 'out' });
    expect(d.related.map((r) => r.location)).toEqual([
      { kind: 'edge', edgeId: 'e1' },
      { kind: 'edge', edgeId: 'e3' },
    ]);
    expect(d.nodeId).toBe('n1');
  });

  it('DATA_CYCLE: node primary, cycle edges related in cycle order', () => {
    const g = graph(
      [node('n1', 'flow.entry'), node('n2', 'io.print'), node('a', 'math.arithmetic', { op: 'add' }), node('b', 'math.arithmetic', { op: 'add' }), node('c', 'value.number', { value: 1 })],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'a', 'n2', 'value'), data('ab', 'a', 'b', 'a'), data('ba', 'b', 'a', 'a'), data('c1', 'c', 'a', 'b'), data('c2', 'c', 'b', 'b')],
    );
    const d = only(g, 'DATA_CYCLE');
    expect(d.primary).toEqual({ kind: 'node', nodeId: 'a' });
    expect(d.params).toEqual({ nodeId: 'a', length: 2 });
    expect(d.related).toEqual([
      { location: { kind: 'edge', edgeId: 'ab' }, label: 'part of the cycle' },
      { location: { kind: 'edge', edgeId: 'ba' }, label: 'closes the cycle' },
    ]);
  });

  it('DATA_CYCLE: self loop, and related list is capped on long cycles', () => {
    const self = only(graph([node('a', 'math.arithmetic', { op: 'add' })], [data('s', 'a', 'a', 'a')]), 'DATA_CYCLE');
    expect(self.related).toEqual([{ location: { kind: 'edge', edgeId: 's' }, label: 'closes the cycle' }]);

    const n = 500;
    const nodes = Array.from({ length: n }, (_, i) => node(`m${i}`, 'math.arithmetic', { op: 'add' }));
    const edges = Array.from({ length: n }, (_, i) => data(`d${i}`, `m${i}`, `m${(i + 1) % n}`, 'a'));
    const long = only(graph(nodes, edges), 'DATA_CYCLE');
    expect(long.params['length']).toBe(n);
    expect(long.related).toHaveLength(MAX_CYCLE_RELATED);
    expect(long.related.at(-1)!.label).toBe('closes the cycle');
  });

  it('UNREACHABLE: node primary; MISSING_INPUT: input port primary, error when live and warning when dead', () => {
    const g = graph([node('n1', 'flow.entry'), node('n2', 'io.print'), node('n4', 'io.print')], [exec('e1', 'n1', 'next', 'n2')]);
    const ds = validateGraph(g).diagnostics;
    expect(ds.map((d) => [d.code, d.severity, d.primary])).toEqual([
      ['MISSING_INPUT', 'error', { kind: 'port', nodeId: 'n2', port: 'value', direction: 'in' }],
      ['UNREACHABLE', 'warning', { kind: 'node', nodeId: 'n4' }],
      ['MISSING_INPUT', 'warning', { kind: 'port', nodeId: 'n4', port: 'value', direction: 'in' }],
    ]);
    expect(ds[0]!.params).toEqual({ nodeId: 'n2', title: 'Print', port: 'value', input: 'value' });
    expect(ds[1]!.params).toEqual({ nodeId: 'n4', title: 'Print' });
    expect(ds.every((d) => d.nodeId === (d.primary as { nodeId: string }).nodeId)).toBe(true);
  });
});
