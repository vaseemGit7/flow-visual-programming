import { createContext, useCallback, useContext, useMemo, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import { validateGraph, type ValidationResult } from '../../core';
import { editorReducer, initialState, sameProgram, type EditorAction, type EditorState } from './editorReducer';
import type { Graph } from '../../core';
import { sampleGraph } from './initialGraph';
import { useRunner } from './runner';

interface EditorContextValue {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  /** Live validation of the current graph. */
  readonly validation: ValidationResult;
  /** Start running the current graph (in slices; see runner.ts). */
  readonly run: () => void;
  /** Stop the current run, keeping its partial results. */
  readonly stop: () => void;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => initialState(sampleGraph()));
  // Positions don't affect validation: reuse the previous result while only positions change (drags).
  const cache = useRef<{ graph: Graph; result: ValidationResult } | null>(null);
  const validation = useMemo(() => {
    const prev = cache.current;
    if (prev && sameProgram(prev.graph, state.graph)) return prev.result;
    const result = validateGraph(state.graph);
    cache.current = { graph: state.graph, result };
    return result;
  }, [state.graph]);
  const runner = useRunner(dispatch, state.running);
  const latest = useRef(state);
  latest.current = state;
  const run = useCallback(() => runner.start(latest.current.graph, latest.current.maxSteps), [runner]);
  const value = useMemo(
    () => ({ state, dispatch, validation, run, stop: runner.stop }),
    [state, validation, run, runner.stop],
  );
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside <EditorProvider>');
  return ctx;
}
