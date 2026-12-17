import { memo, useCallback } from 'react';
import { builtinRegistry, formatValue, type Diagnostic, type ExecutionState, type Graph, type Value } from '../../core';
import { useEditor } from '../state/EditorContext';
import { sameProgram, type EditorAction } from '../state/editorReducer';

/** Rendering cap for output lines and trace rows; the full data stays in the run result. */
export const CONSOLE_ROW_LIMIT = 500;

function nodeTitle(graph: Graph | null, nodeId: string | null | undefined, fallbackType?: string): string {
  if (!nodeId) return '';
  const n = graph?.nodes.find((x) => x.id === nodeId);
  const type = n?.type ?? fallbackType ?? '';
  return builtinRegistry.get(type)?.title ?? type;
}

const show = (v: Value) => (typeof v === 'string' ? JSON.stringify(v) : formatValue(v));

type Select = (nodeId: string | undefined, edgeId?: string) => void;

/** Output, live problems and the execution trace, side by side. */
export function Console() {
  const { state, dispatch, validation } = useEditor();
  const { lastRun, lastRunGraph, graph } = state;
  const stale = lastRun !== null && !sameProgram(lastRunGraph, graph);
  const select = useSelect(graph, dispatch);
  const errors = validation.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = validation.diagnostics.length - errors;

  return (
    <section className="console">
      <div className="console-col">
        <div className="console-head">
          <span>Output</span>
          <span className={`run-status status-${lastRun?.status ?? 'idle'}`} data-testid="run-status">
            {lastRun?.status ?? 'idle'}
          </span>
          {lastRun && <span className="muted">{lastRun.steps} steps</span>}
          {stale && (
            <span className="count count-warning" title="The graph changed since this run" data-testid="run-stale">
              outdated
            </span>
          )}
        </div>
        {lastRun ? (
          <OutputPane run={lastRun} runGraph={lastRunGraph} errors={errors} select={select} />
        ) : (
          <div className="console-body mono">
            <div className="muted">Press Run to execute the program.</div>
          </div>
        )}
      </div>

      <div className="console-col">
        <div className="console-head">
          <span>Problems</span>
          <span className={errors ? 'count count-error' : 'count'}>{errors} errors</span>
          <span className={warnings ? 'count count-warning' : 'count'}>{warnings} warnings</span>
        </div>
        <ProblemList diagnostics={validation.diagnostics} select={select} />
      </div>

      <div className="console-col">
        <div className="console-head">
          <span>Trace</span>
          {lastRun && <span className="muted">{lastRun.trace.length} entries</span>}
        </div>
        <TracePane run={lastRun} runGraph={lastRunGraph} select={select} />
      </div>
    </section>
  );
}

/** Stable across renders that don't change the program, so the memoized lists below don't re-render on drag/pan. */
function useSelect(graph: Graph, dispatch: (a: EditorAction) => void): Select {
  const nodesKey = graph.nodes;
  const edgesKey = graph.edges;
  return useCallback<Select>(
    (nodeId, edgeId) => {
      if (nodeId && nodesKey.some((n) => n.id === nodeId)) dispatch({ type: 'select', selection: { kind: 'node', id: nodeId } });
      else if (edgeId && edgesKey.some((e) => e.id === edgeId)) dispatch({ type: 'select', selection: { kind: 'edge', id: edgeId } });
    },
    // Node *ids* are what matter; positions change on drag but ids do not.
    [nodesKey.map((n) => n.id).join(','), edgesKey, dispatch],
  );
}

const OutputPane = memo(function OutputPane(props: {
  run: ExecutionState;
  runGraph: Graph | null;
  errors: number;
  select: Select;
}) {
  const { run, runGraph, errors, select } = props;
  const shown = run.output.slice(0, CONSOLE_ROW_LIMIT);
  const vars = Object.entries(run.variables);
  return (
    <div className="console-body mono">
      {run.error && (
        <div className="runtime-error" data-testid="runtime-error" onClick={() => select(run.error?.nodeId ?? undefined)}>
          <strong>{run.error.code}</strong> {run.error.message}
          {run.error.nodeId && (
            <span className="muted">
              {' '}
              at {nodeTitle(runGraph, run.error.nodeId)} ({run.error.nodeId})
            </span>
          )}
        </div>
      )}
      {run.status === 'invalid' && <div className="muted">Not executed: the graph has {errors} error(s). See Problems.</div>}
      {shown.map((line, i) => (
        <div key={i} className="output-row">
          <span className="gutter">{line.step}</span>
          <span className="output-line" data-testid="output-line">
            {line.text}
          </span>
        </div>
      ))}
      {run.output.length > shown.length && (
        <div className="muted">… {run.output.length - shown.length} more lines not shown</div>
      )}
      {vars.length > 0 && (
        <div className="final-vars">
          <div className="muted">Final variables</div>
          {vars.map(([k, v]) => (
            <div key={k}>
              {k} = <span className={`val-${typeof v}`}>{show(v)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

const ProblemList = memo(function ProblemList(props: { diagnostics: readonly Diagnostic[]; select: Select }) {
  const { diagnostics, select } = props;
  return (
    <div className="console-body">
      {diagnostics.length === 0 && <div className="muted">No problems.</div>}
      {diagnostics.slice(0, CONSOLE_ROW_LIMIT).map((d, i) => (
        <div
          key={i}
          className={`problem sev-${d.severity}${d.nodeId || d.edgeId ? ' clickable' : ''}`}
          data-testid="problem"
          onClick={() => select(d.nodeId, d.edgeId)}
        >
          <span className={`sev-icon sev-${d.severity}`}>{d.severity === 'error' ? '●' : '▲'}</span>
          <span>{d.message}</span>
          <span className="muted mono">
            {d.code}
            {d.nodeId ? ` · ${d.nodeId}` : ''}
          </span>
        </div>
      ))}
      {diagnostics.length > CONSOLE_ROW_LIMIT && (
        <div className="muted">… {diagnostics.length - CONSOLE_ROW_LIMIT} more problems not shown</div>
      )}
    </div>
  );
});

/** Shows the last CONSOLE_ROW_LIMIT trace entries (the end of a run is usually what matters). */
const TracePane = memo(function TracePane(props: { run: ExecutionState | null; runGraph: Graph | null; select: Select }) {
  const { run, runGraph, select } = props;
  if (!run || run.trace.length === 0) {
    return (
      <div className="console-body">
        <div className="muted">No trace yet.</div>
      </div>
    );
  }
  const hidden = Math.max(0, run.trace.length - CONSOLE_ROW_LIMIT);
  const rows = run.trace.slice(hidden);
  return (
    <div className="console-body">
      {hidden > 0 && <div className="muted">… first {hidden} steps not shown</div>}
      <table className="trace">
        <thead>
          <tr>
            <th>#</th>
            <th>Node</th>
            <th>Inputs</th>
            <th>Exit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.step} onClick={() => select(t.nodeId)} className="clickable">
              <td className="mono">{t.step}</td>
              <td>
                {nodeTitle(runGraph, t.nodeId, t.nodeType)} <span className="muted mono">{t.nodeId}</span>
              </td>
              <td className="mono">
                {Object.entries(t.inputs)
                  .map(([k, v]) => `${k}=${show(v)}`)
                  .join(', ')}
              </td>
              <td className={t.exitPort === null ? 'exit-error mono' : 'mono'}>{t.exitPort ?? '✕'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
