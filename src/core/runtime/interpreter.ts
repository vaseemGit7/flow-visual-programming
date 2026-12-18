/**
 * Stable public interpreter API, implemented by the execution Machine.
 * See machine.ts for the execution model and docs/semantics.md §5 for the rules.
 */
import type { Graph } from '../types';
import { Machine, type ExecutionState, type MachineOptions } from './machine';

export {
  DEFAULT_MAX_STEPS,
  DEFAULT_OUTPUT_LIMIT,
  DEFAULT_TRACE_LIMIT,
  Machine,
  logLength,
  logSlice,
  type ExecutionState,
  type ExecutionStatus,
  type MachineOptions,
  type OutputLine,
  type TraceEntry,
} from './machine';

export type InterpreterOptions = MachineOptions;

export interface Interpreter {
  /** Snapshot of the current state (a fresh object; safe to keep; O(1) for output/trace). */
  getState(): ExecutionState;
  /** Executes one exec node. No-op once finished. */
  step(): ExecutionState;
  /** Executes at most `maxSteps` exec nodes (for running in slices), then returns the state. */
  runFor(maxSteps: number): ExecutionState;
  /** Steps until the program finishes. */
  run(): ExecutionState;
  isFinished(): boolean;
}

export function createInterpreter(graph: Graph, options: InterpreterOptions = {}): Interpreter {
  const m = new Machine(graph, options);
  return {
    getState: () => m.getState(),
    step: () => {
      m.tick();
      return m.getState();
    },
    runFor: (n) => {
      m.runFor(n);
      return m.getState();
    },
    run: () => {
      m.run();
      return m.getState();
    },
    isFinished: () => m.isFinished(),
  };
}

/** Convenience: validate and run a graph to completion. */
export function runGraph(graph: Graph, options?: InterpreterOptions): ExecutionState {
  return createInterpreter(graph, options).run();
}
