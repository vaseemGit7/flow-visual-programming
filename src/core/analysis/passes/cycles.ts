/**
 * Cycle pass: data connections must form a DAG.
 *
 * Iterative DFS (no recursion, safe on very deep graphs) over valid data
 * edges. Roots are visited in node order and successors in edge order, so the
 * output is deterministic. One DATA_CYCLE is reported per distinct node that
 * closes a cycle (the target of a back edge), in discovery order.
 */
import type { Edge } from '../../types';
import { validAdjacency } from '../adjacency';
import { report, type AnalysisPass } from '../context';
import { edgeLoc, nodeLoc, type RelatedLocation } from '../diagnostics';

/**
 * Most cycle edges listed as related locations per diagnostic. Bounds the
 * total work to O(N+E) even when many long cycles share one DFS path.
 */
export const MAX_CYCLE_RELATED = 64;

interface Frame {
  /** Dense node number. */
  readonly node: number;
  /** Edge the DFS followed to reach this node (undefined for a root). */
  readonly via: Edge | undefined;
  /** Next position in this node's row of `dataOut`. */
  next: number;
}

const DONE = -2;
const UNSEEN = -1;

export const cyclesPass: AnalysisPass = {
  name: 'cycles',
  run(ctx) {
    const { ids, dataOut, dataEdges, dataTo } = validAdjacency(ctx);
    // state[n]: UNSEEN, DONE, or the node's position on the DFS stack.
    const state = new Int32Array(ids.length).fill(UNSEEN);
    const reported = new Uint8Array(ids.length);
    const stack: Frame[] = [];
    for (let root = 0; root < ids.length; root++) {
      if (state[root] !== UNSEEN) continue;
      stack.push({ node: root, via: undefined, next: dataOut.start[root]! });
      state[root] = 0;
      while (stack.length > 0) {
        const frame = stack[stack.length - 1]!;
        if (frame.next >= dataOut.start[frame.node + 1]!) {
          state[frame.node] = DONE;
          stack.pop();
          continue;
        }
        const k = dataOut.items[frame.next++]!;
        const edge = dataEdges[k]!;
        const next = edge.to.node;
        const n = dataTo[k]!;
        const at = state[n]!;
        if (at >= 0) {
          if (!reported[n]) {
            reported[n] = 1;
            const length = stack.length - at;
            report(ctx, {
              code: 'DATA_CYCLE',
              severity: 'error',
              params: { nodeId: next, length },
              primary: nodeLoc(next),
              related: cycleEdges(stack, at, edge),
            });
          }
        } else if (at === UNSEEN) {
          state[n] = stack.length;
          stack.push({ node: n, via: edge, next: dataOut.start[n]! });
        }
      }
    }
  },
};

/** The cycle's edges starting at `stack[at]`, ending with the closing edge; capped. */
function cycleEdges(stack: readonly Frame[], at: number, closing: Edge): RelatedLocation[] {
  const related: RelatedLocation[] = [];
  for (let i = at + 1; i < stack.length && related.length < MAX_CYCLE_RELATED - 1; i++) {
    related.push({ location: edgeLoc(stack[i]!.via!.id), label: 'part of the cycle' });
  }
  related.push({ location: edgeLoc(closing.id), label: 'closes the cycle' });
  return related;
}
