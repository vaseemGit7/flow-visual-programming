/**
 * Fast synthetic graph builders for benchmarks and performance guards. These
 * construct Graph object literals directly (the public editing ops are O(N)
 * per edit, so building 10k-node graphs through them would be quadratic).
 */
import { SCHEMA_VERSION, type Edge, type Graph, type NodeInstance, type Value } from '../../src/core';

/**
 * A valid program with about `n` nodes and 1.5 edges per node: an exec chain
 * of Print nodes, each fed by a small arithmetic tree
 *   Print(k) ← Arith2(k) = Arith1(k) × Num(k);  Arith1(k) = Num(k) + Num(k-1)
 * i.e. 4 nodes and 6 edges per unit (one exec edge, five data edges).
 */
export function bigGraph(n: number): Graph {
  const units = Math.max(1, Math.round((n - 1) / 4));
  const nodes: NodeInstance[] = [];
  const edges: Edge[] = [];
  let e = 0;
  const node = (id: string, type: string, config: Record<string, Value> = {}): string => {
    nodes.push({ id, type, position: { x: nodes.length, y: 0 }, config });
    return id;
  };
  const edge = (kind: 'exec' | 'data', from: string, fromPort: string, to: string, toPort: string) =>
    edges.push({ id: `e${++e}`, kind, from: { node: from, port: fromPort }, to: { node: to, port: toPort } });

  let prevExec = node('entry', 'flow.entry');
  let prevNum: string | null = null;
  for (let k = 0; k < units; k++) {
    const num = node(`num${k}`, 'value.number', { value: (k % 7) + 1 });
    const a1 = node(`a1_${k}`, 'math.arithmetic', { op: 'add' });
    const a2 = node(`a2_${k}`, 'math.arithmetic', { op: 'mul' });
    const pr = node(`p${k}`, 'io.print');
    edge('data', num, 'out', a1, 'a');
    edge('data', prevNum ?? num, 'out', a1, 'b');
    edge('data', a1, 'out', a2, 'a');
    edge('data', num, 'out', a2, 'b');
    edge('data', a2, 'out', pr, 'value');
    edge('exec', prevExec, 'next', pr, 'in');
    prevExec = pr;
    prevNum = num;
  }
  return { schemaVersion: SCHEMA_VERSION, metadata: { name: `big-${n}` }, nodes, edges, variables: [] };
}

/**
 * Counting loop: i = 0; while (i < n) { print i; i = i + 1 }.
 * Executes 3n + 2 steps (entry, 3 per iteration, final branch).
 */
export function countingLoop(n: number): Graph {
  const nodes: NodeInstance[] = [];
  const node = (id: string, type: string, config: Record<string, Value> = {}) =>
    nodes.push({ id, type, position: { x: nodes.length * 10, y: 0 }, config });
  node('entry', 'flow.entry');
  node('getI1', 'var.get', { variable: 'i' });
  node('limit', 'value.number', { value: n });
  node('cmp', 'logic.compare', { op: 'lt' });
  node('branch', 'flow.branch');
  node('getI2', 'var.get', { variable: 'i' });
  node('print', 'io.print');
  node('getI3', 'var.get', { variable: 'i' });
  node('one', 'value.number', { value: 1 });
  node('sum', 'math.arithmetic', { op: 'add' });
  node('set', 'var.set', { variable: 'i' });
  let e = 0;
  const edges: Edge[] = [];
  const edge = (kind: 'exec' | 'data', from: string, fromPort: string, to: string, toPort: string) =>
    edges.push({ id: `e${++e}`, kind, from: { node: from, port: fromPort }, to: { node: to, port: toPort } });
  edge('data', 'getI1', 'out', 'cmp', 'a');
  edge('data', 'limit', 'out', 'cmp', 'b');
  edge('data', 'cmp', 'out', 'branch', 'condition');
  edge('data', 'getI2', 'out', 'print', 'value');
  edge('data', 'getI3', 'out', 'sum', 'a');
  edge('data', 'one', 'out', 'sum', 'b');
  edge('data', 'sum', 'out', 'set', 'value');
  edge('exec', 'entry', 'next', 'branch', 'in');
  edge('exec', 'branch', 'true', 'print', 'in');
  edge('exec', 'print', 'next', 'set', 'in');
  edge('exec', 'set', 'next', 'branch', 'in');
  return {
    schemaVersion: SCHEMA_VERSION,
    metadata: { name: `loop-${n}` },
    nodes,
    edges,
    variables: [{ name: 'i', type: 'number', initial: 0 }],
  };
}

/** entry → print(chain) where chain = 1 + 1 + ... (`depth` Arithmetic nodes deep). */
export function deepDataChain(depth: number): Graph {
  const nodes: NodeInstance[] = [
    { id: 'entry', type: 'flow.entry', position: { x: 0, y: 0 }, config: {} },
    { id: 'one', type: 'value.number', position: { x: 0, y: 0 }, config: { value: 1 } },
    { id: 'c0', type: 'value.number', position: { x: 0, y: 0 }, config: { value: 0 } },
  ];
  const edges: Edge[] = [];
  let e = 0;
  const edge = (kind: 'exec' | 'data', from: string, fromPort: string, to: string, toPort: string) =>
    edges.push({ id: `e${++e}`, kind, from: { node: from, port: fromPort }, to: { node: to, port: toPort } });
  let prev = 'c0';
  for (let k = 1; k <= depth; k++) {
    const id = `c${k}`;
    nodes.push({ id, type: 'math.arithmetic', position: { x: k, y: 0 }, config: { op: 'add' } });
    edge('data', prev, 'out', id, 'a');
    edge('data', 'one', 'out', id, 'b');
    prev = id;
  }
  nodes.push({ id: 'print', type: 'io.print', position: { x: 0, y: 0 }, config: {} });
  edge('data', prev, 'out', 'print', 'value');
  edge('exec', 'entry', 'next', 'print', 'in');
  return { schemaVersion: SCHEMA_VERSION, metadata: { name: `deep-${depth}` }, nodes, edges, variables: [] };
}
