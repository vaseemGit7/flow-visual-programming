/** Editor state behaviour (undo grouping, no-op edits, drags, stale run results). */
import { describe, expect, it } from 'vitest';
import { runGraph, type Graph } from '../../src/core';
import { editorReducer, initialState, sameProgram, type EditorAction, type EditorState } from '../../src/app/state/editorReducer';
import { newGraph } from '../../src/app/state/initialGraph';

const apply = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, s);
/** A complete run as the runner dispatches it: started, then finished. */
const runOnce = (s: EditorState, runId = 1): EditorState => {
  const result = runGraph(s.graph, { maxSteps: s.maxSteps });
  return apply(s, { type: 'runStarted', runId, state: result }, { type: 'runFinished', runId, state: result, stopped: false });
};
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
    s = runOnce(apply(s, { type: 'select', selection: { kind: 'node', id: 'n3' } }));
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
    let s = runOnce(withTwoNumbers());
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

describe('run lifecycle', () => {
  it('ignores progress from a cancelled or older run', () => {
    let s = withTwoNumbers();
    const r = runGraph(s.graph);
    s = apply(s, { type: 'runStarted', runId: 1, state: r });
    expect(s.running).toBe(true);
    // Opening another graph ends the run in the reducer.
    s = apply(s, { type: 'replaceGraph', graph: s.graph, clean: true, message: 'opened' });
    expect(s.running).toBe(false);
    s = apply(s, { type: 'runProgress', runId: 1, state: r }, { type: 'runFinished', runId: 1, state: r, stopped: false });
    expect(s.lastRun).toBeNull();
  });

  it('a stopped run keeps its partial state and says so', () => {
    let s = withTwoNumbers();
    const r = runGraph(s.graph);
    s = apply(s, { type: 'runStarted', runId: 7, state: r }, { type: 'runFinished', runId: 7, state: r, stopped: true });
    expect(s.running).toBe(false);
    expect(s.runStopped).toBe(true);
    expect(s.message?.text).toMatch(/stopped by user/);
  });

  it('clamps the step limit', () => {
    const s = withTwoNumbers();
    expect(apply(s, { type: 'setMaxSteps', maxSteps: 0 }).maxSteps).toBe(s.maxSteps);
    expect(apply(s, { type: 'setMaxSteps', maxSteps: 1e12 }).maxSteps).toBe(10_000_000);
    expect(apply(s, { type: 'setMaxSteps', maxSteps: 2500.4 }).maxSteps).toBe(2500);
  });
});

it('a run finishing during a drag does not end the drag', () => {
  let s = withTwoNumbers();
  const r = runGraph(s.graph);
  s = apply(s, { type: 'dragStart' }, { type: 'runStarted', runId: 3, state: r }, { type: 'dragMove', nodeId: 'n2', position: { x: 9, y: 9 } });
  s = apply(s, { type: 'runFinished', runId: 3, state: r, stopped: false });
  expect(s.dragOrigin).not.toBeNull();
  const past = s.history.past.length;
  s = apply(s, { type: 'dragEnd' });
  expect(s.history.past.length).toBe(past + 1);
});
