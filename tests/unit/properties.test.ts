/**
 * Property-based tests (fast-check) over generated FLOW programs. Fixed global
 * seed so failures reproduce; the program seed is part of every counterexample.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkConnection,
  connect,
  connectableInputs,
  getGraphIndex,
  parseProject,
  portKey,
  runGraph,
  serializeProject,
  validateGraph,
  type Graph,
  type PortRef,
} from '../../src/core';
import { arbProgram, generateProgram } from '../support/genGraph';

fc.configureGlobal({ seed: 42, numRuns: 200 });

function allPorts(graph: Graph): { outputs: PortRef[]; inputs: PortRef[] } {
  const outputs: PortRef[] = [];
  const inputs: PortRef[] = [];
  for (const [node, ports] of getGraphIndex(graph).ports) {
    for (const p of ports.outputs) outputs.push({ node, port: p.id });
    for (const p of ports.inputs) inputs.push({ node, port: p.id });
  }
  return { outputs, inputs };
}

/** Same structure, no shared object identity (defeats any per-object caching). */
const rebuild = (g: Graph): Graph => JSON.parse(JSON.stringify(g)) as Graph;

describe('properties', () => {
  it('connect never produces a graph with a DATA_CYCLE diagnostic', async () => {
    await fc.assert(
      fc.property(
        arbProgram,
        fc.array(fc.tuple(fc.nat(), fc.nat()), { minLength: 1, maxLength: 40 }),
        ({ graph }, attempts) => {
          let g = graph;
          for (const [i, j] of attempts) {
            const { outputs, inputs } = allPorts(g);
            const from = outputs[i % outputs.length]!;
            const to = inputs[j % inputs.length]!;
            const r = connect(g, from, to);
            if (!r.ok) continue;
            g = r.value.graph;
            const codes = validateGraph(g).diagnostics.map((d) => d.code);
            expect(codes).not.toContain('DATA_CYCLE');
          }
        },
      ),
    );
  });

  it('connect refuses exactly what checkConnection refuses', async () => {
    await fc.assert(
      fc.property(arbProgram, fc.nat(), fc.nat(), ({ graph }, i, j) => {
        const { outputs, inputs } = allPorts(graph);
        const from = outputs[i % outputs.length]!;
        const to = inputs[j % inputs.length]!;
        expect(connect(graph, from, to).ok).toBe(checkConnection(graph, from, to).ok);
      }),
    );
  });

  it('connectableInputs(graph, from) equals the inputs accepted by checkConnection, for every output', async () => {
    await fc.assert(
      fc.property(
        arbProgram,
        fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 10 }),
        ({ graph }, edits) => {
          // Also exercise graphs mutated by random (accepted) connects.
          let g = graph;
          for (const [i, j] of edits) {
            const { outputs, inputs } = allPorts(g);
            const r = connect(g, outputs[i % outputs.length]!, inputs[j % inputs.length]!);
            if (r.ok) g = r.value.graph;
          }
          const { outputs, inputs } = allPorts(g);
          for (const from of outputs) {
            const expected = new Set(
              inputs.filter((to) => checkConnection(g, from, to).ok).map((to) => portKey(to.node, to.port)),
            );
            expect(connectableInputs(g, from)).toEqual(expected);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('connectableInputs is empty for a non-existent output', () => {
    const g = generateProgram(7);
    expect(connectableInputs(g, { node: 'nope', port: 'out' }).size).toBe(0);
    expect(connectableInputs(g, { node: g.nodes[0]!.id, port: 'nope' }).size).toBe(0);
  });

  it('validateGraph is deterministic (same graph, rebuilt graph, regenerated graph)', async () => {
    await fc.assert(
      fc.property(
        arbProgram,
        fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 15 }),
        ({ seed, graph }, edits) => {
          // Random connects may make the graph invalid; determinism must hold either way.
          let g = graph;
          for (const [i, j] of edits) {
            const { outputs, inputs } = allPorts(g);
            const r = connect(g, outputs[i % outputs.length]!, inputs[j % inputs.length]!);
            if (r.ok) g = r.value.graph;
          }
          const first = validateGraph(g);
          expect(validateGraph(g)).toEqual(first);
          expect(validateGraph(rebuild(g))).toEqual(first);
          const regenerated = generateProgram(seed);
          expect(regenerated).toEqual(graph);
          expect(validateGraph(regenerated)).toEqual(validateGraph(graph));
        },
      ),
    );
  });

  it('serializeProject → parseProject is the identity', async () => {
    await fc.assert(
      fc.property(arbProgram, ({ graph }) => {
        const text = serializeProject(graph);
        const parsed = parseProject(text);
        if (!parsed.ok) throw new Error(`parse failed: ${parsed.error.join('; ')}`);
        expect(parsed.value.graph).toEqual(graph);
        expect(serializeProject(parsed.value.graph)).toBe(text);
        expect(validateGraph(parsed.value.graph)).toEqual(validateGraph(graph));
      }),
    );
  });

  it('running a program twice gives deep-equal states', async () => {
    await fc.assert(
      fc.property(arbProgram, fc.integer({ min: 1, max: 600 }), ({ graph }, maxSteps) => {
        const a = runGraph(graph, { maxSteps });
        const b = runGraph(rebuild(graph), { maxSteps });
        expect(b).toEqual(a);
        expect(runGraph(graph, { maxSteps })).toEqual(a);
      }),
    );
  });
});
