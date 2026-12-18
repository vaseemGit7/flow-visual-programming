/**
 * Editor state. Every graph change goes through a pure core operation; this
 * reducer only adds selection, viewport, history and run/message bookkeeping.
 */
import {
  addNode,
  addVariable,
  connect,
  disconnect,
  moveNode,
  removeNode,
  removeVariable,
  renameGraph,
  updateNodeConfig,
  updateVariable,
  DEFAULT_MAX_STEPS,
  type ExecutionState,
  type Graph,
  type PortRef,
  type Position,
  type Value,
  type ValueType,
  type VariableDecl,
} from '../../core';
import { findFreeSpot, screenToWorld, type Size, type Viewport } from '../editor/geometry';
import { estimateSize, layoutNodes, nodeRect } from '../editor/layout';
import { emptyHistory, record, redo, undo, type History } from './history';

export type Selection = { readonly kind: 'node' | 'edge'; readonly id: string } | null;

export interface Message {
  readonly text: string;
  readonly kind: 'info' | 'error';
  /** Increments on every message so identical texts still re-render. */
  readonly seq: number;
}

export interface EditorState {
  readonly graph: Graph;
  readonly selection: Selection;
  readonly viewport: Viewport;
  readonly history: History;
  readonly lastRun: ExecutionState | null;
  /** The graph `lastRun` executed. Compare with `sameProgram` to know if results are stale. */
  readonly lastRunGraph: Graph | null;
  /** True while a run is executing in slices (see state/runner.ts). */
  readonly running: boolean;
  /** Identifies the current run; progress from an older or cancelled run is ignored. */
  readonly runId: number;
  /** True if the last run was stopped by the user before finishing. */
  readonly runStopped: boolean;
  /** Step limit used for runs. */
  readonly maxSteps: number;
  readonly message: Message | null;
  /** Graph as last saved/opened; `graph !== cleanGraph` means unsaved changes. */
  readonly cleanGraph: Graph;
  /** Consecutive commits with the same key collapse into one undo entry (typing). */
  readonly coalesceKey: string | null;
  /** Graph before the current node drag started (null when not dragging). */
  readonly dragOrigin: Graph | null;
  readonly addCount: number;
  readonly canvasSize: Size;
}

export type EditorAction =
  | { type: 'addNode'; nodeType: string; position?: Position }
  | { type: 'removeSelection' }
  | { type: 'connect'; from: PortRef; to: PortRef }
  | { type: 'disconnect'; edgeId: string }
  | { type: 'updateConfig'; nodeId: string; patch: Readonly<Record<string, Value>> }
  | { type: 'addVariable'; decl: VariableDecl }
  | { type: 'updateVariable'; name: string; patch: { name?: string; type?: ValueType; initial?: Value } }
  | { type: 'removeVariable'; name: string }
  | { type: 'renameGraph'; name: string }
  | { type: 'dragStart' }
  | { type: 'dragMove'; nodeId: string; position: Position }
  | { type: 'dragEnd' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'select'; selection: Selection }
  | { type: 'setViewport'; viewport: Viewport }
  | { type: 'setCanvasSize'; size: Size }
  | { type: 'runStarted'; runId: number; state: ExecutionState }
  | { type: 'runProgress'; runId: number; state: ExecutionState }
  | { type: 'runFinished'; runId: number; state: ExecutionState; stopped: boolean }
  | { type: 'setMaxSteps'; maxSteps: number }
  | { type: 'message'; text: string; kind?: 'info' | 'error' }
  | { type: 'replaceGraph'; graph: Graph; clean: boolean; message: string }
  | { type: 'markSaved'; message: string };

export const MAX_STEPS_LIMIT = 10_000_000;

export const INITIAL_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export function initialState(graph: Graph): EditorState {
  return {
    graph,
    selection: null,
    viewport: INITIAL_VIEWPORT,
    history: emptyHistory,
    lastRun: null,
    lastRunGraph: null,
    running: false,
    runId: 0,
    runStopped: false,
    maxSteps: DEFAULT_MAX_STEPS,
    message: null,
    cleanGraph: graph,
    coalesceKey: null,
    dragOrigin: null,
    addCount: 0,
    canvasSize: { width: 800, height: 500 },
  };
}

function withMessage(state: EditorState, text: string, kind: 'info' | 'error' = 'info'): EditorState {
  return { ...state, message: { text, kind, seq: (state.message?.seq ?? 0) + 1 } };
}

/** Apply a new graph as one undoable step (or merge into the previous step for the same key). */
function commit(state: EditorState, graph: Graph, key: string | null = null): EditorState {
  if (graph === state.graph) return state;
  const merge = key !== null && key === state.coalesceKey;
  return {
    ...state,
    graph,
    history: merge ? state.history : record(state.history, state.graph),
    coalesceKey: key,
  };
}

/**
 * True if two graphs describe the same program (node positions may differ).
 * Relies on the core returning identical node config / edge / variable objects
 * for edits that do not touch them.
 */
export function sameProgram(a: Graph | null, b: Graph | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.edges !== b.edges || a.variables !== b.variables || a.nodes.length !== b.nodes.length) return false;
  return a.nodes.every((n, i) => {
    const m = b.nodes[i]!;
    return n.id === m.id && n.type === m.type && n.config === m.config;
  });
}

/** Actions that only touch view state and may happen in the middle of a drag. */
const VIEW_ACTIONS = new Set<EditorAction['type']>([
  'dragMove',
  'dragEnd',
  'setViewport',
  'setCanvasSize',
  'message',
  'select',
  'runStarted',
  'runProgress',
  'runFinished',
  'setMaxSteps',
]);

/** Record the in-progress drag (if any) as one history entry and end it. */
function finishDrag(state: EditorState): EditorState {
  const origin = state.dragOrigin;
  if (!origin) return state;
  if (origin === state.graph) return { ...state, dragOrigin: null };
  return { ...state, dragOrigin: null, history: record(state.history, origin), coalesceKey: null };
}

/** Drop a selection that points at something no longer in the graph. */
function fixSelection(graph: Graph, selection: Selection): Selection {
  if (!selection) return null;
  const exists =
    selection.kind === 'node'
      ? graph.nodes.some((n) => n.id === selection.id)
      : graph.edges.some((e) => e.id === selection.id);
  return exists ? selection : null;
}

function defaultAddPosition(state: EditorState, nodeType: string): Position {
  const { viewport, canvasSize } = state;
  const topLeft = screenToWorld({ x: 0, y: 0 }, viewport);
  const visible = {
    x: topLeft.x,
    y: topLeft.y,
    width: canvasSize.width / viewport.zoom,
    height: canvasSize.height / viewport.zoom,
  };
  const occupied = [...layoutNodes(state.graph).values()].map(nodeRect);
  return findFreeSpot(visible, estimateSize(nodeType), occupied, state.addCount);
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  // Any graph edit or undo during a drag first commits the drag, keeping history linear.
  if (state.dragOrigin && !VIEW_ACTIONS.has(action.type)) state = finishDrag(state);
  switch (action.type) {
    case 'addNode': {
      const r = addNode(state.graph, action.nodeType, action.position ?? defaultAddPosition(state, action.nodeType));
      if (!r.ok) return withMessage(state, r.error, 'error');
      return {
        ...commit(state, r.value.graph),
        selection: { kind: 'node', id: r.value.nodeId },
        addCount: state.addCount + 1,
      };
    }
    case 'removeSelection': {
      const sel = state.selection;
      if (!sel) return state;
      const graph = sel.kind === 'node' ? removeNode(state.graph, sel.id) : disconnect(state.graph, sel.id);
      return { ...commit(state, graph), selection: null };
    }
    case 'connect': {
      const r = connect(state.graph, action.from, action.to);
      if (!r.ok) return withMessage(state, `Cannot connect: ${r.error}`, 'error');
      const next = commit(state, r.value.graph);
      return r.value.replaced.length > 0
        ? withMessage(next, `Connected (replaced ${r.value.replaced.join(', ')})`)
        : next;
    }
    case 'disconnect':
      return { ...commit(state, disconnect(state.graph, action.edgeId)), selection: null };
    case 'updateConfig':
      return commit(
        state,
        updateNodeConfig(state.graph, action.nodeId, action.patch),
        `config:${action.nodeId}:${Object.keys(action.patch).join(',')}`,
      );
    case 'addVariable': {
      const r = addVariable(state.graph, action.decl);
      if (!r.ok) return withMessage(state, r.error, 'error');
      return withMessage(commit(state, r.value), `Added variable "${action.decl.name}"`);
    }
    case 'updateVariable': {
      const r = updateVariable(state.graph, action.name, action.patch);
      if (!r.ok) return withMessage(state, r.error, 'error');
      return commit(state, r.value);
    }
    case 'removeVariable':
      return commit(state, removeVariable(state.graph, action.name));
    case 'renameGraph':
      return commit(state, renameGraph(state.graph, action.name), 'rename');
    case 'dragStart':
      return { ...state, dragOrigin: state.graph, coalesceKey: null };
    case 'dragMove':
      // Live drag: no history entry; the whole drag is recorded once on dragEnd.
      return { ...state, graph: moveNode(state.graph, action.nodeId, action.position) };
    case 'dragEnd':
      return finishDrag(state);
    case 'undo':
    case 'redo': {
      const r = action.type === 'undo' ? undo(state.history, state.graph) : redo(state.history, state.graph);
      if (!r) return state;
      return {
        ...state,
        graph: r.graph,
        history: r.history,
        coalesceKey: null,
        selection: fixSelection(r.graph, state.selection),
      };
    }
    case 'select':
      // A new selection starts a new undo group for typing.
      return { ...state, selection: action.selection, coalesceKey: null };
    case 'setViewport':
      return { ...state, viewport: action.viewport };
    case 'setCanvasSize':
      return { ...state, canvasSize: action.size };
    case 'runStarted':
      return withMessage(
        {
          ...state,
          lastRun: action.state,
          lastRunGraph: state.graph,
          running: true,
          runId: action.runId,
          runStopped: false,
          coalesceKey: null,
        },
        'Running…',
      );
    case 'runProgress':
      return state.running && action.runId === state.runId ? { ...state, lastRun: action.state } : state;
    case 'runFinished': {
      if (!state.running || action.runId !== state.runId) return state;
      const result = action.state;
      const text = action.stopped
        ? `Run stopped by user after ${result.steps} step${result.steps === 1 ? '' : 's'}`
        : result.status === 'completed'
          ? `Run completed in ${result.steps} step${result.steps === 1 ? '' : 's'}`
          : result.status === 'invalid'
            ? 'Graph has errors; fix the problems before running'
            : `Run stopped: ${result.error?.message ?? result.status}`;
      return withMessage(
        { ...state, lastRun: result, running: false, runStopped: action.stopped },
        text,
        result.status === 'completed' && !action.stopped ? 'info' : 'error',
      );
    }
    case 'setMaxSteps': {
      const n = Math.round(action.maxSteps);
      if (!Number.isFinite(n) || n < 1) return state;
      return { ...state, maxSteps: Math.min(n, MAX_STEPS_LIMIT) };
    }
    case 'message':
      return withMessage(state, action.text, action.kind);
    case 'replaceGraph': {
      const next = commit(state, action.graph);
      return withMessage(
        {
          ...next,
          coalesceKey: null,
          selection: null,
          lastRun: null,
          lastRunGraph: null,
          running: false,
          runStopped: false,
          viewport: INITIAL_VIEWPORT,
          addCount: 0,
          cleanGraph: action.clean ? action.graph : state.cleanGraph,
        },
        action.message,
      );
    }
    case 'markSaved':
      return withMessage({ ...state, cleanGraph: state.graph, coalesceKey: null }, action.message);
  }
}
