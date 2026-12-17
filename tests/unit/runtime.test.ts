import { describe, expect, it } from 'vitest';
import {
  createInterpreter,
  DEFAULT_MAX_STEPS,
  parseProject,
  runGraph,
  serializeProject,
  type ExecutionState,
  type Graph,
} from '../../src/core';
import { GraphBuilder, countingLoop, printProgram, texts, unwrap } from './helpers';

function arith(op: string, a: number, b: number) {
  return printProgram((g) => g.arith(op, g.num(a), g.num(b)));
}

describe('arithmetic', () => {
  it.each([
    ['add', 2, 3, 5],
    ['add', -1.5, 0.25, -1.25],
    ['sub', 2, 3, -1],
    ['mul', -4, 2.5, -10],
    ['div', 7, 2, 3.5],
    ['div', -9, 3, -3],
    ['mod', 7, 3, 1],
    ['mod', -7, 3, -1],
    ['mod', 7, -3, 1],
    ['mod', -7, -3, -1],
    ['mod', 5.5, 2, 1.5],
  ])('%s(%d, %d) = %d', (op, a, b, expected) => {
    const { state, printId } = arith(op, a, b);
    expect(state.status).toBe('completed');
    expect(state.error).toBeNull();
    expect(state.output).toHaveLength(1);
    expect(state.output[0]!.value).toBe(expected);
    expect(state.output[0]!.nodeId).toBe(printId);
    expect(state.output[0]!.text).toBe(String(expected));
  });

  it.each(['div', 'mod'])('%s by zero raises DIVISION_BY_ZERO attributed to the arithmetic node', (op) => {
    const { state, producer } = arith(op, 1, 0);
    expect(state.status).toBe('error');
    expect(state.error).toMatchObject({ code: 'DIVISION_BY_ZERO', nodeId: producer });
    expect(typeof state.error!.message).toBe('string');
    expect(state.output).toEqual([]);
  });

  it('0 / 0 raises DIVISION_BY_ZERO (not NaN)', () => {
    expect(arith('div', 0, 0).state.error?.code).toBe('DIVISION_BY_ZERO');
  });

  it('overflow to Infinity raises NON_FINITE_RESULT', () => {
    const { state, producer } = arith('mul', 1e308, 10);
    expect(state.status).toBe('error');
    expect(state.error).toMatchObject({ code: 'NON_FINITE_RESULT', nodeId: producer });
  });

  it('negative overflow and add overflow raise NON_FINITE_RESULT', () => {
    expect(arith('mul', -1e308, 10).state.error?.code).toBe('NON_FINITE_RESULT');
    expect(arith('add', 1.7e308, 1.7e308).state.error?.code).toBe('NON_FINITE_RESULT');
    expect(arith('div', 1e308, 1e-10).state.error?.code).toBe('NON_FINITE_RESULT');
  });

  it('nested arithmetic evaluates correctly: (2 + 3) * (10 - 4) = 30', () => {
    const { state } = printProgram((g) => g.arith('mul', g.arith('add', g.num(2), g.num(3)), g.arith('sub', g.num(10), g.num(4))));
    expect(texts(state)).toEqual(['30']);
  });
});

describe('comparisons', () => {
  const cases: [string, number, number, boolean][] = [
    ['eq', 3, 3, true],
    ['eq', 3, 4, false],
    ['neq', 3, 4, true],
    ['neq', 3, 3, false],
    ['lt', 2, 3, true],
    ['lt', 3, 3, false],
    ['lte', 3, 3, true],
    ['lte', 4, 3, false],
    ['gt', 4, 3, true],
    ['gt', 3, 3, false],
    ['gte', 3, 3, true],
    ['gte', 2, 3, false],
    ['eq', 0, -0, true],
  ];
  it.each(cases)('%s(%d, %d) = %s', (op, a, b, expected) => {
    const { state } = printProgram((g) => g.compare(op, g.num(a), g.num(b)));
    expect(state.status).toBe('completed');
    expect(state.output[0]!.value).toBe(expected);
    expect(state.output[0]!.text).toBe(String(expected));
  });
});

describe('print formatting', () => {
  it('-0 prints as 0', () => {
    expect(texts(printProgram((g) => g.num(-0)).state)).toEqual(['0']);
    expect(texts(printProgram((g) => g.arith('mul', g.num(0), g.num(-1))).state)).toEqual(['0']);
  });

  it('floats use JavaScript String(n)', () => {
    expect(texts(printProgram((g) => g.arith('add', g.num(0.1), g.num(0.2))).state)).toEqual(['0.30000000000000004']);
    expect(texts(printProgram((g) => g.num(1e21)).state)).toEqual(['1e+21']);
    expect(texts(printProgram((g) => g.num(-2.5)).state)).toEqual(['-2.5']);
    expect(texts(printProgram((g) => g.num(1e-7)).state)).toEqual(['1e-7']);
    expect(texts(printProgram((g) => g.arith('div', g.num(1), g.num(3))).state)).toEqual([String(1 / 3)]);
  });

  it('booleans print as true/false', () => {
    expect(texts(printProgram((g) => g.compare('lt', g.num(1), g.num(2))).state)).toEqual(['true']);
    expect(texts(printProgram((g) => g.compare('gt', g.num(1), g.num(2))).state)).toEqual(['false']);
  });

  it('strings print verbatim', () => {
    for (const s of ['hello', '', '  padded  ', 'line1\nline2', '"quoted"', 'ünïcødé ✓', '0.10']) {
      const { state } = printProgram((g) => g.str(s));
      expect(state.output).toHaveLength(1);
      expect(state.output[0]!.text).toBe(s);
      expect(state.output[0]!.value).toBe(s);
    }
  });

  it('output lines record the step number', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p1 = b.print(b.str('a'));
    const p2 = b.print(b.str('b'));
    b.chain(e, p1, p2);
    const s = runGraph(b.graph);
    expect(s.output).toEqual([
      { step: 2, nodeId: p1, text: 'a', value: 'a' },
      { step: 3, nodeId: p2, text: 'b', value: 'b' },
    ]);
  });
});

describe('variables', () => {
  it('initial values are visible and final values are reported in state.variables', () => {
    const b = new GraphBuilder();
    b.variable('n', 'number', 7).variable('s', 'string', 'hi').variable('f', 'boolean', true);
    const e = b.entry();
    const p1 = b.print(b.get('n'));
    const p2 = b.print(b.get('s'));
    const p3 = b.print(b.get('f'));
    b.chain(e, p1, p2, p3);
    const st = runGraph(b.graph);
    expect(texts(st)).toEqual(['7', 'hi', 'true']);
    expect(st.variables).toEqual({ n: 7, s: 'hi', f: true });
  });

  it('assignment then retrieval', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 1).variable('msg', 'string', '');
    const e = b.entry();
    const s1 = b.set('x', b.arith('mul', b.get('x'), b.num(10)));
    const s2 = b.set('msg', b.str('done'));
    const p = b.print(b.get('x'));
    const p2 = b.print(b.get('msg'));
    b.chain(e, s1, s2, p, p2);
    const st = runGraph(b.graph);
    expect(st.status).toBe('completed');
    expect(texts(st)).toEqual(['10', 'done']);
    expect(st.variables).toEqual({ x: 10, msg: 'done' });
  });

  it('a later Set sees the value written by an earlier Set (per-step re-evaluation)', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    const e = b.entry();
    const inc = () => b.set('x', b.arith('add', b.get('x'), b.num(1)));
    const s1 = inc();
    const p1 = b.print(b.get('x'));
    const s2 = inc();
    const p2 = b.print(b.get('x'));
    b.chain(e, s1, p1, s2, p2);
    expect(texts(runGraph(b.graph))).toEqual(['1', '2']);
  });

  it('a single Get node shared by several steps is re-read each step', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 0);
    const e = b.entry();
    const get = b.get('x');
    const p1 = b.print(get);
    const s = b.set('x', b.arith('add', get, b.num(5)));
    const p2 = b.print(get);
    b.chain(e, p1, s, p2);
    expect(texts(runGraph(b.graph))).toEqual(['0', '5']);
  });

  it('variables are reset to initial values on each run', () => {
    const g = countingLoop(3);
    expect(runGraph(g).variables).toEqual({ i: 3 });
    expect(runGraph(g).variables).toEqual({ i: 3 });
  });
});

describe('conditionals', () => {
  function branchProgram(cond: boolean, connectFalse = true) {
    const b = new GraphBuilder();
    const e = b.entry();
    const br = b.branch(b.compare(cond ? 'lt' : 'gt', b.num(1), b.num(2)));
    const t = b.print(b.str('T'));
    const f = b.print(b.str('F'));
    const after = b.print(b.str('after'));
    b.exec(e, br);
    b.exec(br, t, 'true');
    if (connectFalse) b.exec(br, f, 'false');
    b.exec(t, after);
    if (connectFalse) b.exec(f, after);
    return { graph: b.graph, br };
  }

  it('takes the true branch', () => {
    const { graph, br } = branchProgram(true);
    const s = runGraph(graph);
    expect(texts(s)).toEqual(['T', 'after']);
    expect(s.trace.find((t) => t.nodeId === br)).toMatchObject({ exitPort: 'true', inputs: { condition: true } });
  });

  it('takes the false branch', () => {
    const { graph, br } = branchProgram(false);
    const s = runGraph(graph);
    expect(texts(s)).toEqual(['F', 'after']);
    expect(s.trace.find((t) => t.nodeId === br)).toMatchObject({ exitPort: 'false', inputs: { condition: false } });
  });

  it('an unconnected branch output ends the program normally', () => {
    const { graph } = branchProgram(false, false);
    const s = runGraph(graph);
    expect(s.status).toBe('completed');
    expect(s.error).toBeNull();
    expect(s.output).toEqual([]);
    expect(s.steps).toBe(2);
    expect(s.currentNode).toBeNull();
  });

  it('a lone entry completes in one step', () => {
    const b = new GraphBuilder();
    b.entry();
    const s = runGraph(b.graph);
    expect(s.status).toBe('completed');
    expect(s.steps).toBe(1);
    expect(s.trace).toHaveLength(1);
  });
});

describe('loops', () => {
  it('counting loop prints 0..4 and ends with i = 5', () => {
    const s = runGraph(countingLoop(5));
    expect(s.status).toBe('completed');
    expect(texts(s)).toEqual(['0', '1', '2', '3', '4']);
    expect(s.variables).toEqual({ i: 5 });
    // entry + 5 × (branch, print, set) + final branch
    expect(s.steps).toBe(1 + 5 * 3 + 1);
    expect(s.trace).toHaveLength(s.steps);
    expect(s.trace.map((t) => t.step)).toEqual(Array.from({ length: s.steps }, (_, i) => i + 1));
  });

  it('zero-iteration loop', () => {
    const s = runGraph(countingLoop(0));
    expect(s.status).toBe('completed');
    expect(s.output).toEqual([]);
    expect(s.variables).toEqual({ i: 0 });
  });

  it('one pure node feeding two inputs (memoisation) still gives correct values each iteration', () => {
    const b = new GraphBuilder('double');
    b.variable('i', 'number', 0);
    const e = b.entry();
    const gi = b.get('i');
    const br = b.branch(b.compare('lt', gi, b.num(4)));
    const doubled = b.arith('add', gi, gi);
    const p = b.print(doubled);
    const inc = b.set('i', b.arith('add', gi, b.num(1)));
    b.exec(e, br);
    b.exec(br, p, 'true');
    b.exec(p, inc);
    b.exec(inc, br);
    const s = runGraph(b.graph);
    expect(texts(s)).toEqual(['0', '2', '4', '6']);
    expect(s.variables).toEqual({ i: 4 });
  });

  it('a pure node shared by consecutive steps is re-evaluated in each step (x=3; x=x*x; print x*x → 81)', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 3);
    const e = b.entry();
    const sq = b.arith('mul', b.get('x'), b.get('x'));
    const s = b.set('x', sq);
    const p = b.print(sq);
    b.chain(e, s, p);
    expect(texts(runGraph(b.graph))).toEqual(['81']);
  });

  it('trace records inputs for each step', () => {
    const s = runGraph(countingLoop(2));
    const prints = s.trace.filter((t) => t.nodeType === 'io.print');
    expect(prints.map((t) => t.inputs)).toEqual([{ value: 0 }, { value: 1 }]);
    for (const t of prints) expect(t.exitPort).toBe('next');
    expect(s.trace[0]).toMatchObject({ step: 1, nodeType: 'flow.entry', exitPort: 'next' });
  });
});

function infiniteLoop(): { graph: Graph; p1: string } {
  const b = new GraphBuilder();
  const e = b.entry();
  const p1 = b.print(b.str('tick'));
  const p2 = b.print(b.str('tock'));
  b.chain(e, p1, p2);
  b.exec(p2, p1);
  return { graph: b.graph, p1 };
}

/** entry → print → print: needs exactly 3 steps. */
function threeSteps(): Graph {
  const b = new GraphBuilder();
  const e = b.entry();
  b.chain(e, b.print(b.num(1)), b.print(b.num(2)));
  return b.graph;
}

describe('step limits', () => {
  it('infinite loop stops with step_limit and STEP_LIMIT error', () => {
    const { graph } = infiniteLoop();
    const s = runGraph(graph, { maxSteps: 50 });
    expect(s.status).toBe('step_limit');
    expect(s.error?.code).toBe('STEP_LIMIT');
    expect(s.steps).toBe(50);
    expect(s.output).toHaveLength(49);
  });

  it('default limit is 10000', () => {
    expect(DEFAULT_MAX_STEPS).toBe(10000);
    const s = runGraph(infiniteLoop().graph);
    expect(s.status).toBe('step_limit');
    expect(s.steps).toBe(10000);
  });

  it('a program needing exactly maxSteps steps completes normally', () => {
    const s = runGraph(threeSteps(), { maxSteps: 3 });
    expect(s.status).toBe('completed');
    expect(s.error).toBeNull();
    expect(s.steps).toBe(3);
  });

  it('a program needing maxSteps + 1 steps hits the limit', () => {
    const s = runGraph(threeSteps(), { maxSteps: 2 });
    expect(s.status).toBe('step_limit');
    expect(s.error?.code).toBe('STEP_LIMIT');
    expect(s.steps).toBe(2);
    expect(texts(s)).toEqual(['1']);
  });

  it('counting loop with exact budget completes', () => {
    expect(runGraph(countingLoop(5), { maxSteps: 17 }).status).toBe('completed');
    expect(runGraph(countingLoop(5), { maxSteps: 16 }).status).toBe('step_limit');
  });

  it.each([-1, 1.5, NaN, Infinity, -Infinity])('invalid maxSteps %d throws', (maxSteps) => {
    expect(() => runGraph(threeSteps(), { maxSteps })).toThrow();
  });
});

describe('invalid graphs never run', () => {
  it('status invalid, no output, diagnostics attached', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    const p = b.print(); // missing input on a live node
    b.exec(e, p);
    const s = runGraph(b.graph);
    expect(s.status).toBe('invalid');
    expect(s.output).toEqual([]);
    expect(s.trace).toEqual([]);
    expect(s.steps).toBe(0);
    expect(s.diagnostics.some((d) => d.severity === 'error' && d.code === 'MISSING_INPUT')).toBe(true);
  });

  it('a graph with no entry is invalid', () => {
    const b = new GraphBuilder();
    b.print(b.num(1));
    const s = runGraph(b.graph);
    expect(s.status).toBe('invalid');
    expect(s.diagnostics.map((d) => d.code)).toContain('NO_ENTRY');
  });

  it('step() on an invalid graph is a no-op', () => {
    const b = new GraphBuilder();
    b.chain(b.entry(), b.print());
    const interp = createInterpreter(b.graph);
    const s0 = interp.getState();
    expect(s0.status).toBe('invalid');
    expect(interp.step()).toEqual(s0);
    expect(interp.run()).toEqual(s0);
  });

  it('warnings do not block execution and are attached', () => {
    const b = new GraphBuilder();
    const e = b.entry();
    b.chain(e, b.print(b.num(1)));
    b.print(); // unreachable + dead missing input: warnings only
    const s = runGraph(b.graph);
    expect(s.status).toBe('completed');
    expect(texts(s)).toEqual(['1']);
  });
});

describe('runtime errors', () => {
  it('output produced before the error is retained; failing node has exitPort null', () => {
    const b = new GraphBuilder();
    b.variable('x', 'number', 1);
    const e = b.entry();
    const p1 = b.print(b.str('before'));
    const s1 = b.set('x', b.num(42));
    const div = b.arith('div', b.num(1), b.num(0));
    const p2 = b.print(div);
    const p3 = b.print(b.str('after'));
    b.chain(e, p1, s1, p2, p3);
    const s = runGraph(b.graph);
    expect(s.status).toBe('error');
    expect(texts(s)).toEqual(['before']);
    expect(s.error).toMatchObject({ code: 'DIVISION_BY_ZERO', nodeId: div });
    expect(s.variables).toEqual({ x: 42 });
    expect(s.steps).toBe(4);
    const last = s.trace[s.trace.length - 1]!;
    expect(last).toMatchObject({ step: 4, nodeId: p2, nodeType: 'io.print', exitPort: null });
    expect(s.trace.slice(0, -1).every((t) => t.exitPort !== null)).toBe(true);
  });

  it('step after an error is a no-op', () => {
    const { graph } = printProgram((g) => g.arith('mod', g.num(1), g.num(0)));
    const interp = createInterpreter(graph);
    const s = interp.run();
    expect(s.status).toBe('error');
    expect(interp.step()).toEqual(s);
  });
});

describe('step() API', () => {
  it('initial state is ready with zero steps and initial variables', () => {
    const g = countingLoop(2);
    const s = createInterpreter(g).getState();
    expect(s.status).toBe('ready');
    expect(s.steps).toBe(0);
    expect(s.variables).toEqual({ i: 0 });
    expect(s.output).toEqual([]);
    expect(s.trace).toEqual([]);
    expect(s.error).toBeNull();
  });

  it('initial (ready) state points currentNode at the entry node', () => {
    const g = countingLoop(2);
    const entryId = g.nodes.find((n) => n.type === 'flow.entry')!.id;
    const s = createInterpreter(g).getState();
    // Regression: the ready state used to report null before the first step.
    expect(s.currentNode).toBe(entryId);
  });

  it('stepping one at a time yields the same final state as run()', () => {
    const g = countingLoop(4);
    const expected = runGraph(g);
    const interp = createInterpreter(g);
    let s: ExecutionState = interp.getState();
    let n = 0;
    while (s.status === 'ready' || s.status === 'running') {
      const before = s.steps;
      s = interp.step();
      n++;
      expect(s.steps).toBe(before + 1);
      expect(n).toBeLessThan(1000);
    }
    expect(s).toEqual(expected);
    expect(n).toBe(expected.steps);
  });

  it('intermediate states are running and currentNode is the next node to execute', () => {
    const g = threeSteps();
    const interp = createInterpreter(g);
    const s1 = interp.step();
    expect(s1.status).toBe('running');
    expect(s1.steps).toBe(1);
    expect(s1.currentNode).not.toBeNull();
    const s2 = interp.step();
    expect(s2.trace[1]!.nodeId).toBe(s1.currentNode);
  });

  it('step after completion is a no-op', () => {
    const interp = createInterpreter(threeSteps());
    const done = interp.run();
    expect(done.status).toBe('completed');
    expect(done.currentNode).toBeNull();
    expect(interp.step()).toEqual(done);
    expect(interp.run()).toEqual(done);
    expect(interp.getState()).toEqual(done);
  });

  it('getState returns a snapshot unaffected by later steps', () => {
    const interp = createInterpreter(threeSteps());
    const s0 = interp.getState();
    const copy = structuredClone(s0);
    interp.run();
    expect(s0).toEqual(copy);
  });

  it('step limit is also enforced when stepping', () => {
    const interp = createInterpreter(infiniteLoop().graph, { maxSteps: 5 });
    let s = interp.getState();
    for (let k = 0; k < 20; k++) s = interp.step();
    expect(s.status).toBe('step_limit');
    expect(s.steps).toBe(5);
    expect(s).toEqual(runGraph(infiniteLoop().graph, { maxSteps: 5 }));
  });
});

describe('determinism', () => {
  function program(): Graph {
    const b = new GraphBuilder('det');
    b.variable('i', 'number', 0).variable('acc', 'number', 1);
    const e = b.entry();
    const gi = b.get('i');
    const br = b.branch(b.compare('lt', gi, b.num(6)));
    const setAcc = b.set('acc', b.arith('mul', b.get('acc'), b.arith('add', gi, b.num(0.5))));
    const p = b.print(b.get('acc'));
    const inc = b.set('i', b.arith('add', gi, b.num(1)));
    const done = b.print(b.str('done'));
    b.exec(e, br);
    b.exec(br, setAcc, 'true');
    b.exec(br, done, 'false');
    b.chain(setAcc, p, inc);
    b.exec(inc, br);
    return b.graph;
  }

  it('the same graph run many times yields deep-equal state including trace', () => {
    const g = program();
    const first = runGraph(g);
    expect(first.status).toBe('completed');
    for (let k = 0; k < 25; k++) expect(runGraph(g)).toEqual(first);
  });

  it('a graph rebuilt from scratch yields identical state', () => {
    expect(runGraph(program())).toEqual(runGraph(program()));
  });

  it('a graph round-tripped through serialization yields identical state', () => {
    const g = program();
    const loaded = unwrap(parseProject(serializeProject(g, '2026-01-01T00:00:00.000Z'))).graph;
    expect(runGraph(loaded)).toEqual(runGraph(g));
    expect(runGraph(countingLoop(3))).toEqual(runGraph(unwrap(parseProject(serializeProject(countingLoop(3)))).graph));
  });

  it('error and step-limit outcomes are deterministic too', () => {
    const { graph } = arith('div', 1, 0);
    expect(runGraph(graph)).toEqual(runGraph(graph));
    const inf = infiniteLoop().graph;
    expect(runGraph(inf, { maxSteps: 30 })).toEqual(runGraph(inf, { maxSteps: 30 }));
  });
});
