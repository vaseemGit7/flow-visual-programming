/**
 * State shared by the analysis passes of one `validateGraph` run. Each pass
 * reads what earlier passes produced and appends diagnostics in its own fixed
 * order; see `validate.ts` for the pass order.
 */
import type { GraphIndex } from '../model/graphIndex';
import type { Edge, Graph } from '../types';
import { createDiagnostic, type Diagnostic, type DiagnosticInit } from './diagnostics';

export interface AnalysisContext {
  readonly graph: Graph;
  readonly index: GraphIndex;
  readonly diagnostics: Diagnostic[];
  /** structure: ids of entry nodes (first-occurrence nodes of a known entry type), in node order. */
  readonly entries: string[];
  /** edges: edges that passed every per-edge check, in edge order. */
  readonly validEdges: Edge[];
  /** edges: valid data edges by target `node:port`, in first-seen order. */
  readonly dataInputs: Map<string, Edge[]>;
  /** edges: valid exec edges by source `node:port`, in first-seen order. */
  readonly execOutputs: Map<string, Edge[]>;
}

export interface AnalysisPass {
  readonly name: string;
  run(ctx: AnalysisContext): void;
}

export function createContext(graph: Graph, index: GraphIndex): AnalysisContext {
  return {
    graph,
    index,
    diagnostics: [],
    entries: [],
    validEdges: [],
    dataInputs: new Map(),
    execOutputs: new Map(),
  };
}

export function report(ctx: AnalysisContext, init: DiagnosticInit): void {
  ctx.diagnostics.push(createDiagnostic(init));
}

export function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
