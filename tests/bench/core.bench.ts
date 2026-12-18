/**
 * Core benchmarks: `npm run bench` (vitest 5 benchmark API: `bench` on the test context).
 *  - validateGraph on a 10,001-node / 15,000-edge program
 *  - runGraph of a 1,000,001-step counting loop
 *  - connectableInputs on a 2,000-node program (data and exec outputs)
 */
import { test } from 'vitest';
import { connectableInputs, runGraph, validateGraph, type Graph } from '../../src/core';
import { bigGraph, countingLoop } from '../support/bigGraph';

test('validateGraph 10k nodes / 15k edges', async ({ bench }) => {
  const big = bigGraph(10_000);
  // A fresh structurally-identical copy per iteration (built outside the timed
  // region) so the per-graph index cache cannot help.
  let next: Graph = big;
  await bench(
    `validateGraph ${big.nodes.length} nodes / ${big.edges.length} edges`,
    {
      beforeEach: () => {
        next = JSON.parse(JSON.stringify(big)) as Graph;
      },
    },
    () => {
      if (!validateGraph(next).valid) throw new Error('invalid');
    },
  ).run({ iterations: 30, time: 0, warmupIterations: 5 });
});

test('runGraph 1M-step loop', async ({ bench }) => {
  const loop = countingLoop(333_333); // 3n + 2 = 1,000,001 steps
  await bench('runGraph 1,000,001-step counting loop', () => {
    const s = runGraph(loop, { maxSteps: 2_000_000 });
    if (s.status !== 'completed') throw new Error(s.status);
  }).run({ iterations: 5, time: 0, warmupIterations: 1 });
});

test('connectableInputs 2k nodes', async ({ bench }) => {
  const g = bigGraph(2_000);
  const mid = Math.floor(g.nodes.length / 2);
  const dataFrom = { node: g.nodes.find((x, i) => i >= mid && x.type === 'math.arithmetic')!.id, port: 'out' };
  const execFrom = { node: g.nodes.find((x, i) => i >= mid && x.type === 'io.print')!.id, port: 'next' };
  await bench.compare(
    bench(`connectableInputs ${g.nodes.length} nodes, data output`, () => {
      connectableInputs(g, dataFrom);
    }),
    bench(`connectableInputs ${g.nodes.length} nodes, exec output`, () => {
      connectableInputs(g, execFrom);
    }),
  );
});
