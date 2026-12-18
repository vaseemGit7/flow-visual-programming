/**
 * Liveness pass: reachability from the entry over valid exec edges, and the
 * live set (reachable exec nodes plus their transitive data producers).
 *
 * Per node with a known type, in node order: UNREACHABLE (exec nodes not
 * reached from the first entry), then MISSING_INPUT for each unconnected data
 * input in port order — an error on live nodes, a warning on dead ones.
 */
import { portKey } from '../../model/graphIndex';
import { pushTo, report, type AnalysisPass } from '../context';
import { nodeLoc, portLoc } from '../diagnostics';

export const livenessPass: AnalysisPass = {
  name: 'liveness',
  run(ctx) {
    const execSucc = new Map<string, string[]>();
    const producers = new Map<string, string[]>();
    for (const e of ctx.validEdges) {
      if (e.kind === 'data') pushTo(producers, e.to.node, e.from.node);
      else pushTo(execSucc, e.from.node, e.to.node);
    }

    const reachable = new Set<string>();
    const entry = ctx.entries[0];
    if (entry !== undefined) {
      const stack = [entry];
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (reachable.has(id)) continue;
        reachable.add(id);
        for (const t of execSucc.get(id) ?? []) if (!reachable.has(t)) stack.push(t);
      }
    }
    const live = new Set<string>(reachable);
    const stack = [...reachable];
    while (stack.length > 0) {
      for (const p of producers.get(stack.pop()!) ?? []) {
        if (!live.has(p)) {
          live.add(p);
          stack.push(p);
        }
      }
    }

    const { defs, ports } = ctx.index;
    for (const [id, def] of defs) {
      if (def.kind === 'exec' && !reachable.has(id)) {
        report(ctx, {
          code: 'UNREACHABLE',
          severity: 'warning',
          params: { nodeId: id, title: def.title },
          primary: nodeLoc(id),
        });
      }
      for (const p of ports.get(id)?.inputs ?? []) {
        if (p.type === 'exec' || ctx.dataInputs.has(portKey(id, p.id))) continue;
        report(ctx, {
          code: 'MISSING_INPUT',
          severity: live.has(id) ? 'error' : 'warning',
          params: { nodeId: id, title: def.title, port: p.id, input: p.label || p.id },
          primary: portLoc(id, p.id, 'in'),
        });
      }
    }
  },
};
