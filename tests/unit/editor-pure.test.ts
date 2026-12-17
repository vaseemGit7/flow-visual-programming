import { describe, expect, it } from 'vitest';
import { createGraph, renameGraph } from '../../src/core';
import { clampZoom, screenToWorld, worldToScreen, zoomAt, MIN_ZOOM, MAX_ZOOM } from '../../src/app/editor/geometry';
import { emptyHistory, record, redo, undo } from '../../src/app/state/history';

describe('editor geometry', () => {
  const vp = { x: 40, y: -20, zoom: 1.5 };
  it('screen and world transforms are inverses', () => {
    const p = { x: 123.5, y: -7 };
    const back = screenToWorld(worldToScreen(p, vp), vp);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });
  it('zooming keeps the world point under the cursor fixed', () => {
    const cursor = { x: 300, y: 200 };
    const before = screenToWorld(cursor, vp);
    const after = screenToWorld(cursor, zoomAt(vp, cursor, 1.3));
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
  it('zoom is clamped', () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
  });
});

describe('undo/redo history', () => {
  const g0 = createGraph('a');
  const g1 = renameGraph(g0, 'b');
  const g2 = renameGraph(g1, 'c');
  it('undoes and redoes in order', () => {
    let h = record(record(emptyHistory, g0), g1); // current is g2
    const u1 = undo(h, g2)!;
    expect(u1.graph).toBe(g1);
    const u2 = undo(u1.history, u1.graph)!;
    expect(u2.graph).toBe(g0);
    expect(undo(u2.history, u2.graph)).toBeNull();
    const r1 = redo(u2.history, u2.graph)!;
    expect(r1.graph).toBe(g1);
    h = record(r1.history, r1.graph); // a new edit discards the redo branch
    expect(redo(h, g2)).toBeNull();
  });
  it('is capped', () => {
    let h = emptyHistory;
    for (let i = 0; i < 10; i++) h = record(h, renameGraph(g0, String(i)), 3);
    expect(h.past.map((g) => g.metadata.name)).toEqual(['7', '8', '9']);
  });
});
