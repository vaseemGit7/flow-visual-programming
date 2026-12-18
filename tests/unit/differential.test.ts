/**
 * Differential test: the execution Machine (runGraph / createInterpreter) must
 * agree with the original recursive interpreter (tests/support/referenceInterpreter.ts)
 * on 10,000 generated valid programs. On a mismatch the failing seed is printed;
 * reproduce with `generateProgram(seed)`.
 */
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createInterpreter, runGraph, type ExecutionState } from '../../src/core';
import { generateProgram } from '../support/genGraph';
import { createReferenceInterpreter, referenceRun, type ReferenceState } from '../support/referenceInterpreter';

const MAX_STEPS = 500;
const TOTAL = 10_000;
const CHUNKS = 5;

const comparable = (s: ExecutionState | ReferenceState) => ({
  status: s.status,
  error: s.error,
  steps: s.steps,
  output: s.output,
  variables: s.variables,
  trace: s.trace,
  currentNode: s.currentNode,
  diagnostics: s.diagnostics,
});

const statusCounts: Record<string, number> = {};
const errorCounts: Record<string, number> = {};

function checkSeed(seed: number): void {
  const g = generateProgram(seed);
  const actual = runGraph(g, { maxSteps: MAX_STEPS });
  const expected = referenceRun(g, { maxSteps: MAX_STEPS });
  statusCounts[actual.status] = (statusCounts[actual.status] ?? 0) + 1;
  if (actual.error && actual.status === 'error') errorCounts[actual.error.code] = (errorCounts[actual.error.code] ?? 0) + 1;
  const a = comparable(actual);
  const b = comparable(expected);
  if (!isDeepStrictEqual(a, b)) {
    // Readable diff, labelled with the seed.
    expect(a, `differential mismatch for seed ${seed}`).toEqual(b);
    throw new Error(`differential mismatch for seed ${seed} (strict equality, e.g. -0 vs 0)`);
  }
  // Nothing may be dropped at these sizes, and dropped counts must be zero.
  expect(actual.outputDropped, `seed ${seed}`).toBe(0);
  expect(actual.traceDropped, `seed ${seed}`).toBe(0);
}

describe('differential: Machine vs reference interpreter', () => {
  const per = TOTAL / CHUNKS;
  for (let c = 0; c < CHUNKS; c++) {
    const lo = c * per + 1;
    const hi = (c + 1) * per;
    it(`seeds ${lo}..${hi} run identically (maxSteps ${MAX_STEPS})`, () => {
      for (let seed = lo; seed <= hi; seed++) checkSeed(seed);
    }, 60_000);
  }

  it('step-by-step states agree, including currentNode while running (seeds 1..1000)', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const g = generateProgram(seed);
      const m = createInterpreter(g, { maxSteps: 100 });
      const r = createReferenceInterpreter(g, { maxSteps: 100 });
      let guard = 0;
      while (true) {
        const a = comparable(m.getState());
        const b = comparable(r.getState());
        if (!isDeepStrictEqual(a, b)) expect(a, `step-wise mismatch for seed ${seed} at tick ${guard}`).toEqual(b);
        if (m.isFinished()) break;
        m.step();
        r.step();
        if (++guard > 200) throw new Error(`seed ${seed}: did not finish`);
      }
    }
  }, 60_000);

  it('generated corpus covers every outcome', () => {
    process.stdout.write(
      `[differential] statuses ${JSON.stringify(statusCounts)} runtime errors ${JSON.stringify(errorCounts)}\n`,
    );
    // Only meaningful when the chunks above ran in this process (they do, in file order).
    if (Object.keys(statusCounts).length > 0) {
      expect(statusCounts['completed'] ?? 0).toBeGreaterThan(TOTAL / 10);
      expect(statusCounts['step_limit'] ?? 0).toBeGreaterThan(0);
      expect(statusCounts['error'] ?? 0).toBeGreaterThan(0);
      expect(errorCounts['DIVISION_BY_ZERO'] ?? 0).toBeGreaterThan(0);
    }
  });
});
