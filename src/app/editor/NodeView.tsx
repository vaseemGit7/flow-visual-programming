import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import type { PortDef, PortType } from '../../core';
import { CATEGORY_COLORS, PORT_COLORS, UNKNOWN_CATEGORY_COLOR } from './colors';
import { HEADER_HEIGHT, SUMMARY_HEIGHT, portOffset } from './geometry';
import type { NodeLayout } from './layout';

export type PortDirection = 'in' | 'out';

export interface NodeViewProps {
  readonly layout: NodeLayout;
  readonly selected: boolean;
  readonly problem: 'error' | 'warning' | null;
  readonly problemText: string;
  readonly runtimeError: boolean;
  readonly executed: boolean;
  /** Connected port keys `in:<port>` / `out:<port>` for this node. */
  readonly connected: ReadonlySet<string>;
  /** While a wire is being drawn: can this input accept it? (undefined = no wire). */
  readonly canAccept?: (portId: string) => boolean;
  /** Output port the active wire starts from, if on this node. */
  readonly wireSourcePort: string | null;
  readonly onNodePointerDown: (e: ReactPointerEvent, nodeId: string) => void;
  readonly onPortPointerDown: (e: ReactPointerEvent, nodeId: string, dir: PortDirection, port: PortDef) => void;
}

function PortShape({ type, filled }: { type: PortType; filled: boolean }) {
  const color = PORT_COLORS[type];
  const style = { fill: filled ? color : 'var(--node-bg)', stroke: color };
  return type === 'exec' ? (
    <path className="port-shape" d="M -4.5 -6 L 5.5 0 L -4.5 6 Z" style={style} />
  ) : (
    <circle className="port-shape" r={5} style={style} />
  );
}

export const NodeView = memo(function NodeView(props: NodeViewProps) {
  const { layout, selected, problem, runtimeError, executed, connected, canAccept, wireSourcePort } = props;
  const { node, def, ports, summary, size } = layout;
  const hasSummary = summary !== '';
  const header = def ? CATEGORY_COLORS[def.category] : UNKNOWN_CATEGORY_COLOR;
  const classes = [
    'node',
    selected && 'node-selected',
    problem === 'error' && 'node-error',
    problem === 'warning' && 'node-warning',
    runtimeError && 'node-runtime-error',
    executed && 'node-executed',
  ]
    .filter(Boolean)
    .join(' ');

  const renderPort = (dir: PortDirection, port: PortDef, index: number) => {
    const o = portOffset(dir, index, hasSummary);
    const dim = dir === 'in' && canAccept !== undefined && !canAccept(port.id);
    const target = dir === 'in' && canAccept !== undefined && !dim;
    const isSource = dir === 'out' && wireSourcePort === port.id;
    const cls = ['port', dim && 'port-dim', target && 'port-target', isSource && 'port-source']
      .filter(Boolean)
      .join(' ');
    const label = port.label;
    return (
      <g key={`${dir}:${port.id}`} className={cls}>
        <g transform={`translate(${o.x} ${o.y})`}>
          <PortShape type={port.type} filled={connected.has(`${dir}:${port.id}`)} />
          <circle
            className="port-hit"
            r={9}
            data-testid={`port-${node.id}-${dir}-${port.id}`}
            data-node-id={node.id}
            data-port-dir={dir}
            data-port-id={port.id}
            data-port-type={port.type}
            onPointerDown={(e) => props.onPortPointerDown(e, node.id, dir, port)}
          >
            <title>{`${port.label || port.id} (${port.type})`}</title>
          </circle>
        </g>
        {label && (
          <text
            className="port-label"
            x={dir === 'in' ? o.x + 12 : o.x - 12}
            y={o.y}
            textAnchor={dir === 'in' ? 'start' : 'end'}
            dominantBaseline="central"
          >
            {label}
          </text>
        )}
      </g>
    );
  };

  return (
    <g
      className={classes}
      data-testid={`node-${node.id}`}
      data-node-type={node.type}
      transform={`translate(${node.position.x} ${node.position.y})`}
      onPointerDown={(e) => props.onNodePointerDown(e, node.id)}
    >
      <rect className="node-body" width={size.width} height={size.height} rx={6} />
      <path
        className="node-header"
        d={`M 0 6 a 6 6 0 0 1 6 -6 H ${size.width - 6} a 6 6 0 0 1 6 6 V ${HEADER_HEIGHT} H 0 Z`}
        style={{ fill: header }}
      />
      <text className="node-title" x={10} y={HEADER_HEIGHT / 2} dominantBaseline="central">
        {def?.title ?? node.type}
      </text>
      <text className="node-id" x={size.width - 8} y={HEADER_HEIGHT / 2} textAnchor="end" dominantBaseline="central">
        {problem ? '' : node.id}
      </text>
      {problem && (
        <g className={`node-badge node-badge-${problem}`} transform={`translate(${size.width - 14} ${HEADER_HEIGHT / 2})`}>
          <circle r={7} />
          <text textAnchor="middle" dominantBaseline="central">
            !
          </text>
          <title>{props.problemText}</title>
        </g>
      )}
      {hasSummary && (
        <text className="node-summary" x={10} y={HEADER_HEIGHT + SUMMARY_HEIGHT / 2 + 2} dominantBaseline="central">
          {summary.length > 26 ? `${summary.slice(0, 25)}…` : summary}
        </text>
      )}
      {ports?.inputs.map((p, i) => renderPort('in', p, i))}
      {ports?.outputs.map((p, i) => renderPort('out', p, i))}
    </g>
  );
});
