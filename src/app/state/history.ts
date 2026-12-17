import type { Graph } from '../../core';

/** Undo/redo stacks of immutable graph snapshots. */
export interface History {
  readonly past: readonly Graph[];
  readonly future: readonly Graph[];
}

export const HISTORY_LIMIT = 100;

export const emptyHistory: History = { past: [], future: [] };

/** Record `previous` as an undo point; any redo branch is discarded. */
export function record(history: History, previous: Graph, limit = HISTORY_LIMIT): History {
  const past = [...history.past, previous];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, future: [] };
}

export function undo(history: History, current: Graph): { history: History; graph: Graph } | null {
  const graph = history.past[history.past.length - 1];
  if (!graph) return null;
  return { graph, history: { past: history.past.slice(0, -1), future: [current, ...history.future] } };
}

export function redo(history: History, current: Graph): { history: History; graph: Graph } | null {
  const graph = history.future[0];
  if (!graph) return null;
  return { graph, history: { past: [...history.past, current], future: history.future.slice(1) } };
}
