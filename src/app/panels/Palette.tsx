import { useMemo } from 'react';
import { builtinRegistry, type NodeDefinition } from '../../core';
import { NODE_DRAG_MIME } from '../editor/Canvas';
import { CATEGORY_COLORS } from '../editor/colors';
import { useEditor } from '../state/EditorContext';

export function Palette() {
  const { dispatch } = useEditor();
  const groups = useMemo(() => {
    const m = new Map<string, NodeDefinition[]>();
    for (const def of builtinRegistry.list()) {
      const list = m.get(def.category) ?? [];
      list.push(def);
      m.set(def.category, list);
    }
    return [...m.entries()];
  }, []);

  return (
    <aside className="panel palette">
      <div className="panel-title">Nodes</div>
      <div className="panel-scroll">
        {groups.map(([category, defs]) => (
          <section key={category} className="palette-group">
            <h3>{category}</h3>
            {defs.map((def) => (
              <button
                key={def.type}
                type="button"
                className="palette-item"
                data-testid={`palette-${def.type}`}
                title={`${def.description}\nClick to add, or drag onto the canvas.`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(NODE_DRAG_MIME, def.type);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => dispatch({ type: 'addNode', nodeType: def.type })}
              >
                <span className="palette-swatch" style={{ background: CATEGORY_COLORS[def.category] }} />
                <span className="palette-name">{def.title}</span>
                <span className="palette-kind">{def.kind}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}
