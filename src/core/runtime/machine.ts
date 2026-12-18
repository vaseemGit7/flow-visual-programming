/**
 * The FLOW execution machine: a deterministic, explicit-state interpreter over a
 * validated graph. See docs/semantics.md §5 for the normative rules.
 *
 *  - `tick()` executes one exec node (one step).
 *  - Before an exec node runs, its data inputs are evaluated by pulling values
 *    through data edges from pure nodes: inputs in port order, depth-first.
 *    Evaluation uses an explicit work stack, never the host call stack.
 *  - Pure values are memoised within a step (epoch-stamped, no allocation per
 *    step) and recomputed across steps, so loops observe updated variables.
 *  - Control follows the single edge on the exec output the node returns.
 *  - Output and trace are bounded logs; snapshots are O(1).
 *
 * The graph is compiled once into dense integer-indexed tables so that the hot
 * loop does no map lookups by string id and allocates only what it must keep
 * (trace entries, input records passed to node implementations).
 */
import { getGraphIndex, portKey } from '../model/graphIndex';
import type { ExecDefinition, ExecServices, NodeDefinition } from '../nodes/definition';
import { builtinRegistry, type NodeRegistry } from '../nodes/registry';
import type { DataType, Graph, NodeInstance, Value, ValueType } from '../types';
import { validateGraph, type Diagnostic } from '../validation/graph';
import { RuntimeFault, type RuntimeError } from './errors';
import { BoundedLog, viewToArray, type LogView } from './logs';
import { formatValue, typeOfValue, valueMatches } from './values';

export const DEFAULT_MAX_STEPS = 10_000;
export const DEFAULT_TRACE_LIMIT = 100_000;
export const DEFAULT_OUTPUT_LIMIT = 100_000;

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
  /** Most recent output lines (at most `outputLimit`). */
  readonly output: readonly OutputLine[];
  /** Most recent trace entries (at most `traceLimit`). */
  readonly trace: readonly TraceEntry[];
  /** Output lines dropped from the start because of `outputLimit`. */
  readonly outputDropped: number;
  /** Trace entries dropped from the start because of `traceLimit`. */
  readonly traceDropped: number;
  readonly error: RuntimeError | null;
  readonly diagnostics: readonly Diagnostic[];
}

export interface MachineOptions {
  maxSteps?: number;
  traceLimit?: number;
  outputLimit?: number;
  registry?: NodeRegistry;
  /**
   * Called synchronously for every output line as it is produced, before any
   * `outputLimit` truncation, so hosts (the CLI, a future debugger) can stream
   * the complete output while keeping the retained log small.
   */
  onOutput?: (line: OutputLine) => void;
}

/** One activation of a graph body. M1 always has exactly one; M5 adds call frames. */
interface Frame {
  /** Dense index of the exec node to run next, or -1 when the frame is done. */
  current: number;
}

interface CompiledInput {
  readonly port: string;
  readonly type: DataType;
  /** Dense index of the producing node, or -1 if unconnected. */
  readonly source: number;
}

const finishedStatuses: ReadonlySet<ExecutionStatus> = new Set(['completed', 'error', 'step_limit', 'invalid']);

export class Machine {
  private status: ExecutionStatus;
  private steps = 0;
  private error: RuntimeError | null = null;
  private readonly frames: Frame[] = [];
  private readonly variables = new Map<string, Value>();
  private readonly varTypes = new Map<string, ValueType>();
  private readonly output: BoundedLog<OutputLine>;
  private readonly trace: BoundedLog<TraceEntry>;
  private readonly diagnostics: readonly Diagnostic[];
  private readonly maxSteps: number;

  // Compiled graph (dense indexes in graph node order).
  private readonly ids: string[] = [];
  private readonly nodes: NodeInstance[] = [];
  private readonly defs: NodeDefinition[] = [];
  private readonly inputs: CompiledInput[][] = [];
  private readonly exits: Map<string, number>[] = []; // exec output port -> target index (-1 = none)
  private readonly memoEpoch: Float64Array;
  private readonly memoValue: Value[];
  private epoch = 0;
  /** Node whose implementation is currently running (for fault attribution and print). */
  private active = -1;
  private readonly services: ExecServices;
  private readonly onOutput: ((line: OutputLine) => void) | undefined;

  constructor(graph: Graph, options: MachineOptions = {}) {
    const registry = options.registry ?? builtinRegistry;
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    if (!Number.isInteger(this.maxSteps) || this.maxSteps < 1) throw new RangeError('maxSteps must be a positive integer');
    this.output = new BoundedLog(options.outputLimit ?? DEFAULT_OUTPUT_LIMIT);
    this.trace = new BoundedLog(options.traceLimit ?? DEFAULT_TRACE_LIMIT);
    this.onOutput = options.onOutput;

    const validation = validateGraph(graph, registry);
    this.diagnostics = validation.diagnostics;
    this.status = validation.valid ? 'ready' : 'invalid';
    this.memoEpoch = new Float64Array(validation.valid ? graph.nodes.length : 0);
    this.memoValue = [];

    const self = this;
    this.services = {
      getVariable(name) {
        const v = self.variables.get(name);
        if (v === undefined) throw new RuntimeFault('UNKNOWN_VARIABLE', `Unknown variable "${name}"`, self.activeId());
        return v;
      },
      setVariable(name, value) {
        const type = self.varTypes.get(name);
        if (type === undefined) throw new RuntimeFault('UNKNOWN_VARIABLE', `Unknown variable "${name}"`, self.activeId());
        if (typeOfValue(value) !== type) {
          throw new RuntimeFault(
            'TYPE_MISMATCH',
            `Cannot assign ${typeOfValue(value)} to ${type} variable "${name}"`,
            self.activeId(),
          );
        }
        self.variables.set(name, value);
      },
      print(value) {
        const line = { step: self.steps, nodeId: self.activeId() ?? '', text: formatValue(value), value };
        self.output.push(line);
        self.onOutput?.(line);
      },
    };

    if (validation.valid) this.compile(graph, registry);
  }

  /** Valid graphs only: the validator guarantees unique ids, known types, existing ports, single occupancy, acyclic data. */
  private compile(graph: Graph, registry: NodeRegistry): void {
    const index = getGraphIndex(graph, registry);
    const dense = new Map<string, number>();
    graph.nodes.forEach((n, i) => {
      dense.set(n.id, i);
      this.ids.push(n.id);
      this.nodes.push(n);
      this.defs.push(index.defs.get(n.id)!);
    });
    let entry = -1;
    graph.nodes.forEach((n, i) => {
      const def = this.defs[i]!;
      const ports = index.ports.get(n.id)!;
      const ins: CompiledInput[] = [];
      for (const p of ports.inputs) {
        if (p.type === 'exec') continue;
        const e = index.edgesIntoPort.get(portKey(n.id, p.id))?.find((x) => x.kind === 'data');
        ins.push({ port: p.id, type: p.type, source: e ? dense.get(e.from.node)! : -1 });
      }
      this.inputs.push(ins);
      const exits = new Map<string, number>();
      for (const p of ports.outputs) {
        if (p.type !== 'exec') continue;
        const e = index.edgesOutOfPort.get(portKey(n.id, p.id))?.find((x) => x.kind === 'exec');
        exits.set(p.id, e ? dense.get(e.to.node)! : -1);
      }
      this.exits.push(exits);
      if (def.kind === 'exec' && def.isEntry) entry = i;
    });
    for (const v of graph.variables) {
      this.variables.set(v.name, v.initial);
      this.varTypes.set(v.name, v.type);
    }
    this.frames.push({ current: entry });
  }

  private activeId(): string | null {
    return this.active >= 0 ? this.ids[this.active]! : null;
  }

  isFinished(): boolean {
    return finishedStatuses.has(this.status);
  }

  /** Execute one exec node. No-op once finished. */
  tick(): void {
    if (this.isFinished()) return;
    if (this.status === 'ready') this.status = 'running';
    const frame = this.frames[this.frames.length - 1]!;
    const cur = frame.current;
    if (cur < 0) {
      this.status = 'completed';
      return;
    }
    const nodeId = this.ids[cur]!;
    if (this.steps >= this.maxSteps) {
      this.status = 'step_limit';
      this.error = { code: 'STEP_LIMIT', message: `Execution stopped after ${this.maxSteps} steps`, nodeId };
      frame.current = -1;
      return;
    }
    this.steps += 1;
    this.epoch += 1;
    const node = this.nodes[cur]!;
    const def = this.defs[cur]!;
    let inputs: Record<string, Value> = {};
    try {
      if (def.kind !== 'exec') throw new RuntimeFault('INTERNAL', `Control reached non-exec node ${nodeId}`, nodeId);
      inputs = this.resolveInputs(cur);
      this.active = cur;
      const exit = (def as ExecDefinition).execute(inputs, node, this.services);
      this.active = -1;
      let next = -1;
      if (exit !== null) {
        const target = this.exits[cur]!.get(exit);
        if (target === undefined) throw new RuntimeFault('INTERNAL', `Node returned unknown exit port "${exit}"`, nodeId);
        next = target;
      }
      this.trace.push({ step: this.steps, nodeId, nodeType: node.type, inputs, exitPort: exit });
      frame.current = next;
      if (next < 0) this.status = 'completed';
    } catch (e) {
      const blame = this.active >= 0 ? this.ids[this.active]! : nodeId;
      this.active = -1;
      this.trace.push({ step: this.steps, nodeId, nodeType: node.type, inputs, exitPort: null });
      this.status = 'error';
      frame.current = -1;
      this.error =
        e instanceof RuntimeFault
          ? { code: e.code, message: e.message, nodeId: e.nodeId ?? blame }
          : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e), nodeId };
    }
  }

  /** Tick until finished or `maxTicks` ticks have run. Returns the number of ticks. */
  runFor(maxTicks: number): number {
    let n = 0;
    while (n < maxTicks && !this.isFinished()) {
      this.tick();
      n += 1;
    }
    return n;
  }

  run(): void {
    while (!this.isFinished()) this.tick();
  }

  /**
   * Evaluate the data inputs of node `root`: inputs in port order, each
   * evaluated depth-first (a node's own inputs before the node). Each input's
   * value is type-checked as soon as it is available, attributed to the consumer.
   */
  private resolveInputs(root: number): Record<string, Value> {
    const stackNode: number[] = [root];
    const stackPos: number[] = [0];
    while (true) {
      const top = stackNode.length - 1;
      const id = stackNode[top]!;
      const ins = this.inputs[id]!;
      const k = stackPos[top]!;
      if (k < ins.length) {
        stackPos[top] = k + 1;
        const input = ins[k]!;
        if (input.source < 0) {
          throw new RuntimeFault('MISSING_INPUT', `Input "${input.port}" is not connected`, this.ids[id]!);
        }
        if (this.memoEpoch[input.source] === this.epoch) {
          this.checkInput(id, input, this.memoValue[input.source]!);
          continue;
        }
        if (this.defs[input.source]!.kind !== 'pure') {
          const src = this.ids[input.source]!;
          throw new RuntimeFault('INTERNAL', `Node ${src} is not a value-producing node`, src);
        }
        stackNode.push(input.source);
        stackPos.push(0);
        continue;
      }
      // All inputs of `id` are available in the memo.
      const record: Record<string, Value> = {};
      for (const input of ins) record[input.port] = this.memoValue[input.source]!;
      if (top === 0) return record;

      this.active = id;
      const value = (this.defs[id] as Extract<NodeDefinition, { kind: 'pure' }>).evaluate(record, this.nodes[id]!, this.services);
      this.active = -1;
      this.memoEpoch[id] = this.epoch;
      this.memoValue[id] = value;
      stackNode.pop();
      stackPos.pop();
      const parent = stackNode[stackNode.length - 1]!;
      this.checkInput(parent, this.inputs[parent]![stackPos[stackPos.length - 1]! - 1]!, value);
    }
  }

  private checkInput(consumer: number, input: CompiledInput, v: Value): void {
    if (!valueMatches(v, input.type)) {
      throw new RuntimeFault(
        'TYPE_MISMATCH',
        `Input "${input.port}" expected ${input.type}, got ${typeOfValue(v)}`,
        this.ids[consumer]!,
      );
    }
  }

  /** O(variables) snapshot; output and trace are copied lazily on first access. */
  getState(): ExecutionState {
    const frame = this.frames[this.frames.length - 1];
    const cur = frame && frame.current >= 0 && !this.isFinished() ? this.ids[frame.current]! : null;
    const state = {
      status: this.status,
      currentNode: cur,
      steps: this.steps,
      variables: Object.fromEntries(this.variables),
      outputDropped: this.output.dropped,
      traceDropped: this.trace.dropped,
      error: this.error,
      diagnostics: this.diagnostics,
    };
    const views = { output: this.output.view(), trace: this.trace.view() };
    defineLazyArray(state, 'output', views.output);
    defineLazyArray(state, 'trace', views.trace);
    Object.defineProperty(state, LOG_VIEWS, { value: views, enumerable: false });
    return state as unknown as ExecutionState;
  }
}

const LOG_VIEWS = Symbol('flow.logViews');

type LogName = 'output' | 'trace';
type LogEntry<K extends LogName> = K extends 'output' ? OutputLine : TraceEntry;

function viewsOf(state: ExecutionState): Record<LogName, LogView<OutputLine | TraceEntry>> | undefined {
  return (state as unknown as Record<symbol, Record<LogName, LogView<OutputLine | TraceEntry>>>)[LOG_VIEWS];
}

/** Number of retained entries in a snapshot's output or trace, without copying it. */
export function logLength(state: ExecutionState, log: LogName): number {
  const v = viewsOf(state)?.[log];
  return v ? v.end - v.start : state[log].length;
}

/**
 * Entries `[start, end)` (indexes into the retained log, like Array.slice) of a
 * snapshot's output or trace, copying only that range. Use this instead of
 * `state.output` / `state.trace` when only a head or tail is needed.
 */
export function logSlice<K extends LogName>(state: ExecutionState, log: K, start: number, end?: number): LogEntry<K>[] {
  const v = viewsOf(state)?.[log];
  if (!v) return (state[log] as readonly LogEntry<K>[]).slice(start, end);
  const len = v.end - v.start;
  const clamp = (i: number) => (i < 0 ? Math.max(0, len + i) : Math.min(i, len));
  const s = clamp(start);
  const e = end === undefined ? len : clamp(end);
  return v.array.slice(v.start + s, v.start + Math.max(s, e)) as LogEntry<K>[];
}

function defineLazyArray<T>(target: object, key: string, view: LogView<T>): void {
  let cached: T[] | undefined;
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: false,
    get: () => (cached ??= viewToArray(view)),
  });
}
