/** Editor state behaviour (undo grouping, no-op edits, drags, stale run results). */
import { describe, expect, it } from 'vitest';
import type { Graph } from '../../src/core';
import { editorReducer, initialState, sameProgram, type EditorAction, type EditorState } from '../../src/app/state/editorReducer';
import { newGraph } from '../../src/app/state/initialGraph';

const apply = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, s);
const value = (g: Graph, id: string) => g.nodes.find((n) => n.id === id)?.config['value'];

function withTwoNumbers(): EditorState {
  return apply(
    initialState(newGraph()),
    { type: 'addNode', nodeType: 'value.number', position: { x: 0, y: 0 } },
    { type: 'addNode', nodeType: 'value.number', position: { x: 0, y: 200 } },
  );
}

describe('editor reducer', () => {
  it('typing into one field is one undo step, but separate edits are separate steps', () => {
    let s = withTwoNumbers(); // n2, n3
    s = apply(s, { type: 'updateConfig', nodeId: 'n2', patch: { value: 1 } }, { type: 'updateConfig', nodeId: 'n2', patch: { value: 12 } });
    s = apply(s, { type: 'select', selection: { kind: 'node', id: 'n3' } }, { type: 'run' });
    s = apply(s, { type: 'select', selection: { kind: 'node', id: 'n2' } }, { type: 'updateConfig', nodeId: 'n2', patch: { value: 7 } });
    s = apply(s, { type: 'undo' });
    expect(value(s.graph, 'n2')).toBe(12);
    s = apply(s, { type: 'undo' });
    expect(value(s.graph, 'n2')).toBe(0);
  });

  it('no-op edits create no history entry and do not mark the project dirty', () => {
    const s = withTwoNumbers();
    const t = apply(s, { type: 'updateConfig', nodeId: 'n2', patch: { value: 0 } });
    expect(t.history).toBe(s.history);
    expect(t.graph).toBe(s.graph);
  });

  it('a drag is one undo step; a drag back to the start records nothing', () => {
    let s = withTwoNumbers();
    const before = s.graph;
    s = apply(
      s,
      { type: 'dragStart' },
      { type: 'dragMove', nodeId: 'n2', position: { x: 50, y: 50 } },
      { type: 'dragMove', nodeId: 'n2', position: { x: 90, y: 90 } },
      { type: 'dragEnd' },
    );
    expect(s.history.past.length).toBe(3); // two adds + one drag
    s = apply(s, { type: 'undo' });
    expect(s.graph).toBe(before);
  });

  it('an edit during a drag commits the drag first, keeping history linear', () => {
    let s = withTwoNumbers();
    const before = s.graph;
    s = apply(
      s,
      { type: 'select', selection: { kind: 'node', id: 'n3' } },
      { type: 'dragStart' },
      { type: 'dragMove', nodeId: 'n2', position: { x: 50, y: 50 } },
      { type: 'removeSelection' },
      { type: 'dragEnd' },
    );
    expect(s.graph.nodes.map((n) => n.id)).toEqual(['n1', 'n2']);
    s = apply(s, { type: 'undo' });
    expect(s.graph.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
    expect(s.graph.nodes.find((n) => n.id === 'n2')?.position).toEqual({ x: 50, y: 50 });
    s = apply(s, { type: 'undo' });
    expect(s.graph).toBe(before);
  });

  it('run results are stale after a program edit but not after a move', () => {
    let s = apply(withTwoNumbers(), { type: 'run' });
    expect(sameProgram(s.lastRunGraph, s.graph)).toBe(true);
    s = apply(s, { type: 'dragStart' }, { type: 'dragMove', nodeId: 'n2', position: { x: 5, y: 5 } }, { type: 'dragEnd' });
    expect(sameProgram(s.lastRunGraph, s.graph)).toBe(true);
    s = apply(s, { type: 'updateConfig', nodeId: 'n2', patch: { value: 3 } });
    expect(sameProgram(s.lastRunGraph, s.graph)).toBe(false);
  });
});

it('a drag that ends where it started records nothing', () => {
  let s = withTwoNumbers();
  const past = s.history.past.length;
  s = apply(s, { type: 'dragStart' }, { type: 'dragMove', nodeId: 'n2', position: { x: 0, y: 0 } }, { type: 'dragEnd' });
  expect(s.history.past.length).toBe(past);
});
