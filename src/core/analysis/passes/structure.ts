/**
 * Structure passes: variable declarations, node ids and types (with each
 * node's config checks), and the entry-point count.
 */
import { VARIABLE_NAME_PATTERN } from '../../model/graph';
import { isValue, typeOfValue } from '../../runtime/values';
import { report, type AnalysisPass } from '../context';
import { graphLoc, nodeLoc, variableLoc } from '../diagnostics';
import { checkNodeConfig } from './config';

/** Per variable, in declaration order: DUPLICATE_VARIABLE, INVALID_VARIABLE (name), INVALID_VARIABLE (initial). */
export const variablesPass: AnalysisPass = {
  name: 'variables',
  run(ctx) {
    const seen = new Set<string>();
    for (const v of ctx.graph.variables) {
      const name = String(v.name);
      if (seen.has(v.name)) {
        report(ctx, {
          code: 'DUPLICATE_VARIABLE',
          severity: 'error',
          params: { name },
          primary: variableLoc(name),
          related: [{ location: variableLoc(name), label: 'first declared here' }],
        });
      }
      seen.add(v.name);
      if (!VARIABLE_NAME_PATTERN.test(v.name)) {
        report(ctx, {
          code: 'INVALID_VARIABLE',
          severity: 'error',
          params: { name, problem: 'name' },
          primary: variableLoc(name),
        });
      }
      if (!isValue(v.initial) || typeOfValue(v.initial) !== v.type) {
        report(ctx, {
          code: 'INVALID_VARIABLE',
          severity: 'error',
          params: { name, problem: 'initial', type: String(v.type) },
          primary: variableLoc(name),
        });
      }
    }
  },
};

/**
 * Per node, in graph order: DUPLICATE_NODE_ID (and nothing else for that
 * node), or UNKNOWN_NODE_TYPE, or that node's INVALID_CONFIG problems.
 * Records entry nodes for later passes.
 */
export const nodesPass: AnalysisPass = {
  name: 'nodes',
  run(ctx) {
    const seen = new Set<string>();
    const { defs } = ctx.index;
    for (const n of ctx.graph.nodes) {
      if (seen.has(n.id)) {
        report(ctx, {
          code: 'DUPLICATE_NODE_ID',
          severity: 'error',
          params: { nodeId: n.id },
          primary: nodeLoc(n.id),
          related: [{ location: nodeLoc(n.id), label: 'first use of this id' }],
        });
        continue;
      }
      seen.add(n.id);
      // The index resolves the first node with each id, which is `n` here.
      const def = defs.get(n.id);
      if (!def) {
        report(ctx, {
          code: 'UNKNOWN_NODE_TYPE',
          severity: 'error',
          params: { nodeId: n.id, type: String(n.type) },
          primary: nodeLoc(n.id),
        });
        continue;
      }
      if (def.kind === 'exec' && def.isEntry) ctx.entries.push(n.id);
      checkNodeConfig(ctx, n, def);
    }
  },
};

/** NO_ENTRY, or one MULTIPLE_ENTRIES per entry after the first. */
export const entriesPass: AnalysisPass = {
  name: 'entries',
  run(ctx) {
    const { entries } = ctx;
    if (entries.length === 0) {
      report(ctx, { code: 'NO_ENTRY', severity: 'error', params: {}, primary: graphLoc() });
    }
    const first = entries[0];
    if (first === undefined) return;
    for (let i = 1; i < entries.length; i++) {
      const id = entries[i]!;
      report(ctx, {
        code: 'MULTIPLE_ENTRIES',
        severity: 'error',
        params: { nodeId: id, count: entries.length },
        primary: nodeLoc(id),
        related: [{ location: nodeLoc(first), label: 'first Program Entry' }],
      });
    }
  },
};
