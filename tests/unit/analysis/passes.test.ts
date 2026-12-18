/** Individual passes run against a hand-built context. */
import { describe, expect, it } from 'vitest';
import { builtinRegistry, getGraphIndex, type Graph } from '../../../src/core';
import { createContext, type AnalysisContext } from '../../../src/core/analysis/context';
import { cyclesPass } from '../../../src/core/analysis/passes/cycles';
import { edgesPass, occupancyPass } from '../../../src/core/analysis/passes/edges';
import { livenessPass } from '../../../src/core/analysis/passes/liveness';
import { entriesPass, nodesPass, variablesPass } from '../../../src/core/analysis/passes/structure';
import { data, exec, graph, node } from './fixtures';

const ctxFor = (g: Graph): AnalysisContext => createContext(g, getGraphIndex(g, builtinRegistry));
const codes = (ctx: AnalysisContext) => ctx.diagnostics.map((d) => d.code);

describe('structure passes', () => {
  it('variables pass only looks at variables', () => {
    const ctx = ctxFor(graph([node('a', 'nope')], [], [{ name: 'ok', type: 'boolean', initial: true }]));
    variablesPass.run(ctx);
    expect(ctx.diagnostics).toEqual([]);
  });

  it('nodes pass records entries in node order, skipping duplicates and unknown types', () => {
    const ctx = ctxFor(graph([node('a', 'flow.entry'), node('a', 'flow.entry'), node('b', 'nope'), node('c', 'flow.entry')]));
    nodesPass.run(ctx);
    expect(ctx.entries).toEqual(['a', 'c']);
    expect(codes(ctx)).toEqual(['DUPLICATE_NODE_ID', 'UNKNOWN_NODE_TYPE']);
    entriesPass.run(ctx);
    expect(codes(ctx).at(-1)).toBe('MULTIPLE_ENTRIES');
  });
});

describe('edges passes', () => {
  it('keeps only fully valid edges and indexes them by port', () => {
    const g = graph(
      [node('n1', 'flow.entry'), node('n2', 'io.print'), node('n3', 'value.number', { value: 1 }), node('u', 'nope')],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'n3', 'n2', 'value'), data('e3', 'u', 'n2', 'value'), data('e4', 'n3', 'n2', 'zz')],
    );
    const ctx = ctxFor(g);
    edgesPass.run(ctx);
    expect(ctx.validEdges.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect([...ctx.dataInputs.keys()]).toEqual(['n2:value']);
    expect([...ctx.execOutputs.keys()]).toEqual(['n1:next']);
    // e3 touches a node of unknown type: skipped silently (the node pass reports it)
    expect(codes(ctx)).toEqual(['UNKNOWN_PORT']);
    occupancyPass.run(ctx);
    expect(codes(ctx)).toEqual(['UNKNOWN_PORT']);
  });
});

describe('cycles pass', () => {
  it('ignores invalid edges and reports each closing node once', () => {
    const g = graph(
      [node('a', 'math.arithmetic', { op: 'add' }), node('b', 'math.arithmetic', { op: 'add' })],
      [data('ab', 'a', 'b', 'a'), data('ba', 'b', 'a', 'a'), data('ba2', 'b', 'a', 'b')],
    );
    const ctx = ctxFor(g);
    cyclesPass.run(ctx); // no valid edges yet
    expect(ctx.diagnostics).toEqual([]);
    edgesPass.run(ctx);
    cyclesPass.run(ctx);
    expect(ctx.diagnostics.map((d) => [d.code, d.nodeId])).toEqual([['DATA_CYCLE', 'a']]);
  });

  it('handles a 50,000-deep data chain without recursion', () => {
    const n = 50_000;
    const g = graph(
      Array.from({ length: n }, (_, i) => node(`m${i}`, 'math.arithmetic', { op: 'add' })),
      Array.from({ length: n - 1 }, (_, i) => data(`d${i}`, `m${i}`, `m${i + 1}`, 'a')),
    );
    const ctx = ctxFor(g);
    edgesPass.run(ctx);
    expect(() => cyclesPass.run(ctx)).not.toThrow();
    expect(ctx.diagnostics).toEqual([]);
  });
});

describe('liveness pass', () => {
  it('treats producers of reachable nodes as live and the rest as dead', () => {
    const g = graph(
      [node('n1', 'flow.entry'), node('n2', 'io.print'), node('m', 'math.arithmetic', { op: 'add' }), node('d', 'math.arithmetic', { op: 'add' })],
      [exec('e1', 'n1', 'next', 'n2'), data('e2', 'm', 'n2', 'value')],
    );
    const ctx = ctxFor(g);
    nodesPass.run(ctx);
    edgesPass.run(ctx);
    livenessPass.run(ctx);
    expect(ctx.diagnostics.map((d) => [d.code, d.severity, d.nodeId, d.params['port']])).toEqual([
      ['MISSING_INPUT', 'error', 'm', 'a'],
      ['MISSING_INPUT', 'error', 'm', 'b'],
      ['MISSING_INPUT', 'warning', 'd', 'a'],
      ['MISSING_INPUT', 'warning', 'd', 'b'],
    ]);
  });

  it('without an entry nothing is reachable', () => {
    const ctx = ctxFor(graph([node('p', 'io.print')]));
    nodesPass.run(ctx);
    livenessPass.run(ctx);
    expect(ctx.diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ['UNREACHABLE', 'warning'],
      ['MISSING_INPUT', 'warning'],
    ]);
  });
});
