/**
 * The pass-based analyser must be observably identical to the validator it
 * replaced: same codes, severities, messages, nodeId/edgeId, order and
 * validity, on well-formed and malformed graphs alike.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { countingLoop } from '../helpers';
import { validateGraph, type Graph } from '../../../src/core';
import { data, exec, graph, legacyView, malformedGraphArb, node } from './fixtures';
import { legacyValidateGraph } from './legacyValidator';

function expectSameAsLegacy(g: Graph) {
  const now = validateGraph(g);
  const before = legacyValidateGraph(g);
  expect(now.valid).toBe(before.valid);
  expect(now.diagnostics.map(legacyView)).toEqual(before.diagnostics.map((d) => ({ ...d })));
}

describe('analysis ≡ legacy validator', () => {
  it('on random malformed graphs (duplicates, dangling edges, unknown types/ports, bad config, cycles)', async () => {
    await fc.assert(
      fc.property(malformedGraphArb, (g) => expectSameAsLegacy(g)),
      { numRuns: 3000 },
    );
  });

  it('on a valid program', () => {
    expectSameAsLegacy(countingLoop(5));
  });

  it('on large graphs (20,000 nodes) with chains, cycles and dead code', () => {
    const N = 20_000;
    const nodes = [node('entry', 'flow.entry')];
    const edges = [];
    let prev = 'entry';
    for (let i = 0; i < N; i++) {
      const p = `p${i}`;
      nodes.push(node(p, 'io.print'));
      edges.push(exec(`x${i}`, prev, 'next', p));
      prev = p;
    }
    // long pure chain with a cycle closed at the end, feeding the last print
    for (let i = 0; i < N; i++) nodes.push(node(`m${i}`, 'math.arithmetic', { op: 'add' }));
    for (let i = 1; i < N; i++) edges.push(data(`d${i}`, `m${i - 1}`, `m${i}`, 'a'));
    edges.push(data('close', `m${N - 1}`, 'm0', 'a'));
    edges.push(data('feed', `m${N - 1}`, prev, 'value'));
    const g = graph(nodes, edges);
    const t0 = performance.now();
    const r = validateGraph(g);
    const ms = performance.now() - t0;
    expect(r.diagnostics.filter((d) => d.code === 'DATA_CYCLE')).toHaveLength(1);
    expectSameAsLegacy(g);
    expect(ms).toBeLessThan(2000);
  });
});
