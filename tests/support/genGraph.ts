/**
 * Deterministic, seeded generator of VALID-BY-CONSTRUCTION FLOW programs, built
 * only with the public editing operations (createGraph, addVariable, addNode,
 * connect, updateNodeConfig). Every generated graph is checked with
 * validateGraph; an invalid one is a generator bug and throws.
 *
 * Shape of a program:
 *  - 1–4 declared variables of mixed types (number / string / boolean);
 *  - an exec spine from Program Entry of Print / Set Variable / Branch nodes.
 *    Each exec output goes to the next node, skips forward (arms rejoin),
 *    ends the program, or jumps back to an earlier exec node (a loop);
 *    some programs contain an explicit counter loop (v = v + 1; branch v < k);
 *  - every data input is wired to a freshly generated typed expression tree
 *    (depth ≤ maxDepth) of Number / String constants, Arithmetic (all ops, so
 *    DIVISION_BY_ZERO / NON_FINITE_RESULT happen at runtime sometimes), Compare
 *    and Get Variable; pure nodes are occasionally shared by two consumers to
 *    exercise per-step memoisation.
 */
import * as fc from 'fast-check';
import {
  addNode,
  addVariable,
  connect,
  createGraph,
  updateNodeConfig,
  validateGraph,
  type Graph,
  type Value,
  type ValueType,
} from '../../src/core';

/** mulberry32: tiny, fast, deterministic 32-bit PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GenOptions {
  /** Max exec nodes in the spine (excluding entry). Default 12. */
  maxExec?: number;
  /** Max expression depth. Default 3. */
  maxDepth?: number;
  /**
   * Probability of appending unreachable exec nodes (valid, but carrying
   * UNREACHABLE warnings) and unused pure nodes. Default 0 (corpus unchanged).
   */
  deadNodes?: number;
}

const ARITH_OPS = ['add', 'sub', 'mul', 'div', 'mod'] as const;
const COMPARE_OPS = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte'] as const;
const STRINGS = ['', 'a', 'hello', 'x y', '0', 'true', 'ünï'];
const NUMBERS = [0, 1, 2, 3, -1, -2, 5, 7, 10, 0.5, -0.25, 100, 1e6];

export function generateProgram(seed: number, opts: GenOptions = {}): Graph {
  const maxExec = opts.maxExec ?? 12;
  const maxDepth = opts.maxDepth ?? 3;
  const rnd = mulberry32(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const chance = (p: number) => rnd() < p;

  let g = createGraph(`gen-${seed}`);
  let x = 0;
  const add = (type: string, config?: Record<string, Value>): string => {
    const r = addNode(g, type, { x: (x += 10), y: 0 });
    if (!r.ok) throw new Error(`generator: addNode(${type}) failed: ${r.error}`);
    g = r.value.graph;
    if (config) g = updateNodeConfig(g, r.value.nodeId, config);
    return r.value.nodeId;
  };
  const wire = (from: string, fromPort: string, to: string, toPort: string): void => {
    const r = connect(g, { node: from, port: fromPort }, { node: to, port: toPort });
    if (!r.ok) throw new Error(`generator: connect ${from}.${fromPort} -> ${to}.${toPort} failed: ${r.error}`);
    g = r.value.graph;
  };

  // ---- variables
  const vars: { name: string; type: ValueType }[] = [];
  const nVars = int(1, 4);
  for (let i = 0; i < nVars; i++) {
    const type = pick(['number', 'number', 'string', 'boolean'] as const);
    const initial: Value = type === 'number' ? pick(NUMBERS) : type === 'string' ? pick(STRINGS) : chance(0.5);
    const r = addVariable(g, { name: `v${i}`, type, initial });
    if (!r.ok) throw new Error(`generator: addVariable failed: ${r.error}`);
    g = r.value;
    vars.push({ name: `v${i}`, type });
  }
  const varsOf = (t: ValueType) => vars.filter((v) => v.type === t);

  // ---- expressions
  const pool: Record<ValueType, string[]> = { number: [], string: [], boolean: [] };
  const remember = (t: ValueType, id: string): string => {
    pool[t].push(id);
    return id;
  };

  const expr = (t: ValueType, depth: number): string => {
    // Share an already-built pure node (memoisation within a step).
    if (pool[t].length > 0 && chance(0.12)) return pick(pool[t]);
    const leaf = depth >= maxDepth || chance(0.3);
    const getVar = varsOf(t).length > 0 && chance(leaf ? 0.45 : 0.15);
    if (getVar) return remember(t, add('var.get', { variable: pick(varsOf(t)).name }));
    switch (t) {
      case 'number': {
        if (leaf) return remember(t, add('value.number', { value: pick(NUMBERS) }));
        const id = add('math.arithmetic', { op: pick(ARITH_OPS) });
        wire(expr('number', depth + 1), 'out', id, 'a');
        wire(expr('number', depth + 1), 'out', id, 'b');
        return remember(t, id);
      }
      case 'string':
        return remember(t, add('value.string', { value: pick(STRINGS) }));
      case 'boolean': {
        const id = add('logic.compare', { op: pick(COMPARE_OPS) });
        wire(expr('number', depth + 1), 'out', id, 'a');
        wire(expr('number', depth + 1), 'out', id, 'b');
        return remember(t, id);
      }
    }
  };

  // ---- exec spine
  const entry = add('flow.entry');
  type ExecNode = { id: string; outs: string[] };
  const spine: ExecNode[] = [];
  const nExec = int(1, maxExec);
  for (let i = 0; i < nExec; i++) {
    const kind = pick(['print', 'print', 'set', 'set', 'branch'] as const);
    if (kind === 'print') {
      const id = add('io.print');
      wire(expr(pick(['number', 'number', 'string', 'boolean'] as const), 0), 'out', id, 'value');
      spine.push({ id, outs: ['next'] });
    } else if (kind === 'set') {
      const v = pick(vars);
      const id = add('var.set', { variable: v.name });
      wire(expr(v.type, 0), 'out', id, 'value');
      spine.push({ id, outs: ['next'] });
    } else {
      const id = add('flow.branch');
      wire(expr('boolean', 0), 'out', id, 'condition');
      spine.push({ id, outs: ['true', 'false'] });
    }
  }

  // Optional explicit counter loop appended to the spine: c = c + 1; if c < k goto loopStart.
  const counter = varsOf('number')[0];
  let loopBack: { branch: string; target: number } | null = null;
  if (counter && spine.length > 0 && chance(0.35)) {
    const inc = add('var.set', { variable: counter.name });
    const sum = add('math.arithmetic', { op: 'add' });
    wire(add('var.get', { variable: counter.name }), 'out', sum, 'a');
    wire(add('value.number', { value: 1 }), 'out', sum, 'b');
    wire(sum, 'out', inc, 'value');
    const br = add('flow.branch');
    const cmp = add('logic.compare', { op: 'lt' });
    wire(add('var.get', { variable: counter.name }), 'out', cmp, 'a');
    wire(add('value.number', { value: int(1, 30) }), 'out', cmp, 'b');
    wire(cmp, 'out', br, 'condition');
    spine.push({ id: inc, outs: ['next'] });
    spine.push({ id: br, outs: [] }); // wired below
    loopBack = { branch: br, target: int(0, spine.length - 3) };
  }

  wire(entry, 'next', spine[0]!.id, 'in');
  spine.forEach((node, i) => {
    node.outs.forEach((port, k) => {
      const r = rnd();
      if (k === 0 && r < 0.7) {
        if (i + 1 < spine.length) wire(node.id, port, spine[i + 1]!.id, 'in');
      } else if (r < 0.8 && i + 2 < spine.length) {
        wire(node.id, port, spine[int(i + 2, spine.length - 1)]!.id, 'in'); // skip forward / rejoin
      } else if (r < 0.92 && i > 0) {
        wire(node.id, port, spine[int(0, i)]!.id, 'in'); // back-edge (loop), may be a self-loop
      } else if (k === 0 && i + 1 < spine.length) {
        wire(node.id, port, spine[i + 1]!.id, 'in');
      }
      // otherwise: leave unconnected, the program ends here
    });
  });
  if (loopBack) {
    wire(loopBack.branch, 'true', spine[loopBack.target]!.id, 'in');
    if (chance(0.5)) {
      const done = add('io.print');
      wire(add('var.get', { variable: counter!.name }), 'out', done, 'value');
      wire(loopBack.branch, 'false', done, 'in');
    }
  }

  // Dead code: exec nodes no edge reaches (inputs fully wired) and an unused pure expression.
  if (chance(opts.deadNodes ?? 0)) {
    const dead = add('io.print');
    wire(expr(pick(['number', 'string', 'boolean'] as const), 0), 'out', dead, 'value');
    const v0 = pick(vars);
    const deadSet = add('var.set', { variable: v0.name });
    wire(expr(v0.type, 0), 'out', deadSet, 'value');
    wire(dead, 'next', deadSet, 'in');
    expr('number', 0);
  }

  const v = validateGraph(g);
  if (!v.valid) {
    throw new Error(
      `generator produced an invalid graph for seed ${seed}: ${JSON.stringify(v.diagnostics.filter((d) => d.severity === 'error'))}`,
    );
  }
  return g;
}

export interface GeneratedProgram {
  readonly seed: number;
  readonly graph: Graph;
}

/** fast-check arbitrary of generated programs (the seed is shown on failure). */
export const arbProgram: fc.Arbitrary<GeneratedProgram> = fc
  .integer({ min: 1, max: 0x7fffffff })
  .map((seed) => ({ seed, graph: generateProgram(seed) }));
