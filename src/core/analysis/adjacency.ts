/**
 * Integer adjacency over the VALID edges of one validation run, shared by the
 * cycle and liveness passes. Nodes are numbered densely in index (first
 * occurrence, graph) order; per-node lists are in edge order (stable counting
 * sort), so traversals visit neighbours exactly as a list-per-node map would.
 */
import type { Edge } from '../types';
import type { AnalysisContext } from './context';

/** Compressed sparse rows: items of row r are items[start[r] .. start[r+1]). */
export interface Csr {
  readonly start: Int32Array;
  readonly items: Int32Array;
}

export interface ValidAdjacency {
  /** Dense number -> node id. */
  readonly ids: readonly string[];
  readonly dense: ReadonlyMap<string, number>;
  /** Valid data edges, as indexes into `dataEdges`, by source node. */
  readonly dataOut: Csr;
  readonly dataEdges: readonly Edge[];
  /** Target node number of each entry in `dataEdges`. */
  readonly dataTo: Int32Array;
  /** Producer node numbers of valid data edges, by consumer node. */
  readonly dataIn: Csr;
  /** Target node numbers of valid exec edges, by source node. */
  readonly execOut: Csr;
}

const cache = new WeakMap<AnalysisContext, { edgeCount: number; adj: ValidAdjacency }>();

/**
 * Built once per validation run, after the edges pass has produced `validEdges`
 * (`validEdges` only grows, so its length identifies the version).
 */
export function validAdjacency(ctx: AnalysisContext): ValidAdjacency {
  const hit = cache.get(ctx);
  if (hit && hit.edgeCount === ctx.validEdges.length) return hit.adj;
  const adj = build(ctx);
  cache.set(ctx, { edgeCount: ctx.validEdges.length, adj });
  return adj;
}

function build(ctx: AnalysisContext): ValidAdjacency {
  const ids = [...ctx.index.nodes.keys()];
  const dense = new Map<string, number>();
  ids.forEach((id, i) => dense.set(id, i));
  const n = ids.length;

  const dataEdges: Edge[] = [];
  const dFrom: number[] = [];
  const dTo: number[] = [];
  const xFrom: number[] = [];
  const xTo: number[] = [];
  for (const e of ctx.validEdges) {
    const f = dense.get(e.from.node)!;
    const t = dense.get(e.to.node)!;
    if (e.kind === 'data') {
      dFrom.push(f);
      dTo.push(t);
      dataEdges.push(e);
    } else {
      xFrom.push(f);
      xTo.push(t);
    }
  }
  return {
    ids,
    dense,
    dataEdges,
    dataTo: Int32Array.from(dTo),
    dataOut: csr(n, dFrom, dFrom.map((_, i) => i)),
    dataIn: csr(n, dTo, dFrom),
    execOut: csr(n, xFrom, xTo),
  };
}

/** Group `items[i]` under row `rows[i]`, keeping input order within each row. */
function csr(n: number, rows: readonly number[], items: readonly number[]): Csr {
  const start = new Int32Array(n + 1);
  for (const r of rows) start[r + 1]! += 1;
  for (let i = 0; i < n; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, n);
  const out = new Int32Array(rows.length);
  for (let i = 0; i < rows.length; i++) out[fill[rows[i]!]!++] = items[i]!;
  return { start, items: out };
}
