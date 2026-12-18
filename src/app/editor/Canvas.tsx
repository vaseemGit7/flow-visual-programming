import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { connectableInputs, logSlice, type PortDef, type PortRef, type PortType } from '../../core';
import { useEditor } from '../state/EditorContext';
import { INITIAL_VIEWPORT, sameProgram } from '../state/editorReducer';
import { PORT_COLORS } from './colors';
import { EdgeView } from './EdgeView';
import { edgePath, screenToWorld, zoomAt, type Point } from './geometry';
import { layoutNodes, portAnchor } from './layout';
import { NodeView, type PortDirection } from './NodeView';

/** Pixels the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD = 3;

interface Wire {
  readonly from: PortRef;
  readonly fromType: PortType;
  readonly cursor: Point;
  /** True after a click on an output: waiting for a click on an input. */
  readonly pending: boolean;
}

type Interaction =
  | { kind: 'pan'; start: Point; startVp: { x: number; y: number }; moved: boolean }
  | { kind: 'node'; nodeId: string; start: Point; grab: Point; moved: boolean }
  | { kind: 'wire'; start: Point; moved: boolean };

const EMPTY_SET: ReadonlySet<string> = new Set();
export const NODE_DRAG_MIME = 'application/x-flow-node-type';

/** Pressing on the canvas commits any half-typed inspector edit (inputs commit on blur). */
function blurActiveInput() {
  const el = document.activeElement;
  if (el instanceof HTMLElement && el.matches('input, textarea, select')) el.blur();
}

/** How many of the latest trace entries mark nodes as executed. */
const EXECUTED_HIGHLIGHT_WINDOW = 20_000;

export function Canvas() {
  const { state, dispatch, validation } = useEditor();
  const { graph, viewport, selection } = state;
  // Highlight run results only while they still describe the graph on screen.
  const lastRun = sameProgram(state.lastRunGraph, graph) ? state.lastRun : null;
  const svgRef = useRef<SVGSVGElement>(null);
  const [wire, setWire] = useState<Wire | null>(null);
  const interaction = useRef<Interaction | null>(null);

  // Latest values for window-level listeners.
  const latest = useRef({ viewport, wire, graph });
  latest.current = { viewport, wire, graph };

  const layouts = useMemo(() => layoutNodes(graph), [graph]);

  const connectedByNode = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (node: string, key: string) => {
      let s = m.get(node);
      if (!s) m.set(node, (s = new Set()));
      s.add(key);
    };
    for (const e of graph.edges) {
      add(e.from.node, `out:${e.from.port}`);
      add(e.to.node, `in:${e.to.port}`);
    }
    return m;
  }, [graph.edges]);

  const problems = useMemo(() => {
    const byNode = new Map<string, { level: 'error' | 'warning'; text: string[] }>();
    const edges = new Set<string>();
    for (const d of validation.diagnostics) {
      if (d.edgeId && d.severity === 'error') edges.add(d.edgeId);
      if (!d.nodeId) continue;
      const cur = byNode.get(d.nodeId);
      if (!cur) byNode.set(d.nodeId, { level: d.severity, text: [d.message] });
      else {
        cur.text.push(d.message);
        if (d.severity === 'error') cur.level = 'error';
      }
    }
    return { byNode, edges };
  }, [validation]);

  // Nodes executed in the most recent part of the run (bounded, never copies the whole trace).
  const executed = useMemo(
    () => new Set(lastRun ? logSlice(lastRun, 'trace', -EXECUTED_HIGHLIGHT_WINDOW).map((t) => t.nodeId) : []),
    [lastRun],
  );
  const runtimeErrorNode = lastRun?.error?.nodeId ?? null;

  // ------------------------------------------------------------ coordinates

  const clientToScreen = useCallback((clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point => screenToWorld(clientToScreen(clientX, clientY), latest.current.viewport),
    [clientToScreen],
  );

  // ------------------------------------------------------------ size + wheel

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const ro = new ResizeObserver(() => {
      const r = svg.getBoundingClientRect();
      dispatch({ type: 'setCanvasSize', size: { width: Math.round(r.width), height: Math.round(r.height) } });
    });
    ro.observe(svg);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      dispatch({
        type: 'setViewport',
        viewport: zoomAt(latest.current.viewport, clientToScreen(e.clientX, e.clientY), factor),
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      svg.removeEventListener('wheel', onWheel);
    };
  }, [dispatch, clientToScreen]);

  // ------------------------------------------------------------ pointer handling

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const it = interaction.current;
      const p = { x: e.clientX, y: e.clientY };
      if (it && !it.moved && Math.hypot(p.x - it.start.x, p.y - it.start.y) > DRAG_THRESHOLD) it.moved = true;
      if (it?.kind === 'pan' && it.moved) {
        dispatch({
          type: 'setViewport',
          viewport: {
            ...latest.current.viewport,
            x: it.startVp.x + (p.x - it.start.x),
            y: it.startVp.y + (p.y - it.start.y),
          },
        });
      } else if (it?.kind === 'node' && it.moved) {
        const w = clientToWorld(p.x, p.y);
        dispatch({ type: 'dragMove', nodeId: it.nodeId, position: { x: w.x - it.grab.x, y: w.y - it.grab.y } });
      }
      const wr = latest.current.wire;
      if (wr) setWire({ ...wr, cursor: clientToWorld(p.x, p.y) });
    };

    const onUp = (e: PointerEvent) => {
      const it = interaction.current;
      interaction.current = null;
      if (it?.kind === 'pan') {
        if (!it.moved) dispatch({ type: 'select', selection: null });
        return;
      }
      if (it?.kind === 'node') {
        dispatch({ type: 'dragEnd' });
        return;
      }
      const wr = latest.current.wire;
      if (!wr) return;
      if (it?.kind !== 'wire' && !wr.pending) return;
      const target = e.target instanceof Element ? e.target.closest('[data-port-dir]') : null;
      if (target && target.getAttribute('data-port-dir') === 'in') {
        const to = { node: target.getAttribute('data-node-id') ?? '', port: target.getAttribute('data-port-id') ?? '' };
        setWire(null);
        dispatch({ type: 'connect', from: wr.from, to });
        return;
      }
      if (it?.kind === 'wire' && !it.moved) {
        // Plain click on an output port: keep the wire and wait for a click on an input.
        setWire({ ...wr, pending: true });
        return;
      }
      setWire(null);
    };

    const onCancel = () => {
      const it = interaction.current;
      interaction.current = null;
      if (it?.kind === 'node') dispatch({ type: 'dragEnd' });
      setWire(null);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && latest.current.wire) setWire(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey);
    };
  }, [dispatch, clientToWorld]);

  const onBackgroundPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    blurActiveInput();
    setWire(null);
    interaction.current = {
      kind: 'pan',
      start: { x: e.clientX, y: e.clientY },
      startVp: { x: viewport.x, y: viewport.y },
      moved: false,
    };
  };

  const onNodePointerDown = useCallback(
    (e: ReactPointerEvent, nodeId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      blurActiveInput();
      setWire(null);
      const node = latest.current.graph.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const w = clientToWorld(e.clientX, e.clientY);
      dispatch({ type: 'select', selection: { kind: 'node', id: nodeId } });
      dispatch({ type: 'dragStart' });
      interaction.current = {
        kind: 'node',
        nodeId,
        start: { x: e.clientX, y: e.clientY },
        grab: { x: w.x - node.position.x, y: w.y - node.position.y },
        moved: false,
      };
    },
    [dispatch, clientToWorld],
  );

  const onPortPointerDown = useCallback(
    (e: ReactPointerEvent, nodeId: string, dir: PortDirection, port: PortDef) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      if (dir === 'in') {
        // With a wire in progress the pointerup on this port completes it.
        if (!latest.current.wire) dispatch({ type: 'select', selection: { kind: 'node', id: nodeId } });
        return;
      }
      const cur = latest.current.wire;
      if (cur?.pending && cur.from.node === nodeId && cur.from.port === port.id) {
        setWire(null); // clicking the same output again cancels
        return;
      }
      setWire({
        from: { node: nodeId, port: port.id },
        fromType: port.type,
        cursor: clientToWorld(e.clientX, e.clientY),
        pending: false,
      });
      interaction.current = { kind: 'wire', start: { x: e.clientX, y: e.clientY }, moved: false };
    },
    [dispatch, clientToWorld],
  );

  const onEdgePointerDown = useCallback(
    (e: ReactPointerEvent, edgeId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      setWire(null);
      dispatch({ type: 'select', selection: { kind: 'edge', id: edgeId } });
    },
    [dispatch],
  );

  // ------------------------------------------------------------ render

  // Compute the acceptable inputs once per wire source (not per pointer move), and
  // hand each node a stable predicate so memoised NodeViews don't re-render.
  const wireFromNode = wire?.from.node;
  const wireFromPort = wire?.from.port;
  const acceptors = useMemo(() => {
    if (wireFromNode === undefined || wireFromPort === undefined) return null;
    const ok = connectableInputs(graph, { node: wireFromNode, port: wireFromPort });
    const byNode = new Map<string, (portId: string) => boolean>();
    for (const n of graph.nodes) byNode.set(n.id, (portId: string) => ok.has(`${n.id}:${portId}`));
    return byNode;
  }, [wireFromNode, wireFromPort, graph]);
  const canAcceptFor = (nodeId: string) => acceptors?.get(nodeId);

  const wireStart = wire ? (() => {
    const l = layouts.get(wire.from.node);
    return l ? portAnchor(l, 'out', wire.from.port) : null;
  })() : null;

  const gridSize = 24 * viewport.zoom;

  return (
    <div
      className="canvas-wrap"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(NODE_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const nodeType = e.dataTransfer.getData(NODE_DRAG_MIME);
        if (!nodeType) return;
        e.preventDefault();
        const w = clientToWorld(e.clientX, e.clientY);
        dispatch({ type: 'addNode', nodeType, position: { x: w.x - 90, y: w.y - 12 } });
      }}
    >
      <svg
        ref={svgRef}
        className={`canvas${wire ? ' canvas-wiring' : ''}`}
        data-testid="canvas"
        onPointerDown={onBackgroundPointerDown}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern
            id="grid"
            width={gridSize}
            height={gridSize}
            patternUnits="userSpaceOnUse"
            x={viewport.x % gridSize}
            y={viewport.y % gridSize}
          >
            <circle cx={1} cy={1} r={1} className="grid-dot" />
          </pattern>
        </defs>
        <rect className="canvas-bg" width="100%" height="100%" fill="url(#grid)" />
        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}>
          <g className="edges">
            {graph.edges.map((edge) => {
              const fl = layouts.get(edge.from.node);
              const tl = layouts.get(edge.to.node);
              if (!fl || !tl) return null;
              const a = portAnchor(fl, 'out', edge.from.port);
              const b = portAnchor(tl, 'in', edge.to.port);
              const broken = !a || !b;
              const pa = a ?? { x: fl.node.position.x + fl.size.width, y: fl.node.position.y + 12 };
              const pb = b ?? { x: tl.node.position.x, y: tl.node.position.y + 12 };
              const type = fl.ports?.outputs.find((p) => p.id === edge.from.port)?.type ?? 'any';
              return (
                <EdgeView
                  key={edge.id}
                  edge={edge}
                  path={edgePath(pa, pb)}
                  color={PORT_COLORS[type]}
                  selected={selection?.kind === 'edge' && selection.id === edge.id}
                  broken={broken}
                  problem={problems.edges.has(edge.id)}
                  onPointerDown={onEdgePointerDown}
                />
              );
            })}
          </g>
          <g className="nodes">
            {graph.nodes.map((node) => {
              const l = layouts.get(node.id);
              if (!l) return null;
              const pr = problems.byNode.get(node.id);
              return (
                <NodeView
                  key={node.id}
                  layout={l}
                  selected={selection?.kind === 'node' && selection.id === node.id}
                  problem={pr?.level ?? null}
                  problemText={pr?.text.join('\n') ?? ''}
                  runtimeError={runtimeErrorNode === node.id}
                  executed={executed.has(node.id)}
                  connected={connectedByNode.get(node.id) ?? EMPTY_SET}
                  canAccept={canAcceptFor(node.id)}
                  wireSourcePort={wire && wire.from.node === node.id ? wire.from.port : null}
                  onNodePointerDown={onNodePointerDown}
                  onPortPointerDown={onPortPointerDown}
                />
              );
            })}
          </g>
          {wire && wireStart && (
            <path
              className={`wire-preview${wire.fromType === 'exec' ? ' wire-exec' : ''}`}
              d={edgePath(wireStart, wire.cursor)}
              style={{ stroke: PORT_COLORS[wire.fromType] }}
            />
          )}
        </g>
      </svg>
      <div className="canvas-hud">
        <button
          type="button"
          title="Zoom out"
          onClick={() =>
            dispatch({
              type: 'setViewport',
              viewport: zoomAt(viewport, { x: state.canvasSize.width / 2, y: state.canvasSize.height / 2 }, 1 / 1.2),
            })
          }
        >
          −
        </button>
        <span className="zoom-level">{Math.round(viewport.zoom * 100)}%</span>
        <button
          type="button"
          title="Zoom in"
          onClick={() =>
            dispatch({
              type: 'setViewport',
              viewport: zoomAt(viewport, { x: state.canvasSize.width / 2, y: state.canvasSize.height / 2 }, 1.2),
            })
          }
        >
          +
        </button>
        <button type="button" title="Reset view" onClick={() => dispatch({ type: 'setViewport', viewport: INITIAL_VIEWPORT })}>
          Reset
        </button>
      </div>
      {wire?.pending && <div className="canvas-hint">Click an input port to connect · Esc to cancel</div>}
    </div>
  );
}
