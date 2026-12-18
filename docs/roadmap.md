# FLOW roadmap

FLOW is developed in milestones. This page shows what is done and what is planned. "Planned" means designed but **not implemented**: nothing in a planned milestone exists in the code yet.

| Status | Milestones |
|---|---|
| Completed | Initial version (M0), M1 |
| In progress | none |
| Planned | M2–M14 |

## Completed

### M0: Initial version

The first working product:
- **Core:** a typed graph model with pure edit operations, a whole-graph validator, a deterministic step-wise interpreter, and a versioned project format with import validation.
- **Editor:** a React/SVG editor with palette, inspector, console, undo/redo, save/open and export/import.
- **Tests:** unit tests and Playwright workflows.

### M1: Core foundations

**Objective:** make the core fast and robust enough for later milestones, without changing the language.

**Delivered:**
- **Graph index:** `GraphIndex` gives O(N+E) lookups and is shared by the validator, interpreter and editor.
- **Execution machine:** a compiled `Machine` with an explicit work stack, a frame stack, an epoch-stamped memo, `runFor` for sliced runs, and port-order depth-first evaluation (now written into the spec).
- **Bounded logs and snapshots:** bounded output and trace logs with dropped counts, O(1) immutable snapshots, `logSlice` / `logLength`, and `onOutput` streaming.
- **Diagnostics:** structured diagnostics with a primary location, related locations, params and a message catalogue. The validator is split into named passes.
- **Editor:** Run in time-boxed slices, Stop, a Max steps field, clickable related locations, and wire dimming computed once per drag.
- **Command line:** `flow validate` and `flow run`.
- **Tests:**
  - a reference interpreter used as the comparison oracle;
  - a seeded program generator;
  - differential tests and validator-equivalence tests;
  - fast-check property tests;
  - CLI golden files;
  - benchmarks;
  - `npm run perf`.

**Acceptance criteria and results.** Measured on an Apple M3 Pro (11 cores, 18 GB RAM), macOS 26.5, Node.js 22.23.2, using `npm run perf`: a production bundle in plain Node, median of several runs, light background load.

| Criterion | Target | Result | Met |
|---|---|---|---|
| Machine vs reference interpreter on generated programs | 0 mismatches over 10,000 | 0 over 12,000 (10,000 standard + 2,000 wider corpus) | Yes |
| `validateGraph` on 10,001 nodes / 15,000 edges | < 30 ms | 8.2 ms | Yes |
| `run()` of a 1,000,001-step loop | < 1.5 s, memory flat | 223 ms; heap varies by 6.3 MB with no growth | Yes |
| Every diagnostic has a code, a primary location and catalogue text | 100% | All 17 codes are emitted and checked (`tests/unit/analysis/catalogue.test.ts`) | Yes |
| Tests that existed before M1 | All pass, expectations unchanged | All pass and no assertion was changed. The editor-reducer tests now start runs through the new run actions, because M1 replaced the old synchronous `run` action | Yes |
| `src/core` free of React/DOM | Enforced | Enforced by `tsconfig.core.json` (no DOM types) and `tests/unit/boundaries.test.ts`. The plan named CI, which the project doesn't have | Yes, without CI |

The timings rise about 4–5× when the machine is heavily loaded.

**Differences from the original M1 plan:**
- The suggested-fix field on diagnostics (`fixes`) wasn't implemented. It waits for editor UI that can apply fixes.
- The trace reports `traceDropped`, a count, instead of a `traceTruncated` flag.
- The index cache keeps the 4 most recent graphs instead of a `WeakMap` entry for every graph. A review measured roughly 10 MB per cached 10k-node graph across undo history.
- There is no property test for "validation is independent of node order", because the spec defines node order as significant for diagnostic order.
- The golden-file comparison lives inside `tests/unit/cli.test.ts` rather than in a shared helper.
- **Error attribution changed:** when several inputs of one node fail, the error is now attributed to the first input in port order. This restores the original M0 rule (see `docs/semantics.md` §5).

## Planned

Dependency order: M1 → M3 → M4 → M5 → M6 → M12 → M13 is the critical path. The editor (M2), debugger (M7, M8) and performance (M10) tracks can proceed alongside it once their prerequisites exist.

| # | Milestone | Planned outcome | Depends on |
|---|---|---|---|
| M2 | Editor ergonomics and keyboard-first editing | Multi-select, copy/paste (also between projects), comments and groups, quick-add search, alignment, keyboard-only editing, basic accessibility | M1 |
| M3 | Project format v2 and migrations | Collision-free ids, structured node config, node-type versions, layout stored separately from logic, autosave and crash recovery. v1 files upgrade automatically | M1 |
| M4 | Static type system and inference | Inferred port types, generics, lists, optionals, structs, function types; `any` removed; clear type errors while dragging a wire | M3 |
| M5 | Functions, call stack and recursion | "Extract function", function tabs, functions as palette nodes, recursion, call stacks in runtime errors | M4 |
| M6 | Collections and structured loops | List operations (Map, Filter, Fold, Sort…), For Each, For Range, While, Break and Continue | M4, M5 |
| M7 | Debugger | Interpreter moved to a Web Worker; breakpoints (incl. conditional), step over/into/out, call-stack panel, value inspection | M1, M5 |
| M8 | Execution history and replay | Timeline scrubbing, step back, "show origin" of a value, replay files | M7 |
| M9 | Modules and multi-file projects | Project explorer, imports and exports, go to definition, find usages, folder-based projects | M3, M5 |
| M10 | Large-graph performance and profiling | Virtualised rendering, incremental validation, a per-node and per-function profiler | M2, M4, M9 |
| M11 | Node libraries and plugins | Shareable node libraries with versioning and sandboxed plugin nodes | M4, M9 |
| M12 | IR and optimizer | A compiler intermediate representation, optimisation passes, static checks such as constant division by zero | M4–M6 |
| M13 | JavaScript code generation and export | "Run (fast)" through compiled code, export to an ES module, `flow build`, errors mapped back to nodes | M12 |
| M14 | Documentation, examples and 1.0 hardening | In-app node reference, tutorials, example projects, accessibility audit, a stable 1.0 file format | all |

**Out of scope by design:**
- AI or ML features of any kind;
- real-time collaboration;
- a WASM compile target;
- reverse execution;
- inline script nodes;
- a plugin marketplace.
