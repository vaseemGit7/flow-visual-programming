# FLOW architecture

This document describes how FLOW is built today, as of Milestone 1. The precise rules of the language, validation, execution and the file format are in [semantics.md](semantics.md); planned work is in [roadmap.md](roadmap.md).

## Layers

```
            ┌──────────────────────────── src/app (React) ────────────────────────────┐
            │ panels/  Toolbar · Palette · Inspector · Console                        │
            │ editor/  Canvas (SVG) · NodeView · EdgeView · geometry (pure) · layout  │
            │ state/   editorReducer · history (undo) · runner (sliced runs) · context│
            └──────────────────────────────────┬──────────────────────────────────────┘
src/cli ── flow validate / flow run ───────────┤  public API: src/core/index.ts
                                               ▼
┌──────────────────────────── src/core (no React, no DOM) ────────────────────────────┐
│ model/        Graph values + pure edit ops; GraphIndex lookup tables                 │
│ nodes/        node definitions (ports, config, evaluate/execute) + registry          │
│ analysis/     validator passes → structured diagnostics + message catalogue          │
│ validation/   connection checks (checkConnection, connectableInputs); re-exports     │
│ runtime/      Machine (compiled execution), BoundedLog, interpreter API, values      │
│ persistence/  project envelope, migrations, shape check, ProjectStore                │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

- **The core is independent of any UI.** `src/core` imports nothing from React, the DOM or Node, so the editor, the CLI and the tests all use the same code through `src/core/index.ts`.
- **The boundary is enforced in two ways:**
  - `tsconfig.core.json` typechecks `src/core` with only the ES2022 library (no DOM or Node types);
  - `tests/unit/boundaries.test.ts` fails if a core file imports React, React DOM or `src/app`.

## Module map

| Path | Responsibility |
|---|---|
| `src/core/types.ts` | `Graph`, `NodeInstance`, `Edge`, `PortType`, `Value`, `Result`, `SCHEMA_VERSION` |
| `src/core/model/graph.ts` | Pure, immutable edit operations: `addNode`, `removeNode`, `moveNode`, `updateNodeConfig`, `connect`, `disconnect`, `addVariable`, `updateVariable`, `removeVariable`, `renameGraph` |
| `src/core/model/graphIndex.ts` | `getGraphIndex(graph, registry)`: lookups of nodes, definitions and ports in O(N+E); per-edge tables are built on first use. It keeps the 4 most recent graphs in a small cache |
| `src/core/nodes/definition.ts` | `NodeDefinition`: pure definitions implement `evaluate`, exec definitions implement `execute` and return the exit port to follow |
| `src/core/nodes/builtins.ts`, `registry.ts` | The eight built-in node kinds; `createRegistry` and `builtinRegistry` |
| `src/core/analysis/` | `validateGraph`, its passes, `Diagnostic` and `Location`, and the message catalogue (`messages.ts`) |
| `src/core/validation/connection.ts` | `checkConnection` and `connectableInputs` |
| `src/core/runtime/machine.ts` | `Machine`, the execution engine |
| `src/core/runtime/logs.ts` | `BoundedLog`: capped, append-only logs with stable snapshot views |
| `src/core/runtime/interpreter.ts` | The public interpreter API: `createInterpreter`, `runGraph`, `logSlice`, `logLength` |
| `src/core/runtime/values.ts`, `errors.ts` | Value typing and formatting; `RuntimeFault` and `RuntimeError` |
| `src/core/persistence/` | `serializeProject`, `parseProject`, the `MIGRATIONS` registry, `checkGraphShape`, `ProjectStore`, `memoryStorage` |
| `src/app/state/` | `editorReducer` (graph, selection, viewport, history, run lifecycle), `history.ts` (100-step undo), `runner.ts` (run scheduling), `EditorContext.tsx` |
| `src/app/editor/` | SVG canvas, node and edge views; `geometry.ts` and `layout.ts` are pure |
| `src/app/panels/` | Toolbar, Palette, Inspector and Console |
| `src/cli/` | `runCli(argv, io)` (pure, I/O injected) and `bin.ts` (the Node entry point) |
| `scripts/perf.ts` | Plain-Node performance check (`npm run perf`) |

## Data model

A program is an immutable `Graph`:

```ts
{ schemaVersion, metadata: { name }, variables: VariableDecl[], nodes: NodeInstance[], edges: Edge[] }
NodeInstance = { id, type, position: { x, y }, config: Record<string, number | string | boolean> }
Edge         = { id, kind: 'exec' | 'data', from: { node, port }, to: { node, port } }
```

- **Ports are not stored.** A node's ports come from its definition (`def.ports(node, ctx)`), using its config and the declared variables. For example, Get Variable's output type is the variable's type.
- **Edits are pure.** Every edit returns a new graph that shares the parts it didn't change. An edit that changes nothing returns the same object, so the editor can tell no-op edits apart by identity.
- **Ids are deterministic.** A new id is `n<k>` or `e<k>`, with `k` one more than the largest numeric suffix already in use.

## Edit → validate → render

```
user action ─► dispatch(EditorAction) ─► editorReducer ─► core edit op ─► new Graph
                                              │                              │
                                              └─ history.record(previous)    ▼
                              EditorContext: validateGraph(graph) (memoised) ─► Canvas, Inspector, Console
```

- **Undoable edits.** The reducer records undo history for graph edits.
  - A drag is recorded once, when it ends.
  - Typing into one field is grouped into a single step until something else is selected or run.
- **Validation result reuse.** Validation is memoised per graph and reused when only positions changed (`sameProgram`), so dragging doesn't revalidate.
- **Wire dragging.** When a drag starts, `connectableInputs(graph, from)` computes every input that can accept the wire, so dimming the rest costs nothing per pointer move.

## Validation pipeline

`validateGraph` (`src/core/analysis/validate.ts`) runs fixed passes over a shared context. Output order is part of the contract: pass order first, then node or edge order.

1. **variables:** duplicate or invalid names, initial values of the wrong type.
2. **nodes:** duplicate ids, unknown types, invalid config (checked per node).
3. **entries:** no entry, or more than one.
4. **edges:** duplicate or dangling edges, unknown ports, kind mismatches, type mismatches. Produces the set of valid edges.
5. **occupancy:** several edges into one data input or out of one exec output.
6. **cycles:** data cycles, found with an iterative DFS over valid data edges.
7. **liveness:** reachability from the entry, plus live data producers. Gives `UNREACHABLE`, and `MISSING_INPUT` as an error or a warning.

- **Shared adjacency.** The cycle and liveness passes share one integer adjacency structure (`analysis/adjacency.ts`).
- **No recursion.** No pass recurses, so tests cover graph depths of 50,000.
- **Diagnostic shape.** Each diagnostic has a `primary` location, labelled `related` locations, `params`, and a `message` rendered from `params` by the catalogue.

## Execution model

The `Machine` (`src/core/runtime/machine.ts`) runs only validated graphs.

1. **Compile.** Nodes get dense integer indexes. For each node the machine precomputes its data inputs (port, type, source index) and its exec exits (port → target index).
2. **Tick** (one step = one exec node):
   - **Step limit:** if `steps === maxSteps`, the run stops with `STEP_LIMIT`.
   - **Resolve inputs:** an explicit work stack resolves the node's data inputs in **port order, depth-first**. Each pure node is evaluated once per step (an epoch-stamped memo), and each value is type-checked as soon as it is produced.
   - **Execute:** the node's `execute` runs and returns an exit port. An exit the node doesn't declare is an `INTERNAL` error.
   - **Record:** the machine appends a trace entry and follows the exit's single edge. No edge means the program completes.
3. **Errors.** A `RuntimeFault` thrown inside a node is blamed on the node whose code was running. Any other exception becomes an `INTERNAL` error on the current exec node.
4. **Frames.** The machine keeps a frame stack that currently holds one frame. M5 (functions) builds on it.

Output and trace are `BoundedLog`s (100,000 entries each by default):

- **Bounded.** They only ever append, keep the most recent entries, and count what they drop.
- **Snapshot views.** `getState()` returns `(array, start, end)` views that later appends never change. `output` and `trace` are copied lazily, the first time they're read.
- **Partial reads.** `logSlice` and `logLength` read part of a log without copying all of it.
- **Streaming.** The `onOutput` callback streams each line as it is produced; the CLI uses it.

## Running programs in the editor

`src/app/state/runner.ts` runs the interpreter in slices:

- **Slices:** `runFor(2000)` is called repeatedly for about 12 ms of work per scheduled task.
- **Scheduling:** tasks are posted with `scheduler.postTask({ priority: 'user-visible' })`, falling back to a `MessageChannel`. Pending input is handled between slices, so **Stop** responds quickly even when the browser throttles animation frames.
- **Progress:** sent to the reducer at most every 100 ms.
- **Stale results ignored:** runs carry a `runId`, so the reducer ignores progress from a stopped or replaced run.
- **Bounded console:** the console receives a small view of the run (`toRunView`: the first 500 output lines and the last 500 trace entries), so long runs don't re-render 100,000-row arrays.

## Persistence

```
Graph ─► serializeProject ─► { format: "flow-project", schemaVersion, savedAt?, graph } (stable key order)
text  ─► parseProject: size (5 MB, UTF-8) → JSON → envelope → version → migrations → shape check ─► Graph | errors
```

- **Migrations** live in `MIGRATIONS[v]`, which upgrades version `v` to `v+1`. There are none yet, because the format is at version 1.
- **Semantic problems** such as unknown node types aren't load errors: the graph loads and validation reports them.
- **`ProjectStore`** stores named projects in any `StorageAdapter`. The editor uses `localStorage`, and the tests use `memoryStorage()`.

## Command line

`src/cli/main.ts` exports `runCli(argv, io): Promise<number>`, which takes all I/O as arguments.

- **Streaming.** `run` streams output through `onOutput` and keeps only a tiny retained log.
- **Slices.** It executes in slices of 50,000 steps and yields between them, so a closed pipe (`EPIPE`) stops the run cleanly.
- **Build.** `vite.cli.config.ts` bundles it to `dist/cli/flow.mjs`.

## Extension points

- **Node definitions and registries.** `createRegistry([...BUILTIN_NODES, myNode])` works throughout the core: `validateGraph`, `createInterpreter`, `checkConnection` and `connect` all accept a registry. The editor currently uses `builtinRegistry` only.
- **Migrations.** Add `MIGRATIONS[1] = (raw) => …` when format version 2 is introduced; `parseProject` already chains migrations.
- **Diagnostics.** A new code needs a catalogue entry. The catalogue test fails if any code has no renderer.

## Invariants

- `src/core` has no UI or host dependencies.
- **Execution is deterministic:** the same graph gives the same state, output and trace.
- Graphs are immutable values.
- An invalid graph never executes.
- Semantic problems are diagnostics, never load failures.
- Neither validation nor evaluation recurses on graph depth.

## How correctness is checked

| Check | What it compares |
|---|---|
| `tests/unit/differential.test.ts` | The `Machine` against the original recursive interpreter (`tests/support/referenceInterpreter.ts`) on 12,000 generated programs (`tests/support/genGraph.ts`) |
| `tests/unit/analysis/differential.test.ts` | The pass-based validator against a frozen copy of the previous validator (`legacyValidator.ts`) on 3,000 malformed graphs |
| `tests/unit/properties.test.ts` | fast-check properties of connections, determinism and serialization |
| `npm run perf` | The Milestone 1 performance targets, measured on a production bundle in plain Node |
