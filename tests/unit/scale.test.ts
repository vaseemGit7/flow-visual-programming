/**
 * Behaviour at M1 scale: a 10k-node graph validates, a 1,000,000-step run
 * completes with bounded logs, and connectableInputs works on 2k nodes.
 * Timing targets are NOT asserted here (vitest runs files in parallel, so
 * wall-clock numbers are unreliable); they are checked by `npm run perf`,
 * which measures a production bundle in plain Node.
 */
import { describe, expect, it } from 'vitest';
import { connectableInputs, runGraph, validateGraph } from '../../src/core';
import { bigGraph, countingLoop } from '../support/bigGraph';

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const report = (msg: string) => process.stdout.write(`[perf] ${msg}\n`);

describe('M1 scale', () => {
  it('validateGraph handles ~10,000 nodes / ~15,000 edges', () => {
    const g = bigGraph(10_000);
    expect(g.nodes.length).toBeGreaterThanOrEqual(10_000);
    expect(g.edges.length).toBeGreaterThanOrEqual(15_000);
    // Fresh structurally-identical copies so no per-graph cache can help.
    const copies = Array.from({ length: 8 }, () => JSON.parse(JSON.stringify(g)) as typeof g);
    expect(validateGraph(copies[0]!).valid).toBe(true); // warm-up + correctness
    validateGraph(copies[1]!);
    validateGraph(copies[2]!);
    const times = copies.slice(3).map((c) => {
      const t0 = performance.now();
      validateGraph(c);
      return performance.now() - t0;
    });
    const m = median(times);
    report(`validateGraph ${g.nodes.length} nodes / ${g.edges.length} edges: median ${m.toFixed(2)} ms (runs ${times.map((t) => t.toFixed(1)).join(', ')})`);
  });

  it('a 1,000,000-step loop completes with capped output and trace', () => {
    const n = 333_333; // 3n + 2 = 1,000,001 steps
    const g = countingLoop(n);
    const t0 = performance.now();
    const s = runGraph(g, { maxSteps: 2_000_000 });
    const ms = performance.now() - t0;
    report(`1,000,001-step loop: ${ms.toFixed(0)} ms`);
    expect(s.status).toBe('completed');
    expect(s.steps).toBe(3 * n + 2);
    expect(s.trace.length).toBe(100_000);
    expect(s.traceDropped).toBe(s.steps - 100_000);
    expect(s.output.length).toBe(100_000);
    expect(s.outputDropped).toBe(n - 100_000);
    expect(s.output[s.output.length - 1]!.text).toBe(String(n - 1));
    expect(s.variables).toEqual({ i: n });
  }, 30_000);

  it('connectableInputs works on a 2,000-node graph', () => {
    const g = bigGraph(2_000);
    const mid = Math.floor(g.nodes.length / 2);
    const dataFrom = { node: g.nodes.find((x, i) => i >= mid && x.type === 'math.arithmetic')!.id, port: 'out' };
    const execFrom = { node: g.nodes.find((x, i) => i >= mid && x.type === 'io.print')!.id, port: 'next' };
    connectableInputs(g, dataFrom); // builds the cached index
    const time = (f: () => unknown) => {
      const ts = Array.from({ length: 5 }, () => {
        const t0 = performance.now();
        f();
        return performance.now() - t0;
      });
      return median(ts);
    };
    const d = time(() => connectableInputs(g, dataFrom));
    const e = time(() => connectableInputs(g, execFrom));
    const cold = time(() => connectableInputs(JSON.parse(JSON.stringify(g)) as typeof g, dataFrom));
    report(`connectableInputs 2k nodes: data ${d.toFixed(2)} ms, exec ${e.toFixed(2)} ms, cold (incl. index + JSON copy) ${cold.toFixed(2)} ms`);
    expect(connectableInputs(g, dataFrom).size).toBeGreaterThan(0);
    expect(connectableInputs(g, execFrom).size).toBeGreaterThan(0);
  });
});
