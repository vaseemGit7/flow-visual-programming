import { useState } from 'react';
import {
  addVariable,
  builtinRegistry,
  updateVariable,
  definitionContext,
  portsOf,
  type ConfigField,
  type Graph,
  type NodeInstance,
  type ValueType,
  type VariableDecl,
} from '../../core';
import { PORT_COLORS } from '../editor/colors';
import { useEditor } from '../state/EditorContext';
import { CommitInput, NumberInput, parseValueText, valueToText } from './fields';

const VALUE_TYPES: readonly ValueType[] = ['number', 'string', 'boolean'];

export function Inspector() {
  const { state } = useEditor();
  const { graph, selection } = state;
  let body;
  if (selection?.kind === 'node') {
    const node = graph.nodes.find((n) => n.id === selection.id);
    body = node ? <NodeInspector key={node.id} graph={graph} node={node} /> : <GraphInspector />;
  } else if (selection?.kind === 'edge') {
    const edge = graph.edges.find((e) => e.id === selection.id);
    body = edge ? <EdgeInspector edgeId={edge.id} /> : <GraphInspector />;
  } else {
    body = <GraphInspector />;
  }
  return (
    <aside className="panel inspector">
      <div className="panel-title">Inspector</div>
      <div className="panel-scroll">{body}</div>
    </aside>
  );
}

// ------------------------------------------------------------------ node

function NodeInspector({ graph, node }: { graph: Graph; node: NodeInstance }) {
  const { dispatch, validation } = useEditor();
  const def = builtinRegistry.get(node.type);
  const ports = portsOf(node, definitionContext(graph));
  const problems = validation.diagnostics.filter((d) => d.nodeId === node.id);

  return (
    <div className="inspector-section">
      <h2 className="inspector-heading">{def?.title ?? 'Unknown node'}</h2>
      <div className="inspector-meta">
        <span className="mono">{node.id}</span> · <span className="mono">{node.type}</span>
      </div>
      {def && <p className="inspector-desc">{def.description}</p>}

      {def && def.configFields.length > 0 && (
        <div className="field-list">
          {def.configFields.map((f) => (
            <label key={f.key} className="field">
              <span className="field-label">{f.label}</span>
              <ConfigEditor graph={graph} node={node} field={f} />
            </label>
          ))}
        </div>
      )}

      {ports && (ports.inputs.length > 0 || ports.outputs.length > 0) && (
        <div className="port-summary">
          <PortList title="Inputs" ports={ports.inputs} />
          <PortList title="Outputs" ports={ports.outputs} />
        </div>
      )}

      {problems.length > 0 && (
        <ul className="inspector-problems">
          {problems.map((d, i) => (
            <li key={i} className={`sev-${d.severity}`}>
              {d.message}
            </li>
          ))}
        </ul>
      )}

      <div className="inspector-actions">
        <button type="button" className="danger" onClick={() => dispatch({ type: 'removeSelection' })}>
          Delete node
        </button>
      </div>
    </div>
  );
}

function PortList({ title, ports }: { title: string; ports: readonly { id: string; label: string; type: string }[] }) {
  if (ports.length === 0) return null;
  return (
    <div>
      <div className="field-label">{title}</div>
      {ports.map((p) => (
        <div key={p.id} className="port-row">
          <span className="type-dot" style={{ background: PORT_COLORS[p.type as keyof typeof PORT_COLORS] }} />
          <span className="mono">{p.label || p.id}</span>
          <span className="muted">{p.type}</span>
        </div>
      ))}
    </div>
  );
}

function ConfigEditor({ graph, node, field }: { graph: Graph; node: NodeInstance; field: ConfigField }) {
  const { dispatch } = useEditor();
  const value = node.config[field.key];
  const set = (v: string | number) => dispatch({ type: 'updateConfig', nodeId: node.id, patch: { [field.key]: v } });
  const testId = `config-${field.key}`;

  switch (field.kind) {
    case 'number':
      return <NumberInput testId={testId} value={typeof value === 'number' ? value : undefined} onCommit={set} />;
    case 'string':
      return (
        <input
          type="text"
          data-testid={testId}
          value={typeof value === 'string' ? value : valueToText(value)}
          onChange={(e) => set(e.target.value)}
        />
      );
    case 'select': {
      const current = typeof value === 'string' ? value : '';
      const known = field.options.some((o) => o.value === current);
      return (
        <select data-testid={testId} value={current} onChange={(e) => set(e.target.value)}>
          {!known && <option value={current}>{current === '' ? '(choose)' : `${current} (unknown)`}</option>}
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label} ({o.value})
            </option>
          ))}
        </select>
      );
    }
    case 'variable': {
      const current = typeof value === 'string' ? value : '';
      const known = graph.variables.some((v) => v.name === current);
      return (
        <select data-testid={testId} value={current} onChange={(e) => set(e.target.value)}>
          <option value="">(none)</option>
          {!known && current !== '' && <option value={current}>{current} (missing)</option>}
          {graph.variables.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name} : {v.type}
            </option>
          ))}
        </select>
      );
    }
  }
}

// ------------------------------------------------------------------ edge

function EdgeInspector({ edgeId }: { edgeId: string }) {
  const { state, dispatch } = useEditor();
  const edge = state.graph.edges.find((e) => e.id === edgeId);
  if (!edge) return null;
  const title = (id: string) => {
    const n = state.graph.nodes.find((x) => x.id === id);
    return n ? `${builtinRegistry.get(n.type)?.title ?? n.type} (${id})` : id;
  };
  return (
    <div className="inspector-section">
      <h2 className="inspector-heading">Connection</h2>
      <div className="inspector-meta">
        <span className="mono">{edge.id}</span> · {edge.kind}
      </div>
      <dl className="kv">
        <dt>From</dt>
        <dd>
          {title(edge.from.node)} · <span className="mono">{edge.from.port}</span>
        </dd>
        <dt>To</dt>
        <dd>
          {title(edge.to.node)} · <span className="mono">{edge.to.port}</span>
        </dd>
      </dl>
      <div className="inspector-actions">
        <button type="button" className="danger" onClick={() => dispatch({ type: 'disconnect', edgeId: edge.id })}>
          Delete connection
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ graph + variables

function GraphInspector() {
  const { state, validation } = useEditor();
  const { graph } = state;
  const errors = validation.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = validation.diagnostics.length - errors;
  return (
    <div className="inspector-section">
      <h2 className="inspector-heading">{graph.metadata.name || 'Untitled'}</h2>
      <div className="inspector-meta">
        {graph.nodes.length} nodes · {graph.edges.length} connections · {errors} errors · {warnings} warnings
      </div>
      <VariablesEditor />
    </div>
  );
}

function VariablesEditor() {
  const { state, dispatch } = useEditor();
  const [name, setName] = useState('');
  const [type, setType] = useState<ValueType>('number');
  const [initial, setInitial] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const parsed = parseValueText(initial, type);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const decl: VariableDecl = { name: name.trim(), type, initial: parsed.value };
    // Ask the core whether the declaration is acceptable, so the form keeps its input on failure.
    const check = addVariable(state.graph, decl);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    dispatch({ type: 'addVariable', decl });
    setName('');
    setInitial('');
    setError(null);
  };

  return (
    <div className="variables">
      <h3 className="section-title">Variables</h3>
      {state.graph.variables.length === 0 && <div className="muted small">No variables declared.</div>}
      {state.graph.variables.map((v, i) => (
        <VariableRow key={`${i}:${v.name}`} decl={v} />
      ))}
      <form
        className="var-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          type="text"
          placeholder="name"
          data-testid="var-name-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select data-testid="var-type-select" value={type} onChange={(e) => setType(e.target.value as ValueType)}>
          {VALUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <input
          type="text"
          placeholder={type === 'number' ? '0' : type === 'boolean' ? 'false' : '""'}
          data-testid="var-initial-input"
          value={initial}
          onChange={(e) => setInitial(e.target.value)}
        />
        <button type="submit" data-testid="var-add-button">
          Add
        </button>
      </form>
      {error && <div className="field-error">{error}</div>}
    </div>
  );
}

function VariableRow({ decl }: { decl: VariableDecl }) {
  const { state, dispatch } = useEditor();
  const [error, setError] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState(0);
  const apply = (patch: Parameters<typeof updateVariable>[2]) => {
    const check = updateVariable(state.graph, decl.name, patch);
    if (!check.ok) {
      setError(check.error);
      setDraftKey((k) => k + 1); // revert drafts to the stored values
      return;
    }
    setError(null);
    dispatch({ type: 'updateVariable', name: decl.name, patch });
  };
  return (
    <div className="var-row" data-testid={`var-row-${decl.name}`}>
      <div className="var-row-fields">
        <CommitInput
          key={`name-${draftKey}`}
          className="mono"
          value={decl.name}
          onCommit={(text) => apply({ name: text.trim() })}
        />
        <select value={decl.type} onChange={(e) => apply({ type: e.target.value as ValueType })}>
          {VALUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <CommitInput
          key={`initial-${draftKey}`}
          value={valueToText(decl.initial)}
          onCommit={(text) => {
            const parsed = parseValueText(text, decl.type);
            if (!parsed.ok) {
              setError(parsed.error);
              setDraftKey((k) => k + 1);
              return;
            }
            apply({ initial: parsed.value });
          }}
        />
        <button
          type="button"
          className="icon danger"
          title={`Remove ${decl.name}`}
          onClick={() => dispatch({ type: 'removeVariable', name: decl.name })}
        >
          ×
        </button>
      </div>
      {error && <div className="field-error">{error}</div>}
    </div>
  );
}
