/**
 * The FLOW interpreter: a deterministic, step-wise state machine over a validated graph.
 *
 * Semantics (see docs/semantics.md):
 *  - Execution starts at the single Program Entry node.
 *  - One step = executing one exec node. Before running, all of the node's data
 *    inputs are evaluated by pulling values through data edges from pure nodes.
 *  - Pure values are computed fresh for each step (so loops observe updated
 *    variables) but memoized within a step (each pure node evaluates at most once).
 *  - The node returns an exec output port; control follows its single outgoing
 *    exec edge. No edge means the program completes.
 *  - Exceeding `maxSteps` stops the program with a STEP_LIMIT error.
 */
import type { ExecServices, NodeDefinition, NodePorts } from '../nodes/definition';
import { builtinRegistry, definitionContext, type NodeRegistry } from '../nodes/registry';
import { validateGraph, type Diagnostic } from '../validation/graph';
import type { DataType, Graph, NodeInstance, Value } from '../types';
import { RuntimeFault, type RuntimeError } from './errors';
import { formatValue, typeOfValue, valueMatches } from './values';

export const DEFAULT_MAX_STEPS = 10_000;

export type ExecutionStatus = 'ready' | 'running' | 'completed' | 'error' | 'step_limit' | 'invalid';

export interface OutputLine {
  readonly step: number;
  readonly nodeId: string;
  readonly text: string;
  readonly value: Value;
}

export interface TraceEntry {
  /** 1-based step number. */
  readonly step: number;
  readonly nodeId: string;
  readonly nodeType: string;
  /** Data inputs the node received. */
  readonly inputs: Readonly<Record<string, Value>>;
  /** Exec output taken, or null if the node raised an error. */
  readonly exitPort: string | null;
}

export interface ExecutionState {
  readonly status: ExecutionStatus;
  /** Node that will execute on the next step (null when finished). */
  readonly currentNode: string | null;
  readonly steps: number;
  readonly variables: Readonly<Record<string, Value>>;
  readonly output: readonly OutputLine[];
  readonly trace: readonly TraceEntry[];
  readonly error: RuntimeError | null;
  readonly diagnostics: readonly Diagnostic[];
}

export interface InterpreterOptions {
  maxSteps?: number;
  registry?: NodeRegistry;
}

export interface Interpreter {
  /** Snapshot of the current state (a fresh object; safe to keep). */
  getState(): ExecutionState;
  /** Executes one exec node. No-op once finished. */
  step(): ExecutionState;
  /** Steps until the program finishes. */
  run(): ExecutionState;
}

export function createInterpreter(graph: Graph, options: InterpreterOptions = {}): Interpreter {
  const registry = options.registry ?? builtinRegistry;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new RangeError('maxSteps must be a positive integer');

  const validation = validateGraph(graph, registry);

  let status: ExecutionStatus = validation.valid ? 'ready' : 'invalid';
  let currentNode: string | null = null;
  let steps = 0;
  let error: RuntimeError | null = null;
  const output: OutputLine[] = [];
  const trace: TraceEntry[] = [];
  const variables = new Map<string, Value>();

  // Indexes are built only for valid graphs, where the validator guarantees
  // unique ids, known types, existing ports and single-occupancy.
  const nodes = new Map<string, NodeInstance>();
  const defs = new Map<string, NodeDefinition>();
  const ports = new Map<string, NodePorts>();
  const dataSource = new Map<string, { node: string; port: string }>(); // "node:inPort" -> source
  const execTarget = new Map<string, string>(); // "node:outPort" -> target node
  let entryId: string | null = null;

  if (validation.valid) {
    const ctx = definitionContext(graph);
    for (const v of graph.variables) variables.set(v.name, v.initial);
    for (const n of graph.nodes) {
      const def = registry.get(n.type)!;
      nodes.set(n.id, n);
      defs.set(n.id, def);
      ports.set(n.id, def.ports(n, ctx));
      if (def.kind === 'exec' && def.isEntry) entryId = n.id;
    }
    for (const e of graph.edges) {
      if (e.kind === 'data') dataSource.set(`${e.to.node}:${e.to.port}`, e.from);
      else execTarget.set(`${e.from.node}:${e.from.port}`, e.to.node);
    }
    currentNode = entryId;
  }

  const services = (nodeId: string): ExecServices => ({
    getVariable(name) {
      const v = variables.get(name);
      if (v === undefined) throw new RuntimeFault('UNKNOWN_VARIABLE', `Unknown variable "${name}"`, nodeId);
      return v;
    },
    setVariable(name, value) {
      const decl = graph.variables.find((d) => d.name === name);
      if (!decl) throw new RuntimeFault('UNKNOWN_VARIABLE', `Unknown variable "${name}"`, nodeId);
      if (typeOfValue(value) !== decl.type) {
        throw new RuntimeFault(
          'TYPE_MISMATCH',
          `Cannot assign ${typeOfValue(value)} to ${decl.type} variable "${name}"`,
          nodeId,
        );
      }
      variables.set(name, value);
    },
    print(value) {
      output.push({ step: steps, nodeId, text: formatValue(value), value });
    },
  });

  /** Source node of each data input of `nodeId` (throws MISSING_INPUT if unconnected). */
  const dataSources = (nodeId: string): { port: string; type: DataType; source: string }[] => {
    const out: { port: string; type: DataType; source: string }[] = [];
    for (const p of ports.get(nodeId)!.inputs) {
      if (p.type === 'exec') continue;
      const src = dataSource.get(`${nodeId}:${p.id}`);
      if (!src) throw new RuntimeFault('MISSING_INPUT', `Input "${p.id}" is not connected`, nodeId);
      out.push({ port: p.id, type: p.type, source: src.node });
    }
    return out;
  };

  /** Read already-evaluated inputs from the memo, checking their runtime types. */
  const collectInputs = (nodeId: string, memo: Map<string, Value>): Record<string, Value> => {
    const inputs: Record<string, Value> = {};
    for (const { port, type, source } of dataSources(nodeId)) {
      const v = memo.get(source)!;
      if (!valueMatches(v, type)) {
        throw new RuntimeFault('TYPE_MISMATCH', `Input "${port}" expected ${type}, got ${typeOfValue(v)}`, nodeId);
      }
      inputs[port] = v;
    }
    return inputs;
  };

  /**
   * Evaluate the pure nodes feeding `nodeId` and return its inputs.
   * Iterative post-order traversal with an explicit stack, so evaluation depth
   * is not limited by the host's call stack (the validator guarantees acyclicity).
   */
  const gatherInputs = (nodeId: string, memo: Map<string, Value>): Record<string, Value> => {
    const stack: string[] = dataSources(nodeId).map((s) => s.source);
    while (stack.length > 0) {
      const id = stack[stack.length - 1]!;
      if (memo.has(id)) {
        stack.pop();
        continue;
      }
      const def = defs.get(id)!;
      if (def.kind !== 'pure') {
        throw new RuntimeFault('INTERNAL', `Node ${id} is not a value-producing node`, id);
      }
      let pending = false;
      for (const s of dataSources(id)) {
        if (!memo.has(s.source)) {
          stack.push(s.source);
          pending = true;
        }
      }
      if (pending) continue;
      const inputs = collectInputs(id, memo);
      memo.set(id, withNode(id, () => def.evaluate(inputs, nodes.get(id)!, services(id))));
      stack.pop();
    }
    return collectInputs(nodeId, memo);
  };

  const getState = (): ExecutionState => ({
    status,
    currentNode,
    steps,
    variables: Object.fromEntries(variables),
    output: [...output],
    trace: [...trace],
    error,
    diagnostics: validation.diagnostics,
  });

  const finished = () => status === 'completed' || status === 'error' || status === 'step_limit' || status === 'invalid';

  /** Advances one step without building a state snapshot. */
  const advance = (): void => {
    if (finished()) return;
    if (status === 'ready') status = 'running';
    const nodeId = currentNode;
    if (nodeId === null) {
      status = 'completed';
      return;
    }
    if (steps >= maxSteps) {
      status = 'step_limit';
      error = { code: 'STEP_LIMIT', message: `Execution stopped after ${maxSteps} steps`, nodeId };
      currentNode = null;
      return;
    }
    steps += 1;
    const node = nodes.get(nodeId)!;
    const def = defs.get(nodeId)!;
    let inputs: Record<string, Value> = {};
    try {
      if (def.kind !== 'exec') throw new RuntimeFault('INTERNAL', `Control reached non-exec node ${nodeId}`, nodeId);
      inputs = gatherInputs(nodeId, new Map());
      const exit = withNode(nodeId, () => def.execute(inputs, node, services(nodeId)));
      if (exit !== null && !ports.get(nodeId)!.outputs.some((p) => p.id === exit && p.type === 'exec')) {
        throw new RuntimeFault('INTERNAL', `Node returned unknown exit port "${exit}"`, nodeId);
      }
      trace.push({ step: steps, nodeId, nodeType: node.type, inputs, exitPort: exit });
      currentNode = exit === null ? null : (execTarget.get(`${nodeId}:${exit}`) ?? null);
      if (currentNode === null) status = 'completed';
    } catch (e) {
      trace.push({ step: steps, nodeId, nodeType: node.type, inputs, exitPort: null });
      status = 'error';
      currentNode = null;
      error =
        e instanceof RuntimeFault
          ? { code: e.code, message: e.message, nodeId: e.nodeId ?? nodeId }
          : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e), nodeId };
    }
  };

  const step = (): ExecutionState => {
    advance();
    return getState();
  };

  const run = (): ExecutionState => {
    while (!finished()) advance();
    return getState();
  };

  return { getState, step, run };
}

/** Convenience: validate and run a graph to completion. */
export function runGraph(graph: Graph, options?: InterpreterOptions): ExecutionState {
  return createInterpreter(graph, options).run();
}

/** Attribute a fault raised inside a node implementation to that node. */
function withNode<T>(nodeId: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof RuntimeFault && e.nodeId === null) throw new RuntimeFault(e.code, e.message, nodeId);
    throw e;
  }
}
