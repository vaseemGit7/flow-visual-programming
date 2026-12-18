/** Diagnostic order is a contract: passes run in a fixed order, each emitting in a fixed order. */
import { describe, expect, it } from 'vitest';
import { validateGraph } from '../../../src/core';
import { ANALYSIS_PASSES } from '../../../src/core/analysis';
import { data, exec, graph, legacyView, node } from './fixtures';
import { legacyValidateGraph } from './legacyValidator';

describe('diagnostic ordering', () => {
  it('runs the passes in the documented order', () => {
    expect(ANALYSIS_PASSES.map((p) => p.name)).toEqual([
      'variables',
      'nodes',
      'entries',
      'edges',
      'occupancy',
      'cycles',
      'liveness',
    ]);
  });

  it('emits every pass in order, with config problems interleaved per node', () => {
    const g = graph(
      [
        node('n1', 'flow.entry'),
        node('c1', 'value.number', { value: Number.NaN }), // INVALID_CONFIG before the duplicate below
        node('n2', 'io.print'),
        node('n2', 'io.print'), // DUPLICATE_NODE_ID
        node('u1', 'nope'), // UNKNOWN_NODE_TYPE
        node('c2', 'math.arithmetic', { op: 'bogus' }), // INVALID_CONFIG after the unknown type
        node('n7', 'flow.entry'), // MULTIPLE_ENTRIES (after the node walk)
        node('s1', 'value.string', { value: 's' }),
        node('p2', 'io.print'),
        node('m1', 'math.arithmetic', { op: 'add' }),
        node('m2', 'math.arithmetic', { op: 'add' }),
      ],
      [
        exec('e1', 'n1', 'next', 'n2'),
        exec('e1', 'n1', 'next', 'p2'), // DUPLICATE_EDGE_ID
        exec('g1', 'ghost', 'next', 'n2'), // DANGLING_EDGE
        data('bp', 's1', 'n2', 'nope'), // UNKNOWN_PORT
        { ...data('km', 's1', 'n2', 'value'), kind: 'exec' }, // EDGE_KIND_MISMATCH
        data('tm', 's1', 'm1', 'a'), // TYPE_MISMATCH
        data('v1', 'm1', 'n2', 'value'),
        data('v2', 'c1', 'n2', 'value'), // MULTIPLE_INPUT_EDGES on n2.value
        exec('x2', 'n1', 'next', 'p2'), // MULTIPLE_EXEC_EDGES on n1.next
        data('cy1', 'm2', 'm1', 'a'),
        data('cy2', 'm1', 'm2', 'a'), // DATA_CYCLE
      ],
      [
        { name: 'x', type: 'number', initial: 0 },
        { name: 'x', type: 'number', initial: 'no' }, // DUPLICATE_VARIABLE, INVALID_VARIABLE
      ],
    );
    const r = validateGraph(g);
    expect(r.valid).toBe(false);
    expect(r.diagnostics.map((d) => `${d.code}:${d.nodeId ?? d.edgeId ?? ''}`)).toEqual([
      'DUPLICATE_VARIABLE:',
      'INVALID_VARIABLE:',
      'INVALID_CONFIG:c1',
      'DUPLICATE_NODE_ID:n2',
      'UNKNOWN_NODE_TYPE:u1',
      'INVALID_CONFIG:c2',
      'MULTIPLE_ENTRIES:n7',
      'DUPLICATE_EDGE_ID:e1',
      'DANGLING_EDGE:g1',
      'UNKNOWN_PORT:n2',
      'EDGE_KIND_MISMATCH:km',
      'TYPE_MISMATCH:m1',
      'MULTIPLE_INPUT_EDGES:n2',
      'MULTIPLE_EXEC_EDGES:n1',
      'DATA_CYCLE:m1',
      'MISSING_INPUT:c2',
      'MISSING_INPUT:c2',
      'UNREACHABLE:n7',
      'MISSING_INPUT:p2',
      'MISSING_INPUT:m1',
      'MISSING_INPUT:m2',
    ]);
    expect(r.diagnostics.map(legacyView)).toEqual(legacyValidateGraph(g).diagnostics.map((d) => ({ ...d })));
  });
});
