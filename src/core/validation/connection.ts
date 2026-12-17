import { builtinRegistry, definitionContext, findPort, portsOf, type NodeRegistry } from '../nodes/registry';
import { isAssignable } from '../runtime/values';
import type { EdgeKind, Graph, PortRef } from '../types';

export type ConnectionCheck = { ok: true; kind: EdgeKind } | { ok: false; reason: string };

/**
 * Can an edge be drawn from output `from` to input `to`?
 * This checks compatibility only. Occupancy (an input that already has an
 * edge) is resolved by `connect`, which replaces the old edge.
 */
export function checkConnection(
  graph: Graph,
  from: PortRef,
  to: PortRef,
  registry: NodeRegistry = builtinRegistry,
): ConnectionCheck {
  const src = graph.nodes.find((n) => n.id === from.node);
  const dst = graph.nodes.find((n) => n.id === to.node);
  if (!src) return { ok: false, reason: `Source node "${from.node}" does not exist` };
  if (!dst) return { ok: false, reason: `Target node "${to.node}" does not exist` };

  const ctx = definitionContext(graph);
  const srcPorts = portsOf(src, ctx, registry);
  const dstPorts = portsOf(dst, ctx, registry);
  if (!srcPorts) return { ok: false, reason: `Unknown node type "${src.type}"` };
  if (!dstPorts) return { ok: false, reason: `Unknown node type "${dst.type}"` };

  const out = findPort(srcPorts, 'out', from.port);
  const inp = findPort(dstPorts, 'in', to.port);
  if (!out) return { ok: false, reason: `"${from.port}" is not an output of ${src.type}` };
  if (!inp) return { ok: false, reason: `"${to.port}" is not an input of ${dst.type}` };

  const srcExec = out.type === 'exec';
  const dstExec = inp.type === 'exec';
  if (srcExec !== dstExec) {
    return { ok: false, reason: 'Execution ports can only connect to execution ports' };
  }
  if (srcExec) return { ok: true, kind: 'exec' };

  if (!isAssignable(out.type, inp.type)) {
    return { ok: false, reason: `Type mismatch: ${out.type} cannot connect to ${inp.type}` };
  }
  if (wouldCreateDataCycle(graph, from.node, to.node)) {
    return { ok: false, reason: 'Connection would create a data cycle' };
  }
  return { ok: true, kind: 'data' };
}

/** Adding a data edge producer → consumer creates a cycle iff consumer already reaches producer. */
export function wouldCreateDataCycle(graph: Graph, producer: string, consumer: string): boolean {
  if (producer === consumer) return true;
  const seen = new Set<string>();
  const stack = [consumer];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === producer) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of graph.edges) {
      if (e.kind === 'data' && e.from.node === cur) stack.push(e.to.node);
    }
  }
  return false;
}
