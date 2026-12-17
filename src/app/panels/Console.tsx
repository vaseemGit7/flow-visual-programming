import { builtinRegistry, formatValue, type Graph } from '../../core';
import { useEditor } from '../state/EditorContext';

function nodeTitle(graph: Graph, nodeId: string | null | undefined, fallbackType?: string): string {
  if (!nodeId) return '';
  const n = graph.nodes.find((x) => x.id === nodeId);
  const type = n?.type ?? fallbackType ?? '';
  return builtinRegistry.get(type)?.title ?? type;
}

/** Output, live problems and the execution trace, side by side. */
export function Console() {
  const { state, dispatch, validation } = useEditor();
  const { lastRun, graph } = state;
  const select = (nodeId: string | undefined, edgeId?: string) => {
    if (nodeId && graph.nodes.some((n) => n.id === nodeId)) dispatch({ type: 'select', selection: { kind: 'node', id: nodeId } });
    else if (edgeId && graph.edges.some((e) => e.id === edgeId)) dispatch({ type: 'select', selection: { kind: 'edge', id: edgeId } });
  };
  const errors = validation.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = validation.diagnostics.length - errors;
  const vars = lastRun ? Object.entries(lastRun.variables) : [];

  return (
    <section className="console">
      <div className="console-col">
        <div className="console-head">
          <span>Output</span>
          <span className={`run-status status-${lastRun?.status ?? 'idle'}`} data-testid="run-status">
            {lastRun?.status ?? 'idle'}
          </span>
          {lastRun && <span className="muted">{lastRun.steps} steps</span>}
        </div>
        <div className="console-body mono">
          {lastRun?.error && (
            <div className="runtime-error" data-testid="runtime-error" onClick={() => select(lastRun.error?.nodeId ?? undefined)}>
              <strong>{lastRun.error.code}</strong> {lastRun.error.message}
              {lastRun.error.nodeId && (
                <span className="muted">
                  {' '}
                  at {nodeTitle(graph, lastRun.error.nodeId)} ({lastRun.error.nodeId})
                </span>
              )}
            </div>
          )}
          {lastRun?.status === 'invalid' && (
            <div className="muted">Not executed: the graph has {errors} error(s). See Problems.</div>
          )}
          {lastRun?.output.map((line, i) => (
            <div key={i} className="output-row">
              <span className="gutter">{line.step}</span>
              <span className="output-line" data-testid="output-line">
                {line.text}
              </span>
            </div>
          ))}
          {!lastRun && <div className="muted">Press Run to execute the program.</div>}
          {vars.length > 0 && (
            <div className="final-vars">
              <div className="muted">Final variables</div>
              {vars.map(([k, v]) => (
                <div key={k}>
                  {k} = <span className={`val-${typeof v}`}>{typeof v === 'string' ? JSON.stringify(v) : formatValue(v)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="console-col">
        <div className="console-head">
          <span>Problems</span>
          <span className={errors ? 'count count-error' : 'count'}>{errors} errors</span>
          <span className={warnings ? 'count count-warning' : 'count'}>{warnings} warnings</span>
        </div>
        <div className="console-body">
          {validation.diagnostics.length === 0 && <div className="muted">No problems.</div>}
          {validation.diagnostics.map((d, i) => (
            <div
              key={i}
              className={`problem sev-${d.severity}${d.nodeId || d.edgeId ? ' clickable' : ''}`}
              data-testid="problem"
              onClick={() => select(d.nodeId, d.edgeId)}
            >
              <span className={`sev-icon sev-${d.severity}`}>{d.severity === 'error' ? '●' : '▲'}</span>
              <span>{d.message}</span>
              <span className="muted mono">{d.code}{d.nodeId ? ` · ${d.nodeId}` : ''}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="console-col">
        <div className="console-head">
          <span>Trace</span>
          {lastRun && <span className="muted">{lastRun.trace.length} entries</span>}
        </div>
        <div className="console-body">
          {lastRun && lastRun.trace.length > 0 ? (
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
                {lastRun.trace.map((t) => (
                  <tr key={t.step} onClick={() => select(t.nodeId)} className="clickable">
                    <td className="mono">{t.step}</td>
                    <td>
                      {nodeTitle(graph, t.nodeId, t.nodeType)} <span className="muted mono">{t.nodeId}</span>
                    </td>
                    <td className="mono">
                      {Object.entries(t.inputs)
                        .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v) : formatValue(v)}`)
                        .join(', ')}
                    </td>
                    <td className={t.exitPort === null ? 'exit-error mono' : 'mono'}>{t.exitPort ?? '✕'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="muted">No trace yet.</div>
          )}
        </div>
      </div>
    </section>
  );
}
