import { useMemo, useRef, useState } from 'react';
import { ProjectStore, parseProject, serializeProject, type SavedProjectInfo } from '../../core';
import { useEditor } from '../state/EditorContext';
import { MAX_STEPS_LIMIT } from '../state/editorReducer';
import { newGraph } from '../state/initialGraph';

function safeFileName(name: string): string {
  const base = name.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${base || 'untitled'}.flow.json`;
}

export function Toolbar() {
  const { state, dispatch, run, stop } = useEditor();
  const { graph, history } = state;
  const store = useMemo(() => new ProjectStore(window.localStorage), []);
  const [saved, setSaved] = useState<SavedProjectInfo[]>(() => store.list());
  const [openName, setOpenName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = graph !== state.cleanGraph;

  const refresh = () => setSaved(store.list());

  const save = () => {
    const name = graph.metadata.name.trim();
    const r = store.save(name, graph);
    if (!r.ok) {
      dispatch({ type: 'message', text: r.error, kind: 'error' });
      return;
    }
    refresh();
    setOpenName(name);
    dispatch({ type: 'markSaved', message: `Saved "${name}" to browser storage` });
  };

  const open = () => {
    if (!openName) {
      dispatch({ type: 'message', text: 'Choose a saved project to open', kind: 'error' });
      return;
    }
    const r = store.load(openName);
    if (!r.ok) {
      dispatch({ type: 'message', text: `Could not open "${openName}":\n${r.error.join('\n')}`, kind: 'error' });
      return;
    }
    dispatch({ type: 'replaceGraph', graph: r.value, clean: true, message: `Opened "${openName}"` });
  };

  const remove = () => {
    if (!openName) return;
    store.remove(openName);
    refresh();
    dispatch({ type: 'message', text: `Deleted saved project "${openName}"` });
    setOpenName('');
  };

  const exportFile = () => {
    const blob = new Blob([serializeProject(graph, new Date().toISOString())], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFileName(graph.metadata.name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'message', text: `Exported ${a.download}` });
  };

  const importFile = async (file: File) => {
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      dispatch({ type: 'message', text: `Could not read ${file.name}: ${String(e)}`, kind: 'error' });
      return;
    }
    const r = parseProject(text);
    if (!r.ok) {
      dispatch({ type: 'message', text: `Import of ${file.name} failed:\n${r.error.join('\n')}`, kind: 'error' });
      return;
    }
    dispatch({ type: 'replaceGraph', graph: r.value.graph, clean: false, message: `Imported ${file.name}` });
  };

  return (
    <header className="toolbar">
      <div className="brand">FLOW</div>
      <div className="tool-group">
        {state.running ? (
          <button type="button" className="danger" data-testid="stop-button" onClick={stop} title="Stop the running program">
            ■ Stop
          </button>
        ) : (
          <button type="button" className="primary" data-testid="run-button" onClick={run} title="Run (Ctrl/Cmd+Enter)">
            ▶ Run
          </button>
        )}
        <label className="max-steps" title="Step limit for runs">
          <span>Max steps</span>
          <input
            type="number"
            min={1}
            max={MAX_STEPS_LIMIT}
            step={1000}
            data-testid="max-steps-input"
            defaultValue={state.maxSteps}
            key={state.maxSteps}
            onBlur={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isFinite(n) && n >= 1) dispatch({ type: 'setMaxSteps', maxSteps: n });
              // Show the limit actually in effect (clamped, or unchanged if the entry was rejected).
              e.currentTarget.value = String(Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), MAX_STEPS_LIMIT) : state.maxSteps);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
      </div>
      <div className="tool-group">
        <button
          type="button"
          data-testid="undo-button"
          disabled={history.past.length === 0}
          onClick={() => dispatch({ type: 'undo' })}
          title="Undo (Ctrl/Cmd+Z)"
        >
          Undo
        </button>
        <button
          type="button"
          data-testid="redo-button"
          disabled={history.future.length === 0}
          onClick={() => dispatch({ type: 'redo' })}
          title="Redo (Ctrl/Cmd+Shift+Z)"
        >
          Redo
        </button>
      </div>
      <div className="tool-group">
        <button
          type="button"
          data-testid="new-button"
          onClick={() => dispatch({ type: 'replaceGraph', graph: newGraph(), clean: true, message: 'New program' })}
          title="New program (undoable)"
        >
          New
        </button>
        <div className="name-field">
          <input
            type="text"
            data-testid="project-name-input"
            value={graph.metadata.name}
            onChange={(e) => dispatch({ type: 'renameGraph', name: e.target.value })}
            placeholder="Project name"
            spellCheck={false}
          />
          {dirty && <span className="dirty-dot" title="Unsaved changes" />}
        </div>
        <button type="button" data-testid="save-button" onClick={save} title="Save to browser storage">
          Save
        </button>
      </div>
      <div className="tool-group">
        <select data-testid="open-select" value={openName} onChange={(e) => setOpenName(e.target.value)} title="Saved projects">
          <option value="">{saved.length ? 'Saved projects…' : 'No saved projects'}</option>
          {saved.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <button type="button" data-testid="open-button" onClick={open} disabled={!openName}>
          Open
        </button>
        <button type="button" data-testid="delete-saved-button" className="danger" onClick={remove} disabled={!openName}>
          Delete
        </button>
      </div>
      <div className="tool-group">
        <button type="button" data-testid="export-button" onClick={exportFile} title="Download as .flow.json">
          Export
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} title="Load a .flow.json file">
          Import
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.flow.json,application/json"
          data-testid="import-input"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
      </div>
    </header>
  );
}
