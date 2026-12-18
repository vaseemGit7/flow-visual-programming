/**
 * Frozen copy of the pre-analysis validator (src/core/validation/graph.ts at
 * commit 88f1ad7), kept only as the reference for differential tests.
 * Do not modify.
 */
import { VARIABLE_NAME_PATTERN } from '../../../src/core/model/graph';
import type { NodeDefinition, NodePorts } from '../../../src/core/nodes/definition';
import { builtinRegistry, definitionContext, findPort, type NodeRegistry } from '../../../src/core/nodes/registry';
import { isAssignable, isValue, typeOfValue } from '../../../src/core/runtime/values';
import type { Edge, Graph, NodeInstance } from '../../../src/core/types';

type DiagnosticCode =
  | 'DUPLICATE_NODE_ID'
  | 'DUPLICATE_EDGE_ID'
  | 'DUPLICATE_VARIABLE'
  | 'INVALID_VARIABLE'
  | 'UNKNOWN_NODE_TYPE'
  | 'NO_ENTRY'
  | 'MULTIPLE_ENTRIES'
  | 'INVALID_CONFIG'
  | 'DANGLING_EDGE'
  | 'UNKNOWN_PORT'
  | 'EDGE_KIND_MISMATCH'
  | 'TYPE_MISMATCH'
  | 'MULTIPLE_INPUT_EDGES'
  | 'MULTIPLE_EXEC_EDGES'
  | 'DATA_CYCLE'
  | 'MISSING_INPUT'
  | 'UNREACHABLE';

export interface LegacyDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
}

interface ValidationResult {
  readonly valid: boolean;
  readonly diagnostics: readonly LegacyDiagnostic[];
}

export function legacyValidateGraph(graph: Graph, registry: NodeRegistry = builtinRegistry): ValidationResult {
  const out: LegacyDiagnostic[] = [];
  const error = (code: DiagnosticCode, message: string, ids: { nodeId?: string; edgeId?: string } = {}) =>
    out.push({ severity: 'error', code, message, ...ids });
  const warn = (code: DiagnosticCode, message: string, ids: { nodeId?: string; edgeId?: string } = {}) =>
    out.push({ severity: 'warning', code, message, ...ids });

  // ---- variables
  const seenVars = new Set<string>();
  for (const v of graph.variables) {
    if (seenVars.has(v.name)) error('DUPLICATE_VARIABLE', `Variable "${v.name}" is declared more than once`);
    seenVars.add(v.name);
    if (!VARIABLE_NAME_PATTERN.test(v.name)) error('INVALID_VARIABLE', `Invalid variable name "${v.name}"`);
    if (!isValue(v.initial) || typeOfValue(v.initial) !== v.type) {
      error('INVALID_VARIABLE', `Initial value of "${v.name}" is not a ${v.type}`);
    }
  }
  const ctx = definitionContext(graph);

  // ---- nodes
  const nodes = new Map<string, NodeInstance>();
  const defs = new Map<string, NodeDefinition>();
  const ports = new Map<string, NodePorts>();
  const entries: string[] = [];
  for (const n of graph.nodes) {
    if (nodes.has(n.id)) {
      error('DUPLICATE_NODE_ID', `Node id "${n.id}" is used more than once`, { nodeId: n.id });
      continue;
    }
    nodes.set(n.id, n);
    const def = registry.get(n.type);
    if (!def) {
      error('UNKNOWN_NODE_TYPE', `Unknown node type "${n.type}"`, { nodeId: n.id });
      continue;
    }
    defs.set(n.id, def);
    ports.set(n.id, def.ports(n, ctx));
    if (def.kind === 'exec' && def.isEntry) entries.push(n.id);
    for (const problem of def.validateConfig(n, ctx)) {
      error('INVALID_CONFIG', `${def.title}: ${problem}`, { nodeId: n.id });
    }
  }
  if (entries.length === 0) error('NO_ENTRY', 'The program has no Program Entry node');
  if (entries.length > 1) {
    for (const id of entries.slice(1)) {
      error('MULTIPLE_ENTRIES', 'A program must have exactly one Program Entry node', { nodeId: id });
    }
  }

  // ---- edges
  const seenEdges = new Set<string>();
  const validEdges: Edge[] = [];
  const dataInputs = new Map<string, Edge[]>(); // "node:port" -> edges
  const execOutputs = new Map<string, Edge[]>();
  for (const e of graph.edges) {
    if (seenEdges.has(e.id)) {
      error('DUPLICATE_EDGE_ID', `Edge id "${e.id}" is used more than once`, { edgeId: e.id });
      continue;
    }
    seenEdges.add(e.id);
    if (!nodes.has(e.from.node) || !nodes.has(e.to.node)) {
      error('DANGLING_EDGE', `Edge ${e.id} references a node that does not exist`, { edgeId: e.id });
      continue;
    }
    const sp = ports.get(e.from.node);
    const dp = ports.get(e.to.node);
    if (!sp || !dp) continue; // unknown node type, already reported
    const out = findPort(sp, 'out', e.from.port);
    const inp = findPort(dp, 'in', e.to.port);
    if (!out || !inp) {
      error('UNKNOWN_PORT', `Edge ${e.id} references a port that does not exist`, {
        edgeId: e.id,
        nodeId: !out ? e.from.node : e.to.node,
      });
      continue;
    }
    const execEdge = out.type === 'exec' && inp.type === 'exec';
    const dataEdge = out.type !== 'exec' && inp.type !== 'exec';
    if ((!execEdge && !dataEdge) || (execEdge && e.kind !== 'exec') || (dataEdge && e.kind !== 'data')) {
      error('EDGE_KIND_MISMATCH', `Edge ${e.id} mixes execution and data ports`, { edgeId: e.id });
      continue;
    }
    if (dataEdge && !isAssignable(out.type, inp.type)) {
      error('TYPE_MISMATCH', `Cannot pass ${out.type} into ${inp.type} input "${inp.id}"`, {
        edgeId: e.id,
        nodeId: e.to.node,
      });
      continue;
    }
    validEdges.push(e);
    const key = dataEdge ? `${e.to.node}:${e.to.port}` : `${e.from.node}:${e.from.port}`;
    const bucket = dataEdge ? dataInputs : execOutputs;
    pushTo(bucket, key, e);
  }
  for (const [key, es] of dataInputs) {
    if (es.length > 1) {
      error('MULTIPLE_INPUT_EDGES', `Input ${key} has ${es.length} connections; a data input takes one`, {
        nodeId: es[0]!.to.node,
      });
    }
  }
  for (const [key, es] of execOutputs) {
    if (es.length > 1) {
      error('MULTIPLE_EXEC_EDGES', `Execution output ${key} has ${es.length} connections; it may have one`, {
        nodeId: es[0]!.from.node,
      });
    }
  }

  // ---- data cycles (iterative DFS; deterministic: node order, then edge order)
  const dataSucc = new Map<string, string[]>();
  const execSucc = new Map<string, string[]>();
  const producers = new Map<string, string[]>();
  for (const e of validEdges) {
    if (e.kind === 'data') {
      pushTo(dataSucc, e.from.node, e.to.node);
      pushTo(producers, e.to.node, e.from.node);
    } else pushTo(execSucc, e.from.node, e.to.node);
  }
  const color = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const reportedCycle = new Set<string>();
  for (const root of nodes.keys()) {
    if (color.has(root)) continue;
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    color.set(root, 1);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const succ = dataSucc.get(frame.id) ?? [];
      if (frame.next >= succ.length) {
        color.set(frame.id, 2);
        stack.pop();
        continue;
      }
      const next = succ[frame.next++]!;
      const c = color.get(next);
      if (c === 1) {
        if (!reportedCycle.has(next)) {
          reportedCycle.add(next);
          error('DATA_CYCLE', 'Data connections form a cycle', { nodeId: next });
        }
      } else if (c === undefined) {
        color.set(next, 1);
        stack.push({ id: next, next: 0 });
      }
    }
  }

  // ---- reachability and liveness
  const reachable = new Set<string>();
  const entry = entries[0];
  if (entry !== undefined) {
    const stack = [entry];
    while (stack.length) {
      const id = stack.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const t of execSucc.get(id) ?? []) if (!reachable.has(t)) stack.push(t);
    }
  }
  const live = new Set<string>(reachable);
  {
    const stack = [...reachable];
    while (stack.length) {
      for (const p of producers.get(stack.pop()!) ?? []) {
        if (!live.has(p)) {
          live.add(p);
          stack.push(p);
        }
      }
    }
  }
  for (const [id, def] of defs) {
    if (def.kind === 'exec' && !reachable.has(id)) {
      warn('UNREACHABLE', `${def.title} is never reached from Program Entry`, { nodeId: id });
    }
    for (const p of ports.get(id)?.inputs ?? []) {
      if (p.type === 'exec' || dataInputs.has(`${id}:${p.id}`)) continue;
      const msg = `${def.title}: input "${p.label || p.id}" is not connected`;
      if (live.has(id)) error('MISSING_INPUT', msg, { nodeId: id });
      else warn('MISSING_INPUT', msg, { nodeId: id });
    }
  }

  return { valid: !out.some((d) => d.severity === 'error'), diagnostics: out };
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
