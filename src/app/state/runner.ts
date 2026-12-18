/**
 * Runs a program in time-boxed slices on animation frames so the UI stays
 * responsive and the user can stop a long run. The interpreter itself is the
 * pure core machine; this module only schedules it.
 */
import { useCallback, useEffect, useRef, type Dispatch } from 'react';
import { createInterpreter, type Graph, type Interpreter } from '../../core';
import type { EditorAction } from './editorReducer';

/** Steps per runFor() call; several calls fit in one frame budget. */
export const RUN_SLICE_STEPS = 2_000;
/** Milliseconds of interpreter work per animation frame. */
export const FRAME_BUDGET_MS = 12;
/** Minimum interval between progress updates to the UI (re-rendering the console is not free). */
export const PROGRESS_INTERVAL_MS = 100;

export interface Runner {
  start(graph: Graph, maxSteps: number): void;
  stop(): void;
}

export function useRunner(dispatch: Dispatch<EditorAction>, running: boolean): Runner {
  const active = useRef<{ id: number; interp: Interpreter; frame: number } | null>(null);
  const nextId = useRef(0);

  const cancel = useCallback(() => {
    const a = active.current;
    if (a) cancelAnimationFrame(a.frame);
    active.current = null;
  }, []);

  const start = useCallback(
    (graph: Graph, maxSteps: number) => {
      cancel();
      const id = ++nextId.current;
      const interp = createInterpreter(graph, { maxSteps });
      dispatch({ type: 'runStarted', runId: id, state: interp.getState() });
      let lastProgress = performance.now();
      const tick = () => {
        const a = active.current;
        if (!a || a.id !== id) return;
        const t0 = performance.now();
        while (!interp.isFinished() && performance.now() - t0 < FRAME_BUDGET_MS) interp.runFor(RUN_SLICE_STEPS);
        if (interp.isFinished()) {
          active.current = null;
          dispatch({ type: 'runFinished', runId: id, state: interp.getState(), stopped: false });
        } else {
          const now = performance.now();
          if (now - lastProgress >= PROGRESS_INTERVAL_MS) {
            lastProgress = now;
            dispatch({ type: 'runProgress', runId: id, state: interp.getState() });
          }
          a.frame = requestAnimationFrame(tick);
        }
      };
      active.current = { id, interp, frame: 0 };
      // Short programs finish synchronously in the first slice.
      tick();
    },
    [cancel, dispatch],
  );

  const stop = useCallback(() => {
    const a = active.current;
    if (!a) return;
    cancel();
    dispatch({ type: 'runFinished', runId: a.id, state: a.interp.getState(), stopped: true });
  }, [cancel, dispatch]);

  // The reducer can end a run on its own (e.g. opening another project): stop scheduling.
  useEffect(() => {
    if (!running) cancel();
  }, [running, cancel]);

  useEffect(() => cancel, [cancel]);

  return { start, stop };
}
