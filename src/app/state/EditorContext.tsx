import { createContext, useContext, useMemo, useReducer, type Dispatch, type ReactNode } from 'react';
import { validateGraph, type ValidationResult } from '../../core';
import { editorReducer, initialState, type EditorAction, type EditorState } from './editorReducer';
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
  const validation = useMemo(() => validateGraph(state.graph), [state.graph]);
  const value = useMemo(() => ({ state, dispatch, validation }), [state, validation]);
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside <EditorProvider>');
  return ctx;
}
