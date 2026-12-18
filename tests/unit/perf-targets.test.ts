/**
 * Guard tests for the M1 performance completion criteria. Targets are
 *   validateGraph on a 10k-node / 15k-edge graph: < 30 ms (median of 5)
 *   a 1,000,000-step loop:                         < 1.5 s
 * The assertions allow generous margins (×3 and ×2) so they do not flake on a
 * loaded machine; the measured numbers are printed for reporting. Timing tests
 * retry twice: the full suite runs files in parallel, and CPU contention from
 * the differential test can inflate a single measurement several-fold.
 */
import { describe, expect, it } from 'vitest';
import { connectableInputs, runGraph, validateGraph } from '../../src/core';
import { bigGraph, countingLoop } from '../support/bigGraph';

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const report = (msg: string) => process.stdout.write(`[perf] ${msg}\n`);

describe('M1 performance targets', { retry: 2 }, () => {
  it('validateGraph on ~10,000 nodes / ~15,000 edges: median of 5 < 90 ms (target 30 ms)', () => {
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
    expect(m).toBeLessThan(90);
  });

  it('a 1,000,000-step loop runs in < 3 s (target 1.5 s) with a capped trace', () => {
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
    expect(ms).toBeLessThan(3000);
  }, 30_000);

  it('connectableInputs on a 2,000-node graph is fast (report only, bound 50 ms)', () => {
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
    expect(d).toBeLessThan(50);
    expect(e).toBeLessThan(50);
  });
});
