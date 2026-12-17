import { useEffect } from 'react';
import { Canvas } from './editor/Canvas';
import { Console } from './panels/Console';
import { Inspector } from './panels/Inspector';
import { Palette } from './panels/Palette';
import { Toolbar } from './panels/Toolbar';
import { EditorProvider, useEditor } from './state/EditorContext';

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches('input, textarea, select');
}

function useShortcuts() {
  const { dispatch } = useEditor();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        dispatch({ type: 'run' });
        return;
      }
      // Inside text fields, keep the browser's own editing and undo behaviour.
      if (isTextEntry(e.target)) return;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if (mod && key === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        dispatch({ type: 'removeSelection' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);
}

function StatusBar() {
  const { state, validation } = useEditor();
  const errors = validation.diagnostics.filter((d) => d.severity === 'error').length;
  const msg = state.message;
  return (
    <footer className="statusbar">
      <div key={msg?.seq ?? 0} className={`message message-${msg?.kind ?? 'info'}`} data-testid="message" role="status">
        {msg?.text ?? 'Ready'}
      </div>
      <div className="status-right">
        <span className={errors ? 'status-bad' : 'status-good'}>{errors ? `${errors} error${errors === 1 ? '' : 's'}` : 'Valid'}</span>
        <span>
          {state.graph.nodes.length} nodes · {state.graph.edges.length} edges
        </span>
        <span>{Math.round(state.viewport.zoom * 100)}%</span>
      </div>
    </footer>
  );
}

function Shell() {
  useShortcuts();
  return (
    <div className="app">
      <Toolbar />
      <Palette />
      <main className="center">
        <Canvas />
      </main>
      <Inspector />
      <Console />
      <StatusBar />
    </div>
  );
}

export function App() {
  return (
    <EditorProvider>
      <Shell />
    </EditorProvider>
  );
}
