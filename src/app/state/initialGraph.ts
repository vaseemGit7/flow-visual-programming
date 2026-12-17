import { addNode, connect, createGraph, type Graph } from '../../core';

/** A fresh program: just the Program Entry node (always `n1`). */
export function newGraph(name = 'Untitled'): Graph {
  const r = addNode(createGraph(name), 'flow.entry', { x: 60, y: 60 });
  if (!r.ok) throw new Error(r.error);
  return r.value.graph;
}

/** First-load sample: Entry → Print("Hello, FLOW"). */
export function sampleGraph(): Graph {
  let g = newGraph('Hello FLOW');
  const s = addNode(g, 'value.string', { x: 60, y: 180 }, undefined, { value: 'Hello, FLOW' });
  if (!s.ok) return g;
  g = s.value.graph;
  const p = addNode(g, 'io.print', { x: 320, y: 80 });
  if (!p.ok) return g;
  g = p.value.graph;
  const c1 = connect(g, { node: 'n1', port: 'next' }, { node: p.value.nodeId, port: 'in' });
  if (c1.ok) g = c1.value.graph;
  const c2 = connect(g, { node: s.value.nodeId, port: 'out' }, { node: p.value.nodeId, port: 'value' });
  if (c2.ok) g = c2.value.graph;
  return g;
}
