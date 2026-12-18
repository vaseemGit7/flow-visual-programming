/**
 * Cycle pass: data connections must form a DAG.
 *
 * Iterative DFS (no recursion, safe on very deep graphs) over valid data
 * edges. Roots are visited in node order and successors in edge order, so the
 * output is deterministic. One DATA_CYCLE is reported per distinct node that
 * closes a cycle (the target of a back edge), in discovery order.
 */
import type { Edge } from '../../types';
import { pushTo, report, type AnalysisPass } from '../context';
import { edgeLoc, nodeLoc, type RelatedLocation } from '../diagnostics';

/**
 * Most cycle edges listed as related locations per diagnostic. Bounds the
 * total work to O(N+E) even when many long cycles share one DFS path.
 */
export const MAX_CYCLE_RELATED = 64;

interface Frame {
  readonly id: string;
  /** Edge the DFS followed to reach this node (undefined for a root). */
  readonly via: Edge | undefined;
  next: number;
}

const NONE: readonly Edge[] = [];

export const cyclesPass: AnalysisPass = {
  name: 'cycles',
  run(ctx) {
    const succ = new Map<string, Edge[]>();
    for (const e of ctx.validEdges) if (e.kind === 'data') pushTo(succ, e.from.node, e);

    const done = new Set<string>();
    const onStack = new Map<string, number>(); // node id -> index in `stack`
    const reported = new Set<string>();
    const stack: Frame[] = [];
    for (const root of ctx.index.nodes.keys()) {
      if (done.has(root)) continue;
      stack.push({ id: root, via: undefined, next: 0 });
      onStack.set(root, 0);
      while (stack.length > 0) {
        const frame = stack[stack.length - 1]!;
        const out = succ.get(frame.id) ?? NONE;
        if (frame.next >= out.length) {
          onStack.delete(frame.id);
          done.add(frame.id);
          stack.pop();
          continue;
        }
        const edge = out[frame.next++]!;
        const next = edge.to.node;
        const at = onStack.get(next);
        if (at !== undefined) {
          if (!reported.has(next)) {
            reported.add(next);
            const length = stack.length - at;
            report(ctx, {
              code: 'DATA_CYCLE',
              severity: 'error',
              params: { nodeId: next, length },
              primary: nodeLoc(next),
              related: cycleEdges(stack, at, edge),
            });
          }
        } else if (!done.has(next)) {
          onStack.set(next, stack.length);
          stack.push({ id: next, via: edge, next: 0 });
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
