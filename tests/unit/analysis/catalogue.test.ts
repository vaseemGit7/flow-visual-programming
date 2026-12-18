import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DIAGNOSTIC_CODES, MESSAGES, renderMessage } from '../../../src/core/analysis';
import { validateGraph } from '../../../src/core';
import { malformedGraphArb } from './fixtures';

describe('message catalogue', () => {
  it('has exactly one renderer per diagnostic code', () => {
    expect(new Set(DIAGNOSTIC_CODES).size).toBe(DIAGNOSTIC_CODES.length);
    expect(Object.keys(MESSAGES).sort()).toEqual([...DIAGNOSTIC_CODES].sort());
    for (const code of DIAGNOSTIC_CODES) expect(typeof renderMessage(code, {})).toBe('string');
  });

  it('every emitted message is rendered from the diagnostic params', { timeout: 60_000 }, async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.property(malformedGraphArb, (g) => {
        for (const d of validateGraph(g).diagnostics) {
          seen.add(d.code);
          expect(DIAGNOSTIC_CODES).toContain(d.code);
          expect(d.message).toBe(renderMessage(d.code, d.params));
        }
      }),
      { numRuns: 3000, seed: 20261219 }, // fixed seed: the coverage check below is deterministic
    );
    // The random graphs reach every code, so the property covers the whole catalogue.
    expect([...seen].sort()).toEqual([...DIAGNOSTIC_CODES].sort());
  });

  it('renders the historical wording', () => {
    expect(renderMessage('TYPE_MISMATCH', { fromType: 'string', toType: 'number', port: 'a' })).toBe(
      'Cannot pass string into number input "a"',
    );
    expect(renderMessage('MULTIPLE_INPUT_EDGES', { nodeId: 'n', port: 'a', count: 2 })).toBe(
      'Input n:a has 2 connections; a data input takes one',
    );
    expect(renderMessage('INVALID_VARIABLE', { name: 'x', problem: 'initial', type: 'number' })).toBe(
      'Initial value of "x" is not a number',
    );
    expect(renderMessage('INVALID_VARIABLE', { name: '1x', problem: 'name' })).toBe('Invalid variable name "1x"');
  });
});
