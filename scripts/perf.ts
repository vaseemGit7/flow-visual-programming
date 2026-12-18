/**
 * M1 performance checks, run in plain Node on a production bundle (not under
 * vitest, whose module runner and parallel workers distort timings).
 *
 *   npm run perf            # prints measurements and checks the M1 targets
 *   npm run perf -- --profile=validate   # loop validateGraph for a CPU profile
 *
 * Each sample runs on a fresh copy of the graph (so no cached GraphIndex is
 * reused) after a forced GC. Exit code 1 if a target is missed.
 */
import { createInterpreter, runGraph, validateGraph } from '../src/core';
import { bigGraph, countingLoop } from '../tests/support/bigGraph';

const gc = (globalThis as { gc?: () => void }).gc ?? (() => {});
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const profile = process.argv.find((a) => a.startsWith('--profile='))?.slice('--profile='.length);

const big = bigGraph(10_000);
const freshCopies = (n: number) => Array.from({ length: n }, () => JSON.parse(JSON.stringify(big)) as typeof big);

if (profile === 'validate') {
  const copies = freshCopies(60);
  const t0 = performance.now();
  for (const c of copies) validateGraph(c);
  console.log(`validateGraph avg ${((performance.now() - t0) / copies.length).toFixed(1)} ms`);
  process.exit(0);
}

const results: { name: string; value: number; unit: string; target: number }[] = [];

{
  const copies = freshCopies(25);
  const times: number[] = [];
  copies.forEach((c, i) => {
    gc();
    const t0 = performance.now();
    const r = validateGraph(c);
    const dt = performance.now() - t0;
    if (!r.valid) throw new Error('benchmark graph is invalid');
    if (i >= 5) times.push(dt); // warm-up
  });
  results.push({
    name: `validateGraph, ${big.nodes.length} nodes / ${big.edges.length} edges (median)`,
    value: median(times),
    unit: 'ms',
    target: 30,
  });
}

{
  const loop = countingLoop(333_333); // 3 steps per iteration -> 1,000,001 steps
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    gc();
    const t0 = performance.now();
    const s = runGraph(loop, { maxSteps: 2_000_000 });
    times.push(performance.now() - t0);
    if (s.status !== 'completed' || s.steps < 1_000_000) throw new Error(`loop ended ${s.status} after ${s.steps}`);
  }
  results.push({ name: '1,000,001-step loop (median)', value: median(times), unit: 'ms', target: 1500 });

  // Memory must stay flat: sample heap every 100k steps after the trace bound is reached.
  gc();
  const it = createInterpreter(loop, { maxSteps: 2_000_000 });
  const heap: number[] = [];
  while (!it.isFinished()) {
    it.runFor(100_000);
    gc();
    heap.push(process.memoryUsage().heapUsed / 1e6);
  }
  const settled = heap.slice(2);
  results.push({
    name: 'heap growth over the run after warm-up (max - min)',
    value: Math.max(...settled) - Math.min(...settled),
    unit: 'MB',
    target: 40,
  });
}

let failed = false;
for (const r of results) {
  const ok = r.value <= r.target;
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.name}: ${r.value.toFixed(1)} ${r.unit} (target <= ${r.target} ${r.unit})`);
}
process.exitCode = failed ? 1 : 0;
