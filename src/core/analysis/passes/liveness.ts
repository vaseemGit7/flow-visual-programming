/**
 * Liveness pass: reachability from the entry over valid exec edges, and the
 * live set (reachable exec nodes plus their transitive data producers).
 *
 * Per node with a known type, in node order: UNREACHABLE (exec nodes not
 * reached from the first entry), then MISSING_INPUT for each unconnected data
 * input in port order — an error on live nodes, a warning on dead ones.
 */
import { portKey } from '../../model/graphIndex';
import { validAdjacency } from '../adjacency';
import { report, type AnalysisPass } from '../context';
import { nodeLoc, portLoc } from '../diagnostics';

export const livenessPass: AnalysisPass = {
  name: 'liveness',
  run(ctx) {
    const { ids, dense, dataIn, execOut } = validAdjacency(ctx);
    const reachable = new Uint8Array(ids.length);
    const live = new Uint8Array(ids.length);
    const entry = ctx.entries[0];
    const stack: number[] = [];
    if (entry !== undefined) {
      stack.push(dense.get(entry)!);
      while (stack.length > 0) {
        const n = stack.pop()!;
        if (reachable[n]) continue;
        reachable[n] = 1;
        live[n] = 1;
        for (let i = execOut.start[n]!; i < execOut.start[n + 1]!; i++) {
          const t = execOut.items[i]!;
          if (!reachable[t]) stack.push(t);
        }
      }
    }
    // Live = reachable exec nodes plus their transitive data producers.
    for (let n = 0; n < ids.length; n++) if (reachable[n]) stack.push(n);
    while (stack.length > 0) {
      const n = stack.pop()!;
      for (let i = dataIn.start[n]!; i < dataIn.start[n + 1]!; i++) {
        const p = dataIn.items[i]!;
        if (!live[p]) {
          live[p] = 1;
          stack.push(p);
        }
      }
    }

    const { defs, ports } = ctx.index;
    for (const [id, def] of defs) {
      if (def.kind === 'exec' && !reachable[dense.get(id)!]) {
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
          severity: live[dense.get(id)!] ? 'error' : 'warning',
          params: { nodeId: id, title: def.title, port: p.id, input: p.label || p.id },
          primary: portLoc(id, p.id, 'in'),
        });
      }
    }
  },
};
