/**
 * Pure layout and coordinate math for the graph canvas. No React, no DOM.
 * World coordinates are graph units (node positions); screen coordinates are
 * pixels relative to the canvas element's top-left corner.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Screen = world * zoom + (x, y). */
export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Point, Size {}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;

export const NODE_WIDTH = 184;
export const HEADER_HEIGHT = 24;
export const SUMMARY_HEIGHT = 18;
export const PORT_ROW_HEIGHT = 20;
export const NODE_PADDING = 6;

export const clampZoom = (z: number): number =>
  Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : 1;

/** Top of the first port row, relative to the node origin. */
function portsTop(hasSummary: boolean): number {
  return HEADER_HEIGHT + (hasSummary ? SUMMARY_HEIGHT : 0) + 4;
}

export function nodeSize(inputCount: number, outputCount: number, hasSummary: boolean): Size {
  const rows = Math.max(inputCount, outputCount);
  return {
    width: NODE_WIDTH,
    height: portsTop(hasSummary) + rows * PORT_ROW_HEIGHT + NODE_PADDING,
  };
}

/** Port anchor relative to the node origin. Inputs sit on the left edge, outputs on the right. */
export function portOffset(direction: 'in' | 'out', index: number, hasSummary: boolean): Point {
  return {
    x: direction === 'in' ? 0 : NODE_WIDTH,
    y: portsTop(hasSummary) + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2,
  };
}

export function portPosition(nodePos: Point, direction: 'in' | 'out', index: number, hasSummary: boolean): Point {
  const o = portOffset(direction, index, hasSummary);
  return { x: nodePos.x + o.x, y: nodePos.y + o.y };
}

export function screenToWorld(p: Point, vp: Viewport): Point {
  return { x: (p.x - vp.x) / vp.zoom, y: (p.y - vp.y) / vp.zoom };
}

export function worldToScreen(p: Point, vp: Viewport): Point {
  return { x: p.x * vp.zoom + vp.x, y: p.y * vp.zoom + vp.y };
}

/** Zoom by `factor` keeping the world point under `screenPoint` fixed. */
export function zoomAt(vp: Viewport, screenPoint: Point, factor: number): Viewport {
  const zoom = clampZoom(vp.zoom * factor);
  const w = screenToWorld(screenPoint, vp);
  return { x: screenPoint.x - w.x * zoom, y: screenPoint.y - w.y * zoom, zoom };
}

/** Horizontal-tangent cubic bezier from an output anchor to an input anchor. */
export function edgePath(a: Point, b: Point): string {
  const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  const r = (n: number) => Math.round(n * 100) / 100;
  return `M ${r(a.x)} ${r(a.y)} C ${r(a.x + dx)} ${r(a.y)}, ${r(b.x - dx)} ${r(b.y)}, ${r(b.x)} ${r(b.y)}`;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return (
    a.x < b.x + b.width + margin &&
    b.x < a.x + a.width + margin &&
    a.y < b.y + b.height + margin &&
    b.y < a.y + a.height + margin
  );
}

/**
 * Finds a free spot for a new node of `size`, as close as possible to the centre
 * of the visible world area, not overlapping `occupied` (with a margin that keeps
 * port hit areas clear). Falls back to a cascade offset when nothing fits.
 */
export function findFreeSpot(
  visible: Rect,
  size: Size,
  occupied: readonly Rect[],
  fallbackIndex: number,
  step = 20,
  margin = 28,
): Point {
  const cx = visible.x + visible.width / 2 - size.width / 2;
  const cy = visible.y + visible.height / 2 - size.height / 2;
  const candidates: Point[] = [];
  const maxX = visible.x + visible.width - size.width - 12;
  const maxY = visible.y + visible.height - size.height - 12;
  for (let x = visible.x + 24; x <= maxX; x += step) {
    for (let y = visible.y + 12; y <= maxY; y += step) candidates.push({ x, y });
  }
  candidates.sort((p, q) => distance(p, { x: cx, y: cy }) - distance(q, { x: cx, y: cy }));
  for (const c of candidates) {
    const r = { ...c, ...size };
    if (!occupied.some((o) => rectsOverlap(r, o, margin))) return { x: Math.round(c.x), y: Math.round(c.y) };
  }
  const off = (fallbackIndex % 8) * 28;
  return { x: Math.round(cx + off), y: Math.round(cy + off) };
}
