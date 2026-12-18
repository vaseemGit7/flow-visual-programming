/** Regression tests: deep graphs, id overflow, UTF-8 import size, node contract checks, no-op edits, index cache and log slicing. */
import { describe, expect, it } from 'vitest';
import {
  addNode, createGraph, nextId, parseProject, runGraph, serializeProject, utf8Length, validateGraph,
  MAX_PROJECT_BYTES, createRegistry, BUILTIN_NODES, type Edge, type ExecDefinition, type Graph, type NodeInstance,
} from '../../src/core';

/** Entry -> Print(1 + 1 + 1 + ... ) with `depth` chained Arithmetic nodes. */
function deepChain(depth: number): Graph {
  const nodes: NodeInstance[] = [
    { id: 'entry', type: 'flow.entry', position: { x: 0, y: 0 }, config: {} },
    { id: 'print', type: 'io.print', position: { x: 0, y: 0 }, config: {} },
    { id: 'one', type: 'value.number', position: { x: 0, y: 0 }, config: { value: 1 } },
  ];
  const edges: Edge[] = [{ id: 'x0', kind: 'exec', from: { node: 'entry', port: 'next' }, to: { node: 'print', port: 'in' } }];
  let prev = 'one';
  for (let i = 0; i < depth; i++) {
    const id = `a${i}`;
    nodes.push({ id, type: 'math.arithmetic', position: { x: 0, y: 0 }, config: { op: 'add' } });
    edges.push({ id: `ea${i}`, kind: 'data', from: { node: prev, port: 'out' }, to: { node: id, port: 'a' } });
    edges.push({ id: `eb${i}`, kind: 'data', from: { node: 'one', port: 'out' }, to: { node: id, port: 'b' } });
    prev = id;
  }
  edges.push({ id: 'out', kind: 'data', from: { node: prev, port: 'out' }, to: { node: 'print', port: 'value' } });
  return { schemaVersion: 1, metadata: { name: 'deep' }, variables: [], nodes, edges };
}

describe('deep data chains do not depend on the host call stack', () => {
  it('validates and runs a 20,000-node chain', () => {
    const g = deepChain(20_000);
    expect(validateGraph(g).valid).toBe(true);
    const s = runGraph(g);
    expect(s.status).toBe('completed');
    expect(s.output.map((o) => o.text)).toEqual(['20001']);
  });

  it('a deep chain imported from a file loads and validates', () => {
    // Compact JSON (as another tool might write it) keeps 9,000 nodes under the 5 MB limit.
    const parsed = parseProject(JSON.stringify(JSON.parse(serializeProject(deepChain(9_000)))));
    if (!parsed.ok) throw new Error(parsed.error.join("; "));
    if (parsed.ok) expect(validateGraph(parsed.value.graph).valid).toBe(true);
  });

  it('a long data cycle is reported, not a crash', () => {
    const g = deepChain(10_000);
    const cyc: Graph = {
      ...g,
      edges: g.edges.map((e) => (e.id === 'eb0' ? { ...e, from: { node: 'a9999', port: 'out' } } : e)),
    };
    const r = validateGraph(cyc);
    expect(r.valid).toBe(false);
    expect(r.diagnostics.some((d) => d.code === 'DATA_CYCLE')).toBe(true);
  });
});

describe('id generation', () => {
  it('never returns an id that is already used, even past 2^53', () => {
    let g = createGraph();
    g = { ...g, nodes: [{ id: 'n9007199254740991', type: 'value.number', position: { x: 0, y: 0 }, config: { value: 0 } }] };
    const ids = new Set(g.nodes.map((n) => n.id));
    for (let i = 0; i < 3; i++) {
      const r = addNode(g, 'value.number', { x: 0, y: 0 });
      if (!r.ok) throw new Error(r.error);
      expect(ids.has(r.value.nodeId)).toBe(false);
      ids.add(r.value.nodeId);
      g = r.value.graph;
    }
    expect(validateGraph(g).diagnostics.some((d) => d.code === 'DUPLICATE_NODE_ID')).toBe(false);
  });

  it('ignores non-canonical suffixes', () => {
    expect(nextId('n', ['n1', 'n01', 'n1e3', 'nx'])).toBe('n2');
  });
});

describe('import size limit counts UTF-8 bytes', () => {
  it('measures multi-byte characters', () => {
    expect(utf8Length('aé€😀')).toBe(1 + 2 + 3 + 4);
  });
  it('rejects a file over the limit made of multi-byte characters', () => {
    const text = JSON.stringify({ format: 'flow-project', pad: 'é'.repeat(Math.ceil(MAX_PROJECT_BYTES / 2) + 10) });
    expect(text.length).toBeLessThan(MAX_PROJECT_BYTES);
    const r = parseProject(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error[0]).toMatch(/too large/);
  });
});

describe('node contract enforcement', () => {
  it('an exec node returning an unknown exit port is a runtime error, not a silent completion', () => {
    const bad: ExecDefinition = {
      type: 'test.bad', kind: 'exec', title: 'Bad', category: 'Flow', description: '', configFields: [],
      defaultConfig: () => ({}),
      ports: () => ({ inputs: [{ id: 'in', label: '', type: 'exec' }], outputs: [{ id: 'next', label: '', type: 'exec' }] }),
      validateConfig: () => [],
      execute: () => 'nope',
    };
    const registry = createRegistry([...BUILTIN_NODES, bad]);
    const g: Graph = {
      schemaVersion: 1, metadata: { name: 't' }, variables: [],
      nodes: [
        { id: 'e', type: 'flow.entry', position: { x: 0, y: 0 }, config: {} },
        { id: 'b', type: 'test.bad', position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [{ id: 'x', kind: 'exec', from: { node: 'e', port: 'next' }, to: { node: 'b', port: 'in' } }],
    };
    const s = runGraph(g, { registry });
    expect(s.status).toBe('error');
    expect(s.error).toMatchObject({ code: 'INTERNAL', nodeId: 'b' });
  });
});

describe('no-op edits return the same graph object', () => {
  it('config, move and variable updates', async () => {
    const { updateNodeConfig, moveNode, addVariable, updateVariable } = await import('../../src/core');
    const r = addNode(createGraph(), 'value.number', { x: 10, y: 20 });
    if (!r.ok) throw new Error(r.error);
    const g = r.value.graph;
    expect(updateNodeConfig(g, r.value.nodeId, { value: 0 })).toBe(g);
    expect(updateNodeConfig(g, r.value.nodeId, { value: 1 })).not.toBe(g);
    expect(moveNode(g, r.value.nodeId, { x: 10, y: 20 })).toBe(g);
    const v = addVariable(g, { name: 'i', type: 'number', initial: 0 });
    if (!v.ok) throw new Error(v.error);
    const u = updateVariable(v.value, 'i', { initial: 0 });
    expect(u.ok && u.value).toBe(v.value);
  });
});

describe('graph index cache', () => {
  it('reuses the index for the same graph but keeps only a few graphs', async () => {
    const { getGraphIndex, GRAPH_INDEX_CACHE_SIZE, renameGraph } = await import('../../src/core');
    const g = createGraph('a');
    expect(getGraphIndex(g)).toBe(getGraphIndex(g));
    const first = getGraphIndex(g);
    for (let i = 0; i <= GRAPH_INDEX_CACHE_SIZE; i++) getGraphIndex(renameGraph(g, String(i)));
    // g was pushed out of the cache: a fresh (equal but not identical) index is built.
    expect(getGraphIndex(g)).not.toBe(first);
  });
});

describe('logSlice / logLength', () => {
  it('match slicing the materialised arrays, including after drops', async () => {
    const { createInterpreter, logLength, logSlice } = await import('../../src/core');
    const { countingLoop } = await import('./helpers');
    const it2 = createInterpreter(countingLoop(50), { traceLimit: 7, outputLimit: 5 });
    const snaps = [];
    while (!it2.isFinished()) snaps.push(it2.step());
    for (const s of snaps) {
      for (const log of ['output', 'trace'] as const) {
        const full = s[log];
        expect(logLength(s, log)).toBe(full.length);
        for (const [a, b] of [[0, 3], [-3, undefined], [2, 2], [0, 100], [-100, undefined]] as const) {
          expect(logSlice(s, log, a, b)).toEqual(full.slice(a, b));
        }
      }
    }
  });
});
