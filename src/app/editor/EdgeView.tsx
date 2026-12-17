import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import type { Edge } from '../../core';

export interface EdgeViewProps {
  readonly edge: Edge;
  readonly path: string;
  readonly color: string;
  readonly selected: boolean;
  /** Endpoint port could not be resolved (unknown port / type). */
  readonly broken: boolean;
  readonly problem: boolean;
  readonly onPointerDown: (e: ReactPointerEvent, edgeId: string) => void;
}

export const EdgeView = memo(function EdgeView({ edge, path, color, selected, broken, problem, onPointerDown }: EdgeViewProps) {
  const cls = [
    'edge',
    `edge-${edge.kind}`,
    selected && 'edge-selected',
    (broken || problem) && 'edge-broken',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <g className={cls} data-testid={`edge-${edge.id}`} onPointerDown={(e) => onPointerDown(e, edge.id)}>
      <path className="edge-hit" d={path} />
      <path className="edge-line" d={path} style={{ stroke: broken || problem ? undefined : color }} />
      <title>{`${edge.id}: ${edge.from.node}.${edge.from.port} → ${edge.to.node}.${edge.to.port}`}</title>
    </g>
  );
});
