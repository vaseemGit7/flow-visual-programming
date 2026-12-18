/**
 * Whole-graph semantic validation, as a fixed sequence of analysis passes over
 * a shared context. Produces a deterministic, ordered list of diagnostics; a
 * graph with any `error` diagnostic must not be executed.
 *
 * Output order (part of the contract; UI and tests rely on it):
 *   1. variables  — per variable in declaration order: DUPLICATE_VARIABLE,
 *                   INVALID_VARIABLE (name), INVALID_VARIABLE (initial value)
 *   2. nodes      — per node in graph order: DUPLICATE_NODE_ID, or
 *                   UNKNOWN_NODE_TYPE, or that node's INVALID_CONFIG problems
 *                   (the config pass runs inside this walk so config problems
 *                   stay interleaved per node)
 *   3. entries    — NO_ENTRY, or MULTIPLE_ENTRIES for each entry after the first
 *   4. edges      — per edge in graph order, at most one of DUPLICATE_EDGE_ID,
 *                   DANGLING_EDGE, UNKNOWN_PORT, EDGE_KIND_MISMATCH, TYPE_MISMATCH
 *   5. occupancy  — all MULTIPLE_INPUT_EDGES, then all MULTIPLE_EXEC_EDGES
 *   6. cycles     — DATA_CYCLE in DFS discovery order
 *   7. liveness   — per known-type node in node order: UNREACHABLE, then
 *                   MISSING_INPUT per unconnected input
 *
 * Every pass is iterative and the whole run is O(N+E).
 */
import { getGraphIndex } from '../model/graphIndex';
import { builtinRegistry, type NodeRegistry } from '../nodes/registry';
import type { Graph } from '../types';
import { createContext, type AnalysisPass } from './context';
import type { ValidationResult } from './diagnostics';
import { cyclesPass } from './passes/cycles';
import { edgesPass, occupancyPass } from './passes/edges';
import { livenessPass } from './passes/liveness';
import { entriesPass, nodesPass, variablesPass } from './passes/structure';

export const ANALYSIS_PASSES: readonly AnalysisPass[] = [
  variablesPass,
  nodesPass,
  entriesPass,
  edgesPass,
  occupancyPass,
  cyclesPass,
  livenessPass,
];

export function validateGraph(graph: Graph, registry: NodeRegistry = builtinRegistry): ValidationResult {
  const ctx = createContext(graph, getGraphIndex(graph, registry));
  for (const pass of ANALYSIS_PASSES) pass.run(ctx);
  const diagnostics = ctx.diagnostics;
  return { valid: !diagnostics.some((d) => d.severity === 'error'), diagnostics };
}
