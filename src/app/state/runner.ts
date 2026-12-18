/**
 * Runs a program in time-boxed slices so the UI stays responsive and the user
 * can stop a long run. The interpreter itself is the pure core machine; this
 * module only schedules it.
 *
 * Slices are scheduled with scheduler.postTask({ priority: 'user-visible' })
 * where available (pending input runs first, so Stop is handled between
 * slices), falling back to MessageChannel macrotasks. requestAnimationFrame is
 * not used: it is throttled (to ~1 Hz) in background tabs and some embedded
 * views, which made long runs crawl.
 */
import { useCallback, useEffect, useRef, type Dispatch } from 'react';
import { createInterpreter, type Graph, type Interpreter } from '../../core';
import type { EditorAction } from './editorReducer';

/** Steps per runFor() call; several calls fit in one frame budget. */
export const RUN_SLICE_STEPS = 2_000;
/** Milliseconds of interpreter work per scheduled task. */
export const FRAME_BUDGET_MS = 12;
/** Minimum interval between progress updates to the UI (re-rendering the console is not free). */
export const PROGRESS_INTERVAL_MS = 100;

export interface Runner {
  start(graph: Graph, maxSteps: number): void;
  stop(): void;
}

export function useRunner(dispatch: Dispatch<EditorAction>, running: boolean): Runner {
  const active = useRef<{ id: number; interp: Interpreter } | null>(null);
  const channel = useRef<MessageChannel | null>(null);
  const nextId = useRef(0);

  // Clearing `active` is enough to cancel: a pending slice sees it and returns.
  const cancel = useCallback(() => {
    active.current = null;
  }, []);

  const schedule = useCallback((task: () => void) => {
    // Prefer the Prioritized Task Scheduling API: 'user-visible' tasks run after
    // pending input, so Stop is handled between slices even when the page is
    // throttled. Fall back to a MessageChannel macrotask elsewhere.
    const sched = (globalThis as { scheduler?: { postTask?: (cb: () => void, o: { priority: string }) => unknown } })
      .scheduler;
    if (sched?.postTask) {
      void sched.postTask(task, { priority: 'user-visible' });
      return;
    }
    if (!channel.current) channel.current = new MessageChannel();
    channel.current.port1.onmessage = () => task();
    channel.current.port2.postMessage(null);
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
          schedule(tick);
        }
      };
      active.current = { id, interp };
      // Short programs finish synchronously in the first slice.
      tick();
    },
    [cancel, dispatch, schedule],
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

  useEffect(
    () => () => {
      cancel();
      channel.current?.port1.close();
      channel.current = null;
    },
    [cancel],
  );

  return { start, stop };
}
