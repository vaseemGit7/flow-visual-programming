/**
 * Config pass: a node definition's own semantic checks on a node's config
 * (unknown op, unselected/unknown variable, non-finite constant, ...).
 *
 * Runs per node from inside the structure pass's node walk, because config
 * problems are reported interleaved with that node's structural diagnostics
 * (see the order documented in `validate.ts`).
 */
import type { NodeDefinition } from '../../nodes/definition';
import type { NodeInstance } from '../../types';
import { report, type AnalysisContext } from '../context';
import { nodeLoc } from '../diagnostics';

export function checkNodeConfig(ctx: AnalysisContext, node: NodeInstance, def: NodeDefinition): void {
  for (const problem of def.validateConfig(node, ctx.index.ctx)) {
    report(ctx, {
      code: 'INVALID_CONFIG',
      severity: 'error',
      params: { nodeId: node.id, title: def.title, problem: String(problem) },
      primary: nodeLoc(node.id),
    });
  }
}
