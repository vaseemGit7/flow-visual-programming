/**
 * Fluent graph builder for tests. Uses only the public editing operations and
 * fails loudly (throws) whenever an operation returns an error.
 */
import {
  addNode,
  addVariable,
  connect,
  createGraph,
  runGraph,
  type ExecutionState,
  type Graph,
  type NodeConfig,
  type Result,
  type Value,
  type ValueType,
} from '../../src/core';

export function unwrap<T, E>(r: Result<T, E>, what = 'operation'): T {
  if (!r.ok) throw new Error(`${what} failed: ${JSON.stringify(r.error)}`);
  return r.value;
}

export class GraphBuilder {
  graph: Graph;
  private autoX = 0;

  constructor(name = 'Test') {
    this.graph = createGraph(name);
  }

  /** Adds a node and returns its id. */
  node(type: string, config?: NodeConfig, position?: { x: number; y: number }): string {
    const pos = position ?? { x: (this.autoX += 10), y: 0 };
    const r = unwrap(addNode(this.graph, type, pos, undefined, config), `addNode(${type})`);
    this.graph = r.graph;
    return r.nodeId;
  }

  entry(): string {
    return this.node('flow.entry');
  }
  num(value: number): string {
    return this.node('value.number', { value });
  }
  str(value: string): string {
    return this.node('value.string', { value });
  }
  arith(op: string, a?: string, b?: string): string {
    const id = this.node('math.arithmetic', { op });
    if (a) this.data(a, id, 'a');
    if (b) this.data(b, id, 'b');
    return id;
  }
  compare(op: string, a?: string, b?: string): string {
    const id = this.node('logic.compare', { op });
    if (a) this.data(a, id, 'a');
    if (b) this.data(b, id, 'b');
    return id;
  }
  get(variable: string): string {
    return this.node('var.get', { variable });
  }
  /** Set Variable node, optionally wired to a value producer. */
  set(variable: string, value?: string): string {
    const id = this.node('var.set', { variable });
    if (value) this.data(value, id, 'value');
    return id;
  }
  /** Print node, optionally wired to a value producer. */
  print(value?: string): string {
    const id = this.node('io.print');
    if (value) this.data(value, id, 'value');
    return id;
  }
  branch(condition?: string): string {
    const id = this.node('flow.branch');
    if (condition) this.data(condition, id, 'condition');
    return id;
  }

  /** exec edge from `from.port` to `to.in`. Returns the edge id. */
  exec(from: string, to: string, fromPort = 'next', toPort = 'in'): string {
    const r = unwrap(connect(this.graph, { node: from, port: fromPort }, { node: to, port: toPort }), 'connect(exec)');
    this.graph = r.graph;
    return r.edgeId;
  }
  /** Chains exec nodes: a.next → b.in → b.next → c.in ... */
  chain(...ids: string[]): this {
    for (let i = 0; i + 1 < ids.length; i++) this.exec(ids[i]!, ids[i + 1]!);
    return this;
  }
  /** data edge from `from.out` (or fromPort) to `to.toPort`. Returns the edge id. */
  data(from: string, to: string, toPort: string, fromPort = 'out'): string {
    const r = unwrap(connect(this.graph, { node: from, port: fromPort }, { node: to, port: toPort }), 'connect(data)');
    this.graph = r.graph;
    return r.edgeId;
  }
  variable(name: string, type: ValueType, initial: Value): this {
    this.graph = unwrap(addVariable(this.graph, { name, type, initial }), 'addVariable');
    return this;
  }
}

/** Graph: entry → print(<pure node built by f>). Returns final state. */
export function printProgram(build: (b: GraphBuilder) => string): { graph: Graph; state: ExecutionState; printId: string; producer: string } {
  const b = new GraphBuilder();
  const e = b.entry();
  const producer = build(b);
  const p = b.print(producer);
  b.exec(e, p);
  return { graph: b.graph, state: runGraph(b.graph), printId: p, producer };
}

export function texts(state: ExecutionState): string[] {
  return state.output.map((l) => l.text);
}

export function codes(diags: readonly { code: string }[]): string[] {
  return diags.map((d) => d.code);
}

/** Deep clone a JSON-able value (for immutability checks). */
export function snapshot<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Counting loop: i = 0; while (i < n) { print i; i = i + 1 }. */
export function countingLoop(n: number): Graph {
  const b = new GraphBuilder('loop');
  b.variable('i', 'number', 0);
  const e = b.entry();
  const cond = b.compare('lt', b.get('i'), b.num(n));
  const br = b.branch(cond);
  const pr = b.print(b.get('i'));
  const inc = b.set('i', b.arith('add', b.get('i'), b.num(1)));
  b.exec(e, br);
  b.exec(br, pr, 'true');
  b.exec(pr, inc);
  b.exec(inc, br);
  return b.graph;
}
