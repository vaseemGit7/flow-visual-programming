/**
 * Execution machine behaviour: bounded logs, immutable snapshots, stepping
 * granularity (step / runFor / run), input evaluation order, option checks,
 * deep data chains and snapshot cost on long runs.
 */
import { describe, expect, it } from 'vitest';
import {
  addNode,
  connect,
  createGraph,
  createInterpreter,
  runGraph,
  validateGraph,
  type ExecutionState,
  type Graph,
  type Value,
} from '../../src/core';
import { countingLoop, deepDataChain } from '../support/bigGraph';
import { generateProgram } from '../support/genGraph';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** steps of countingLoop(n): entry + 3 per iteration + final branch. */
const loopSteps = (n: number) => 3 * n + 2;

describe('bounded logs (traceLimit / outputLimit)', () => {
  it('keep only the most recent entries, with cumulative dropped counts', () => {
    const g = countingLoop(10);
    const full = runGraph(g);
    expect(full.status).toBe('completed');
    expect(full.steps).toBe(loopSteps(10));
    expect(full.output.map((l) => l.text)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(full.traceDropped).toBe(0);
    expect(full.outputDropped).toBe(0);

    const s = runGraph(g, { traceLimit: 3, outputLimit: 3 });
    expect(s.status).toBe('completed');
    expect(s.steps).toBe(full.steps);
    expect(s.variables).toEqual(full.variables);
    expect(s.output).toEqual(full.output.slice(-3));
    expect(s.output.map((l) => l.text)).toEqual(['7', '8', '9']);
    expect(s.outputDropped).toBe(7);
    expect(s.trace).toEqual(full.trace.slice(-3));
    expect(s.traceDropped).toBe(full.steps - 3);
    // Step numbers are unaffected by dropping.
    expect(s.trace.map((t) => t.step)).toEqual([full.steps - 2, full.steps - 1, full.steps]);
  });

  it('agree with the unbounded run for every limit 1..40', () => {
    const g = countingLoop(9);
    const full = runGraph(g);
    for (let limit = 1; limit <= 40; limit++) {
      const s = runGraph(g, { traceLimit: limit, outputLimit: limit });
      expect(s.trace, `limit ${limit}`).toEqual(full.trace.slice(-limit));
      expect(s.output, `limit ${limit}`).toEqual(full.output.slice(-limit));
      expect(s.traceDropped).toBe(Math.max(0, full.trace.length - limit));
      expect(s.outputDropped).toBe(Math.max(0, full.output.length - limit));
    }
  });

  it('dropped counts are reported at every step, not only at the end', () => {
    const it_ = createInterpreter(countingLoop(5), { traceLimit: 2, outputLimit: 1 });
    let printed = 0;
    while (!it_.isFinished()) {
      const s = it_.step();
      printed = Math.max(printed, s.output.length + s.outputDropped);
      expect(s.trace.length + s.traceDropped).toBe(s.steps);
      expect(s.trace.length).toBeLessThanOrEqual(2);
      expect(s.output.length).toBeLessThanOrEqual(1);
      if (s.trace.length > 0) expect(s.trace[s.trace.length - 1]!.step).toBe(s.steps);
    }
    expect(printed).toBe(5);
  });

  it('defaults are 100,000 entries', () => {
    const s = runGraph(countingLoop(40_000), { maxSteps: 200_000 });
    expect(s.status).toBe('completed');
    expect(s.trace.length).toBe(100_000);
    expect(s.traceDropped).toBe(s.steps - 100_000);
    expect(s.output.length).toBe(40_000);
    expect(s.outputDropped).toBe(0);
    expect(s.trace[0]!.step).toBe(s.traceDropped + 1);
  });
});

describe('snapshots are immutable', () => {
  it('a snapshot never changes as execution continues, including after log compaction', () => {
    const interp = createInterpreter(countingLoop(50), { traceLimit: 3, outputLimit: 3 });
    interp.runFor(7);
    const eager = interp.getState();
    const lazy = interp.getState(); // fields not read until after the run continues
    const copy = json(eager);
    const lazyVarsRef = lazy.variables;

    // Run far past several compactions (limit 3 → compaction every 3 drops).
    interp.runFor(40);
    const mid = interp.getState();
    interp.run();
    const end = interp.getState();

    expect(json(eager)).toEqual(copy);
    expect(json(lazy)).toEqual(copy);
    expect(lazy.variables).toBe(lazyVarsRef);
    expect(copy.steps).toBe(7);
    expect(copy.trace.map((t) => t.step)).toEqual([5, 6, 7]);
    expect(end.status).toBe('completed');
    expect(mid.steps).toBe(47);
    expect(end.steps).toBe(loopSteps(50));
  });

  it('every per-step snapshot equals its JSON copy taken at the time (small limits)', () => {
    const g = generateProgram(12345);
    const interp = createInterpreter(countingLoop(30), { traceLimit: 2, outputLimit: 2 });
    const kept: { state: ExecutionState; copy: unknown }[] = [];
    while (!interp.isFinished()) {
      const s = interp.step();
      kept.push({ state: s, copy: json(s) });
      kept.push({ state: interp.getState(), copy: json(interp.getState()) });
    }
    for (const { state, copy } of kept) expect(json(state)).toEqual(copy);
    // And for a generated program with default limits.
    const i2 = createInterpreter(g, { maxSteps: 200 });
    const snaps: { state: ExecutionState; copy: unknown }[] = [];
    while (!i2.isFinished()) {
      snaps.push({ state: i2.getState(), copy: json(i2.getState()) });
      i2.step();
    }
    for (const { state, copy } of snaps) expect(json(state)).toEqual(copy);
  });

  it('mutating a snapshot does not affect the machine', () => {
    const interp = createInterpreter(countingLoop(3));
    interp.runFor(4);
    const s = interp.getState();
    (s.variables as Record<string, Value>)['i'] = 999;
    try {
      (s.output as unknown as unknown[]).length = 0;
    } catch {
      /* frozen arrays are fine too */
    }
    const final = interp.run();
    expect(final.variables).toEqual({ i: 3 });
    expect(final.output.map((l) => l.text)).toEqual(['0', '1', '2']);
  });
});

describe('stepping granularity', () => {
  const programs: [string, Graph][] = [
    ['countingLoop(25)', countingLoop(25)],
    ...[1, 2, 3, 42, 99, 777, 4096, 9999].map((s): [string, Graph] => [`generated #${s}`, generateProgram(s)]),
  ];

  it.each(programs)('step() repeatedly equals run(): %s', (_name, g) => {
    for (const opts of [{ maxSteps: 300 }, { maxSteps: 300, traceLimit: 4, outputLimit: 2 }]) {
      const expected = createInterpreter(g, opts).run();
      const interp = createInterpreter(g, opts);
      let guard = 0;
      while (!interp.isFinished()) {
        interp.step();
        if (++guard > 1000) throw new Error('did not finish');
      }
      expect(interp.getState()).toEqual(expected);
      // step() after finishing is a no-op.
      expect(interp.step()).toEqual(expected);
    }
  });

  it.each(programs)('runFor(n) executes at most n steps and resumes to the run() state: %s', (_name, g) => {
    const expected = runGraph(g, { maxSteps: 300 });
    for (const n of [1, 2, 3, 7, 50, 1000]) {
      const interp = createInterpreter(g, { maxSteps: 300 });
      let prev = interp.getState().steps;
      let guard = 0;
      while (!interp.isFinished()) {
        const s = interp.runFor(n);
        expect(s.steps - prev).toBeLessThanOrEqual(n);
        expect(s.steps - prev).toBeGreaterThanOrEqual(0);
        if (!interp.isFinished()) expect(s.steps - prev).toBe(n); // a slice only stops early when finished
        prev = s.steps;
        if (++guard > 1000) throw new Error('did not finish');
      }
      expect(interp.getState()).toEqual(expected);
    }
  });

  it('runFor(0) does nothing; isFinished reflects the status', () => {
    const interp = createInterpreter(countingLoop(2));
    expect(interp.isFinished()).toBe(false);
    expect(interp.getState().status).toBe('ready');
    expect(interp.getState().currentNode).toBe('entry');
    expect(interp.runFor(0).steps).toBe(0);
    expect(interp.runFor(3).steps).toBe(3);
    expect(interp.getState().status).toBe('running');
    interp.run();
    expect(interp.isFinished()).toBe(true);
    expect(interp.getState().currentNode).toBeNull();
    expect(interp.runFor(5).steps).toBe(loopSteps(2));
  });

  it('an invalid graph is finished immediately', () => {
    const interp = createInterpreter(createGraph());
    expect(interp.getState().status).toBe('invalid');
    expect(interp.isFinished()).toBe(true);
    expect(interp.runFor(10).steps).toBe(0);
  });
});

describe('input evaluation order', () => {
  function build(): {
    g: Graph;
    add: (type: string, config?: Record<string, Value>) => string;
    wire: (from: string, to: string, port: string, fromPort?: string) => void;
  } {
    let g = createGraph('order');
    const api = {
      get g() {
        return g;
      },
      add(type: string, config?: Record<string, Value>) {
        const r = addNode(g, type, { x: 0, y: 0 }, undefined, config);
        if (!r.ok) throw new Error(r.error);
        g = r.value.graph;
        return r.value.nodeId;
      },
      wire(from: string, to: string, port: string, fromPort = 'out') {
        const r = connect(g, { node: from, port: fromPort }, { node: to, port });
        if (!r.ok) throw new Error(r.error);
        g = r.value.graph;
      },
    };
    return api;
  }

  /** print( arith(add, a = <A>, b = <B>) ) where A, B are built by callbacks. */
  function program(makeA: (b: ReturnType<typeof build>) => string, makeB: (b: ReturnType<typeof build>) => string) {
    const b = build();
    const entry = b.add('flow.entry');
    const top = b.add('math.arithmetic', { op: 'add' });
    const a = makeA(b);
    const bb = makeB(b);
    b.wire(a, top, 'a');
    b.wire(bb, top, 'b');
    const pr = b.add('io.print');
    b.wire(top, pr, 'value');
    b.wire(entry, pr, 'in', 'next');
    expect(validateGraph(b.g).valid).toBe(true);
    return { g: b.g, a, b: bb };
  }
  const divZero = (op: 'div' | 'mod') => (b: ReturnType<typeof build>) => {
    const n = b.add('math.arithmetic', { op });
    b.wire(b.add('value.number', { value: 3 }), n, 'a');
    b.wire(b.add('value.number', { value: 0 }), n, 'b');
    return n;
  };

  it('when several inputs fail, the error comes from the first failing port (a before b)', () => {
    const { g, a } = program(divZero('div'), divZero('mod'));
    const s = runGraph(g);
    expect(s.status).toBe('error');
    expect(s.error).toMatchObject({ code: 'DIVISION_BY_ZERO', nodeId: a, message: 'Division by zero' });
    expect(s.output).toEqual([]);
    expect(s.trace).toHaveLength(2);
    expect(s.trace[1]!.exitPort).toBeNull();
  });

  it('input b is blamed when only b fails, and depth-first order beats tree depth', () => {
    const ok3 = (b: ReturnType<typeof build>) => b.add('value.number', { value: 3 });
    const r1 = program(ok3, divZero('mod'));
    expect(runGraph(r1.g).error).toMatchObject({ code: 'DIVISION_BY_ZERO', nodeId: r1.b, message: 'Modulo by zero' });

    // a = 1 + (2 + (3 / 0))  (failure 3 levels deep)   b = 5 mod 0 (shallow)
    let deepFail = '';
    const r2 = program((b) => {
      deepFail = divZero('div')(b);
      let cur = deepFail;
      for (let k = 0; k < 2; k++) {
        const n = b.add('math.arithmetic', { op: 'add' });
        b.wire(b.add('value.number', { value: k }), n, 'a');
        b.wire(cur, n, 'b');
        cur = n;
      }
      return cur;
    }, divZero('mod'));
    expect(runGraph(r2.g).error).toMatchObject({ code: 'DIVISION_BY_ZERO', nodeId: deepFail });
  });
});

describe('options', () => {
  const g = countingLoop(3);
  it.each([
    ['maxSteps', 0],
    ['maxSteps', -1],
    ['maxSteps', 1.5],
    ['maxSteps', Number.NaN],
    ['maxSteps', Number.POSITIVE_INFINITY],
    ['traceLimit', 0],
    ['traceLimit', -3],
    ['traceLimit', 2.5],
    ['traceLimit', Number.NaN],
    ['outputLimit', 0],
    ['outputLimit', -1],
    ['outputLimit', 0.5],
    ['outputLimit', Number.POSITIVE_INFINITY],
  ])('%s = %s throws RangeError', (key, value) => {
    expect(() => createInterpreter(g, { [key]: value })).toThrow(RangeError);
    expect(() => runGraph(g, { [key]: value })).toThrow(RangeError);
  });

  it('limit 1 is allowed', () => {
    const s = runGraph(g, { traceLimit: 1, outputLimit: 1 });
    expect(s.trace).toHaveLength(1);
    expect(s.output.map((l) => l.text)).toEqual(['2']);
  });
});

describe('scale', () => {
  it('runs a 20,000-deep data chain', () => {
    const g = deepDataChain(20_000);
    expect(validateGraph(g).valid).toBe(true);
    const s = runGraph(g);
    expect(s.status).toBe('completed');
    expect(s.output.map((l) => l.text)).toEqual(['20000']);
  });

  it('getState()/step() cost does not grow with run length (not quadratic)', () => {
    const n = 70_000; // 210,002 steps
    const interp = createInterpreter(countingLoop(n), { maxSteps: 1_000_000 });
    const time = (k: number) => {
      const t0 = performance.now();
      for (let i = 0; i < k; i++) interp.step();
      return performance.now() - t0;
    };
    time(5_000); // warm-up
    const early = time(20_000);
    interp.runFor(150_000); // far into the run: trace at its 100k cap, output ~58k lines
    const late = time(20_000);
    process.stdout.write(`[machine] 20k step() early ${early.toFixed(1)} ms, late ${late.toFixed(1)} ms\n`);
    // Copying the logs on every step would make `late` thousands of times slower.
    expect(late).toBeLessThan(early * 10 + 100);
    expect(interp.run().status).toBe('completed');
  }, 30_000);
});
