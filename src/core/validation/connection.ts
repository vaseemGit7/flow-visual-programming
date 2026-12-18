import { dataAncestors, getGraphIndex, portKey } from '../model/graphIndex';
import { builtinRegistry, findPort, type NodeRegistry } from '../nodes/registry';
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
  const index = getGraphIndex(graph, registry);
  const src = index.nodes.get(from.node);
  const dst = index.nodes.get(to.node);
  if (!src) return { ok: false, reason: `Source node "${from.node}" does not exist` };
  if (!dst) return { ok: false, reason: `Target node "${to.node}" does not exist` };

  const srcPorts = index.ports.get(src.id);
  const dstPorts = index.ports.get(dst.id);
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
  if (dataAncestors(index, from.node).has(to.node)) {
    return { ok: false, reason: 'Connection would create a data cycle' };
  }
  return { ok: true, kind: 'data' };
}

/**
 * Adding a data edge producer → consumer creates a cycle iff the consumer is
 * already a (transitive) producer of the producer, or they are the same node.
 */
export function wouldCreateDataCycle(graph: Graph, producer: string, consumer: string): boolean {
  return dataAncestors(getGraphIndex(graph), producer).has(consumer);
}

/**
 * Every input port that `checkConnection(graph, from, input)` would accept,
 * as a set of `${node}:${port}` keys. One O(N+E) pass, so an editor can call
 * it once when a wire drag starts instead of checking each port per frame.
 */
export function connectableInputs(
  graph: Graph,
  from: PortRef,
  registry: NodeRegistry = builtinRegistry,
): Set<string> {
  const index = getGraphIndex(graph, registry);
  const result = new Set<string>();
  const srcPorts = index.nodes.has(from.node) ? index.ports.get(from.node) : undefined;
  const out = srcPorts && findPort(srcPorts, 'out', from.port);
  if (!out) return result;
  const blocked = out.type === 'exec' ? null : dataAncestors(index, from.node);
  for (const [nodeId, ports] of index.ports) {
    if (blocked?.has(nodeId)) continue;
    for (const inp of ports.inputs) {
      const ok = out.type === 'exec' ? inp.type === 'exec' : inp.type !== 'exec' && isAssignable(out.type, inp.type);
      if (ok) result.add(portKey(nodeId, inp.id));
    }
  }
  return result;
}

