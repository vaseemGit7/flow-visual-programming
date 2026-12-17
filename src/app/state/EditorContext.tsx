import { createContext, useContext, useMemo, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import { validateGraph, type ValidationResult } from '../../core';
import { editorReducer, initialState, sameProgram, type EditorAction, type EditorState } from './editorReducer';
import type { Graph } from '../../core';
import { sampleGraph } from './initialGraph';

interface EditorContextValue {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  /** Live validation of the current graph. */
  readonly validation: ValidationResult;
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
  const value = useMemo(() => ({ state, dispatch, validation }), [state, validation]);
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside <EditorProvider>');
  return ctx;
}
