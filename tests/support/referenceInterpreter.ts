/**
 * REFERENCE INTERPRETER — test oracle only, never used by the product.
 *
 * This is the original recursive FLOW interpreter from commit b95da0c
 * (`git show b95da0c:src/core/runtime/interpreter.ts`), kept as an
 * independent, obviously-correct implementation of docs/semantics.md §5 so the
 * differential test (tests/unit/differential.test.ts) can compare the
 * optimised execution Machine against it on thousands of generated programs.
 *
 * Changes from the original, and nothing else:
 *  1. Imports come from the public core barrel; the export is `referenceRun`
 *     (plus `createReferenceInterpreter` for step-wise comparison).
 *  2. ONE semantic fix: the initial `ready` state's `currentNode` is the entry
 *     node (the original reported `null` until the first step).
 *  3. `run()` loops over an internal step that does not build a snapshot after
 *     every step (the original copied output/trace on every step, which is
 *     quadratic and too slow for 10,000 programs). Observable results are
 *     identical.
 *
 * NOTE: this is deliberately NOT the interpreter on `main` before M1 (48270ae),
 * which evaluated inputs in reverse port order by accident and so blames a
 * different node in ~1% of multi-failure programs. docs/semantics.md §5 defines
 * port order; this oracle implements it.
 *
 * It evaluates data inputs recursively (host call stack), so it is only suitable
 * for small graphs. States have the M0 shape: no `outputDropped`/`traceDropped`
 * and unbounded output/trace.
 */
import {
  DEFAULT_MAX_STEPS,
  RuntimeFault,
  builtinRegistry,
  definitionContext,
  formatValue,
  typeOfValue,
  validateGraph,
  valueMatches,
  type ExecServices,
  type ExecutionState,
  type Graph,
  type NodeDefinition,
  type NodeInstance,
  type NodePorts,
  type NodeRegistry,
  type OutputLine,
  type RuntimeError,
  type TraceEntry,
  type Value,
} from '../../src/core';

export type ReferenceState = Omit<ExecutionState, 'outputDropped' | 'traceDropped'>;
type ExecutionStatus = ReferenceState['status'];

export interface ReferenceOptions {
  maxSteps?: number;
  registry?: NodeRegistry;
}

export interface ReferenceInterpreter {
  getState(): ReferenceState;
  step(): ReferenceState;
  run(): ReferenceState;
}

export function createReferenceInterpreter(graph: Graph, options: ReferenceOptions = {}): ReferenceInterpreter {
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
    // FIX (2): the ready state points at the entry node.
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

  /** Evaluate all data inputs of `nodeId`, pulling through pure nodes. */
  const gatherInputs = (nodeId: string, memo: Map<string, Value>): Record<string, Value> => {
    const inputs: Record<string, Value> = {};
    for (const p of ports.get(nodeId)!.inputs) {
      if (p.type === 'exec') continue;
      const src = dataSource.get(`${nodeId}:${p.id}`);
      if (!src) throw new RuntimeFault('MISSING_INPUT', `Input "${p.id}" is not connected`, nodeId);
      const v = evaluatePure(src.node, memo);
      if (!valueMatches(v, p.type)) {
        throw new RuntimeFault('TYPE_MISMATCH', `Input "${p.id}" expected ${p.type}, got ${typeOfValue(v)}`, nodeId);
      }
      inputs[p.id] = v;
    }
    return inputs;
  };

  const evaluatePure = (nodeId: string, memo: Map<string, Value>): Value => {
    const cached = memo.get(nodeId);
    if (cached !== undefined) return cached;
    const def = defs.get(nodeId)!;
    if (def.kind !== 'pure') {
      throw new RuntimeFault('INTERNAL', `Node ${nodeId} is not a value-producing node`, nodeId);
    }
    const inputs = gatherInputs(nodeId, memo);
    const v = withNode(nodeId, () => def.evaluate(inputs, nodes.get(nodeId)!, services(nodeId)));
    memo.set(nodeId, v);
    return v;
  };

  const getState = (): ReferenceState => ({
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

  const stepInternal = (): void => {
    if (finished()) return;
    if (status === 'ready') {
      status = 'running';
      currentNode = entryId;
    }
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

  const step = (): ReferenceState => {
    stepInternal();
    return getState();
  };

  const run = (): ReferenceState => {
    while (!finished()) stepInternal();
    return getState();
  };

  return { getState, step, run };
}

/** Oracle: validate and run a graph to completion with the reference interpreter. */
export function referenceRun(graph: Graph, options: ReferenceOptions = {}): ReferenceState {
  return createReferenceInterpreter(graph, options).run();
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
