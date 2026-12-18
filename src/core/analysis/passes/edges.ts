/**
 * Edge passes: per-edge well-formedness and typing, then port occupancy.
 * Produces `ctx.validEdges`, `ctx.dataInputs` and `ctx.execOutputs`, which
 * the cycle and liveness passes build on (they never see invalid edges).
 */
import { portKey } from '../../model/graphIndex';
import { findPort } from '../../nodes/registry';
import { isAssignable } from '../../runtime/values';
import type { Edge } from '../../types';
import { pushTo, report, type AnalysisPass } from '../context';
import { edgeLoc, nodeLoc, portLoc, type RelatedLocation } from '../diagnostics';

/**
 * Per edge, in graph order, at most one of: DUPLICATE_EDGE_ID, DANGLING_EDGE,
 * UNKNOWN_PORT, EDGE_KIND_MISMATCH, TYPE_MISMATCH. Edges between existing
 * nodes of which one has an unknown type are skipped silently (the node was
 * already reported).
 */
export const edgesPass: AnalysisPass = {
  name: 'edges',
  run(ctx) {
    const { nodes, ports } = ctx.index;
    const seen = new Set<string>();
    for (const e of ctx.graph.edges) {
      if (seen.has(e.id)) {
        report(ctx, {
          code: 'DUPLICATE_EDGE_ID',
          severity: 'error',
          params: { edgeId: e.id },
          primary: edgeLoc(e.id),
          related: [{ location: edgeLoc(e.id), label: 'first use of this id' }],
        });
        continue;
      }
      seen.add(e.id);
      const hasFrom = nodes.has(e.from.node);
      const hasTo = nodes.has(e.to.node);
      if (!hasFrom || !hasTo) {
        const related: RelatedLocation[] = [];
        if (!hasFrom) related.push({ location: nodeLoc(e.from.node), label: 'source node does not exist' });
        if (!hasTo) related.push({ location: nodeLoc(e.to.node), label: 'target node does not exist' });
        report(ctx, { code: 'DANGLING_EDGE', severity: 'error', params: { edgeId: e.id }, primary: edgeLoc(e.id), related });
        continue;
      }
      const sp = ports.get(e.from.node);
      const dp = ports.get(e.to.node);
      if (!sp || !dp) continue; // unknown node type, already reported
      const out = findPort(sp, 'out', e.from.port);
      const inp = findPort(dp, 'in', e.to.port);
      if (!out || !inp) {
        const [node, port, direction] = !out
          ? [e.from.node, e.from.port, 'out' as const]
          : [e.to.node, e.to.port, 'in' as const];
        report(ctx, {
          code: 'UNKNOWN_PORT',
          severity: 'error',
          params: { edgeId: e.id, nodeId: node, port: String(port), direction },
          primary: portLoc(node, port, direction),
          related: [{ location: edgeLoc(e.id), label: 'this edge' }],
          edgeId: e.id,
        });
        continue;
      }
      const execEdge = out.type === 'exec' && inp.type === 'exec';
      const dataEdge = out.type !== 'exec' && inp.type !== 'exec';
      if ((!execEdge && !dataEdge) || (execEdge && e.kind !== 'exec') || (dataEdge && e.kind !== 'data')) {
        report(ctx, {
          code: 'EDGE_KIND_MISMATCH',
          severity: 'error',
          params: { edgeId: e.id, kind: String(e.kind), fromType: out.type, toType: inp.type },
          primary: edgeLoc(e.id),
          related: [
            { location: portLoc(e.from.node, e.from.port, 'out'), label: `${out.type} output` },
            { location: portLoc(e.to.node, e.to.port, 'in'), label: `${inp.type} input` },
          ],
        });
        continue;
      }
      if (dataEdge && !isAssignable(out.type, inp.type)) {
        report(ctx, {
          code: 'TYPE_MISMATCH',
          severity: 'error',
          params: { edgeId: e.id, fromType: out.type, toType: inp.type, port: inp.id },
          primary: portLoc(e.to.node, e.to.port, 'in'),
          related: [
            { location: edgeLoc(e.id), label: 'this edge' },
            { location: portLoc(e.from.node, e.from.port, 'out'), label: `produces ${out.type}` },
          ],
          edgeId: e.id,
        });
        continue;
      }
      ctx.validEdges.push(e);
      if (dataEdge) pushTo(ctx.dataInputs, portKey(e.to.node, e.to.port), e);
      else pushTo(ctx.execOutputs, portKey(e.from.node, e.from.port), e);
    }
  },
};

/**
 * All MULTIPLE_INPUT_EDGES (by data input, in order of the input's first valid
 * edge), then all MULTIPLE_EXEC_EDGES (by exec output, likewise).
 */
export const occupancyPass: AnalysisPass = {
  name: 'occupancy',
  run(ctx) {
    for (const es of ctx.dataInputs.values()) {
      if (es.length < 2) continue;
      const { node, port } = es[0]!.to;
      report(ctx, {
        code: 'MULTIPLE_INPUT_EDGES',
        severity: 'error',
        params: { nodeId: node, port: String(port), count: es.length },
        primary: portLoc(node, port, 'in'),
        related: edgeList(es),
      });
    }
    for (const es of ctx.execOutputs.values()) {
      if (es.length < 2) continue;
      const { node, port } = es[0]!.from;
      report(ctx, {
        code: 'MULTIPLE_EXEC_EDGES',
        severity: 'error',
        params: { nodeId: node, port: String(port), count: es.length },
        primary: portLoc(node, port, 'out'),
        related: edgeList(es),
      });
    }
  },
};

const edgeList = (es: readonly Edge[]): RelatedLocation[] =>
  es.map((e, i) => ({ location: edgeLoc(e.id), label: `connection ${i + 1}` }));
