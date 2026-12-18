# FLOW: visual programming environment

FLOW is a node-based programming environment. You build a program by connecting nodes on a canvas, and a deterministic interpreter runs it. The whole program is checked before it runs, so a program with errors never executes.

FLOW runs fully locally: it needs no account, no server and no network access.

**Status:** Milestone 1 ("Core foundations") of the 14-milestone roadmap is complete. The roadmap lives outside this repository, in the sibling `flow-plan/` folder.

## Quick start

```bash
npm install
npm run dev          # editor at http://localhost:5199
```

Requirements: Node.js 22 and npm. The end-to-end tests drive the locally installed Google Chrome.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 5199 |
| `npm run build` | Typecheck, then production build of the editor |
| `npm run typecheck` | `tsc` for the whole project, plus a separate pass over `src/core` with no DOM or Node types |
| `npm test` | Unit, property, differential and CLI golden tests (vitest, Node, no browser) |
| `npm run test:e2e` | Playwright browser workflows (starts or reuses the dev server) |
| `npm run perf` | Checks the Milestone 1 performance targets on a production bundle in plain Node; exits 1 if one is missed |
| `npm run bench` | vitest benchmarks with result tables |
| `npm run build:cli` | Bundles the command-line tool to `dist/cli/flow.mjs` |
| `npm run flow -- <args>` | Builds the CLI, then runs it with `<args>` |

The E2E tests use `channel: 'chrome'`. To use Playwright's bundled Chromium instead, run `npx playwright install chromium` and set `FLOW_E2E_CHANNEL=bundled`.

## Implemented features

### Language

Programs combine two kinds of connection:

- **Execution flow.** Exec edges decide which node runs next. An exec output has exactly one target, so control flow is never ambiguous. Exec cycles are allowed, and that is how loops are built.
- **Data flow.** Data edges carry typed values: `number`, `string` or `boolean`. A data input has exactly one source, conversions are never implicit, and data cycles are rejected.

| Node | Kind | Notes |
|---|---|---|
| Program Entry | exec | Exactly one per program |
| Print | exec | Prints a value of any type |
| Set Variable | exec | The value's type must match the variable's declared type |
| Branch | exec | Boolean condition with `true` / `false` exec outputs |
| Number, String | pure | Constants |
| Arithmetic | pure | `add`, `sub`, `mul`, `div`, `mod`. Dividing by zero, or any result that is NaN or infinite, is a runtime error |
| Compare | pure | `= ≠ < ≤ > ≥` on numbers |
| Get Variable | pure | Its output type follows the variable's declared type |

Variables are declared on the program with a name, a type and an initial value.

### Validation

- Seventeen diagnostic codes. Examples: missing or duplicate entry, type mismatch, data cycle, unconnected input, unknown variable, unreachable node.
- Each diagnostic has:
  - a severity;
  - a **primary location**: a node, port, edge, variable or the whole program;
  - **related locations** with labels, such as "first Program Entry" or "closes the cycle";
  - structured params;
  - message text taken from one catalogue.
- An unconnected input is an error on nodes that can run and only a warning on dead code.
- Validation runs live as you edit, and an invalid program never executes.

### Execution

- **Deterministic.** Nothing depends on clocks, randomness or the environment, so the same program always gives the same output, variables and trace.
- **Evaluation.** Each step runs one exec node. That node's inputs are evaluated in port order, depth-first. Each value is type-checked as soon as it is produced, and a failure is blamed on the node that consumes it.
- **Structured runtime errors** as `{ code, message, nodeId }`. The codes are `DIVISION_BY_ZERO`, `NON_FINITE_RESULT`, `TYPE_MISMATCH`, `MISSING_INPUT`, `UNKNOWN_VARIABLE`, `INVALID_CONFIG`, `STEP_LIMIT` and `INTERNAL`.
- **Step limit.** Default 10,000, configurable. A program that needs exactly the limit completes.
- **Bounded logs.** Output and trace each keep the most recent 100,000 entries, and dropped entries are counted. An `onOutput` callback streams every line as it is produced.
- **Snapshots.** `step()`, `runFor(n)`, `run()` and `getState()` each return a snapshot that never changes afterwards. Taking one is O(1) in the length of the logs, and `logSlice` / `logLength` read part of a log without copying it.

### Editor

- **Building programs:** add nodes from the palette (click or drag), move and select them, and delete with Delete or Backspace.
- **Connecting:**
  - Drag from an output to an input, or click an output and then an input.
  - Inputs that can't accept the wire are dimmed while you drag.
  - A refused connection shows its reason in the status bar.
- **Undo and redo:** Ctrl/Cmd+Z, and Ctrl/Cmd+Shift+Z or Ctrl+Y.
  - Covers node, edge, setting and variable edits.
  - A whole drag is one step, and so is a burst of typing in one field.
  - Edits that change nothing don't create a step.
- **Navigation:** drag the background to pan; zoom with the mouse wheel, centred on the cursor, or with the corner buttons.
- **Inspector:**
  - shows a node's settings, ports and problems;
  - shows an edge's endpoints;
  - with nothing selected, shows the program's variables.
- **Run and Stop:**
  - Programs run in time-boxed slices, so the editor stays responsive.
  - **Stop** interrupts a run and keeps its partial results.
  - **Max steps** in the toolbar sets the step limit, from 1 to 10,000,000.
- **Console:**
  - **Output:** the status and output lines, with "outdated" shown when the program has changed since the run.
  - **Problems:** live, and clicking one or one of its related locations selects the node.
  - **Trace:** each executed step with its inputs and the exit it took.
  - **Final variable values.**
  - On a long run, the console shows the first 500 output lines and the last 500 trace entries.
- **Canvas highlights:** nodes with errors are outlined, and the node that caused a runtime error is marked.
- **Crash screen:** if the UI fails, a fallback screen appears instead of a blank page.

### Projects

- **Saving:** Save and Open use named slots in browser `localStorage`. Export and Import use `.flow.json` files.
- **Versioned format:** files are `{ format: "flow-project", schemaVersion, graph }`, and saving produces stable, diff-friendly output.
- **Loading** checks, in order:
  1. size, using a 5 MB UTF-8 limit;
  2. that the file is JSON;
  3. the envelope;
  4. the schema version, rejecting newer ones with a clear message;
  5. migrations;
  6. a strict structural check.

  A file that fails any step is rejected, and the current program is kept. Semantic problems such as an unknown node type don't block loading: the project opens, and the problems are reported so you can fix them.

### Command line

```bash
npm run build:cli
node dist/cli/flow.mjs validate tests/fixtures/invalid.flow.json
node dist/cli/flow.mjs run tests/fixtures/counting-loop.flow.json --max-steps 1000 --trace
```

- `validate` prints the diagnostics.
- `run` streams the program's output to stdout. Status, errors and the optional `--trace` go to stderr.
- `--max-steps N` and `--max-steps=N` are both accepted.
- Piping into `head` stops the run quietly.
- Exit codes: `0` ok, `1` invalid program, runtime error or step limit, `2` usage or load error.

## Architecture

```
            ┌──────────────────────────── src/app (React) ────────────────────────────┐
            │ panels/  Toolbar · Palette · Inspector · Console                        │
            │ editor/  Canvas (SVG) · NodeView · EdgeView · geometry (pure) · layout  │
            │ state/   editorReducer · history (undo) · runner (sliced runs) · context│
            └──────────────────────────────────┬──────────────────────────────────────┘
src/cli ── flow validate / flow run ───────────┤  public API: src/core/index.ts
                                               ▼
┌──────────────────────────── src/core (no React, no DOM) ────────────────────────────┐
│ model/        Graph values + pure edit ops (graph.ts); GraphIndex lookup tables      │
│ nodes/        node definitions (ports, config, evaluate/execute) + registry          │
│ analysis/     validator passes → structured diagnostics + message catalogue          │
│ validation/   connection checks (checkConnection, connectableInputs); re-exports     │
│ runtime/      Machine (compiled execution), BoundedLog, interpreter API, values      │
│ persistence/  project envelope, migrations, shape check, ProjectStore                │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

| Path | Responsibility |
|---|---|
| `src/core/types.ts` | `Graph`, `NodeInstance`, `Edge`, `PortType`, `Value`, `Result`; `SCHEMA_VERSION` |
| `src/core/model/graph.ts` | Pure, immutable edit operations: `addNode`, `removeNode`, `moveNode`, `updateNodeConfig`, `connect`, `disconnect`, and the variable operations. Ids are deterministic and never collide. An edit that changes nothing returns the same graph object |
| `src/core/model/graphIndex.ts` | `getGraphIndex`: O(N+E) lookups of nodes, definitions and ports; edge tables are built on first use. It keeps the 4 most recent graphs in a small cache |
| `src/core/nodes/` | `NodeDefinition`: pure nodes `evaluate`, exec nodes `execute` and name their exit port. `createRegistry` composes node sets; `builtinRegistry` holds the eight built-in kinds |
| `src/core/analysis/` | `validateGraph` runs the passes in a fixed order: variables → nodes (incl. config) → entries → edges → occupancy → cycles → liveness. The cycle and liveness passes share one integer adjacency structure. `diagnostics.ts` defines locations; `messages.ts` is the catalogue |
| `src/core/validation/connection.ts` | `checkConnection` (direction, kind, type, data cycle) and `connectableInputs`, which computes every acceptable input in one pass for wire drags |
| `src/core/runtime/machine.ts` | `Machine`: compiles the validated graph into dense integer tables, keeps a frame stack (one frame until functions arrive), evaluates with an explicit work stack and an epoch-stamped memo, and exposes `tick` / `runFor` / `run` / `getState` |
| `src/core/runtime/logs.ts` | `BoundedLog`: append-only and capped. Snapshots are `(array, start, end)` views that later appends never change |
| `src/core/runtime/interpreter.ts` | The stable public API: `createInterpreter`, `runGraph`, `logSlice`, `logLength` |
| `src/core/persistence/` | `serializeProject` / `parseProject`, the `MIGRATIONS` registry, the structural shape check, and `ProjectStore` over any `StorageAdapter` |
| `src/app/state/` | Editor reducer (selection, viewport, history, run lifecycle), undo history (100 steps), and `runner.ts`, which schedules run slices with `scheduler.postTask`, falling back to a `MessageChannel`, so Stop is handled between slices |
| `src/app/editor/` | Hand-written SVG canvas; geometry and layout are pure functions |
| `src/cli/` | `runCli(argv, io)`, a pure function over injected I/O; `bin.ts` connects it to Node |
| `docs/semantics.md` | The normative rules for graphs, validation, execution and files |
| `scripts/perf.ts` | The plain-Node performance check behind `npm run perf` |

### Key design decisions

- **The core doesn't depend on the UI.** `src/core` has no React, DOM or Node imports. A core-only typecheck without DOM types and a boundary test enforce this. The validator, interpreter, CLI and tests all use the same public API.
- **Ports are derived, not stored.** A saved node is `{ id, type, position, config }`. Its ports come from the registry, its config and the declared variables. This keeps files small and makes migrations tractable.
- **Graphs are immutable values.** Every edit returns a new graph, and unchanged parts are shared. Undo keeps snapshots, and caches can be keyed on graph identity.
- **Data is pulled when needed.** Each step pulls fresh values through pure nodes, so loops always see updated variables. Within a step each pure node is evaluated at most once. Neither the evaluator nor the validator recurses, so graph depth isn't limited by the JS stack; tests cover chains of 20,000–50,000 nodes.
- **The interpreter compiles the graph once.** It turns the validated graph into integer tables, so the hot loop does no string lookups and allocates only trace entries and input records.
- **Programs are checked before they run.** There are no implicit conversions. `any` is only an input type, accepted by Print.
- **The editor is hand-written SVG** rather than a node-editor library. That means no extra dependency and full control over interactions.
- **Dependencies are minimal.** `react` and `react-dom` at runtime; Vite, TypeScript, vitest, fast-check and Playwright for development.

## Testing and verification

| Suite | What it checks |
|---|---|
| Unit (`tests/unit/`) | Model edits and immutability, connection rules, every diagnostic code with its locations and message, arithmetic, comparison, variables, branches, loops, step limits, runtime errors, persistence and malformed imports, migrations, `ProjectStore`, editor reducer and undo, the core boundary |
| Differential (`differential.test.ts`) | 12,000 generated valid programs run on the `Machine` and on the original recursive reference interpreter, which must agree exactly: status, error, output, variables, trace and step-by-step states. The corpus includes loops, branches, shared nodes, deep expressions, dead code, varied step limits and tiny log limits |
| Validator equivalence (`analysis/differential.test.ts`) | The pass-based validator matches a frozen copy of the earlier validator on 3,000 malformed graphs and on a 20,000-node graph |
| Properties (`properties.test.ts`, fast-check) | `connect` never creates a data cycle, `connectableInputs` agrees with `checkConnection`, validation and execution are deterministic, and serialization round-trips |
| Machine and logs (`machine.test.ts`) | Log caps and dropped counts, snapshot immutability across compaction, `runFor`, first-failing-port error order |
| CLI goldens (`cli.test.ts`) | 15 cases compared against `tests/fixtures/golden/` |
| E2E (`e2e/`, Playwright) | 7 workflows: build, connect, run, save, reload and reopen; refused connections and invalid runs; delete, undo and redo; export and import with bad files rejected; Stop keeping partial output; the Max steps field; clicking a related location |

`npm test` makes no wall-clock assertions: vitest runs files in parallel, so timings would be unreliable. Performance is checked by `npm run perf`.

Last measured on an Apple M-series laptop:

| Measure | Target | Result |
|---|---|---|
| `validateGraph`, 10,001 nodes / 15,000 edges | < 30 ms | 8.5–9.6 ms |
| 1,000,001-step loop | < 1.5 s | 233–264 ms |
| Memory over that run | flat | about 6 MB variation, no growth |

These timings rise 4–5× when the machine is heavily loaded. In the editor, a long run executes at about 1.6 million steps per second, and Stop responds in under half a second.

## Known limitations

- **Language**
  - Only the eight node kinds listed above.
  - No functions, subgraphs, collections, string operations or generics. Compare is numeric only.
  - Node config is a flat map of primitives.
- **Ids** are sequential (`n<k>`) and can be reused after a deletion. That's fine for a single local editor, but not for merging or copying between projects; format v2 is planned to fix this.
- **The interpreter runs on the UI thread** in short slices; the CLI is the fastest way to run long programs. Moving it to a Web Worker is planned for the debugger milestone.
- **Editor**
  - No multi-select, copy and paste, comments or minimap, and you can't reconnect an edge by dragging its end.
  - New nodes can stack on top of each other in a small viewport and cover ports.
  - Backward (loop) wires take wide detours.
- **Rendering cost.** A single React context drives the UI, and the canvas re-renders fully while you pan. Graphs with thousands of nodes will need virtualised rendering.
- **The UI uses the built-in node registry only.** The core accepts any registry, but plugin libraries need a registry context in the app first.
- **Diagnostics**
  - Duplicate-id problems can't point at the second occurrence, because locations are by id.
  - Diagnostics don't yet offer suggested fixes.
- **Persistence**
  - Projects are stored in `localStorage`, which is per browser profile with roughly a 5 MB limit; export files for durable copies.
  - There is no autosave, no unsaved-changes prompt, and deleting a saved slot asks for no confirmation.
- **Accessibility** is minimal: the canvas needs a mouse.
