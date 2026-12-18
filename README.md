# FLOW — visual programming environment (milestone 0)

FLOW is a node-based programming environment. You build a program by connecting nodes, and a real interpreter runs it. This repository is the foundation:

- a typed graph model
- a validator
- a deterministic step-wise interpreter
- a versioned project format
- an SVG graph editor

It runs fully locally and needs no external services.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5199
```

Requirements: Node.js 22 and npm. End-to-end tests use the locally installed Google Chrome.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 5199 |
| `npm run build` | Typecheck (app and core-only) and production build |
| `npm run typecheck` | `tsc` for the whole project, plus a core-only pass with no DOM/Node types |
| `npm test` | Unit and integration tests (vitest, Node environment, no browser) |
| `npm run test:e2e` | Playwright browser workflow tests (starts or reuses the dev server) |
| `npm run bench` | Core benchmarks (validation, a 1,000,000-step run, `connectableInputs`) |
| `npm run perf` | Check the Milestone 1 performance targets on a production bundle in plain Node (exit 1 if one is missed). Timing is not asserted in `npm test`. |
| `npm run build:cli` | Bundle the headless CLI to `dist/cli/flow.mjs` |
| `npm run flow -- run <file>` | Build the CLI and run a project file |

### Command line

```bash
npm run build:cli
node dist/cli/flow.mjs validate tests/fixtures/invalid.flow.json
node dist/cli/flow.mjs run tests/fixtures/counting-loop.flow.json --max-steps 1000 --trace
```

`validate` prints diagnostics. `run` prints program output to stdout, and status, errors and the optional trace to stderr. Output is streamed as the program runs, so long runs print everything (not just the last 100,000 lines), and piping into `head` stops the run quietly. Exit codes: 0 ok, 1 invalid program or runtime error or step limit, 2 usage or load error.

E2E tests use `channel: 'chrome'`. To use Playwright's bundled Chromium instead, run `npx playwright install chromium` and set `FLOW_E2E_CHANNEL=bundled`.

## Using the editor

- **Add nodes:** click a palette item, or drag it onto the canvas.
- **Move and select:** drag a node to move it. Click it to select it and inspect its properties on the right.
- **Connect:** drag from an output port to an input port, or click an output and then an input. Incompatible inputs are dimmed. A refused connection shows its reason in the status bar.
- **Delete:** Delete or Backspace removes the selected node or edge.
- **Undo and redo:** Ctrl/Cmd+Z, and Ctrl/Cmd+Shift+Z (or Ctrl+Y). Undo covers node, edge, config and variable edits, and each drag counts as one step.
- **Pan and zoom:** drag the background to pan. The mouse wheel zooms about the cursor; the corner buttons do too.
- **Variables:** with nothing selected, the inspector shows the variable declarations.
- **Run:** press Run (or Ctrl/Cmd+Enter). Programs run in time-boxed slices, so the editor stays responsive, and **Stop** interrupts a long run while keeping its partial output. **Max steps** in the toolbar sets the step limit, from 1 to 10,000,000. The console shows four things:
  - Output
  - final variable values
  - live validation Problems; clicking one selects the node
  - an execution Trace
- **Projects:** Save and Open use named slots in browser localStorage. Export and Import use `.flow.json` files.

## Architecture

```
src/core/            UI-independent: no React, no DOM (enforced by tsconfig.core.json + a test)
  types.ts           Graph, NodeInstance, Edge, PortType, Value, Result
  model/graph.ts     pure immutable edit operations (addNode, connect, updateVariable, …)
  model/graphIndex.ts  cached O(N+E) lookup tables shared by validator, interpreter and editor
  analysis/          validator passes, structured diagnostics (locations, related, params), message catalogue
  nodes/             node definitions (ports, config, evaluate/execute) + registry
  validation/        connection compatibility; whole-graph diagnostics
  runtime/           execution machine (compiled tables, frames), bounded logs, interpreter API
  persistence/       project envelope, migration registry, shape validation, ProjectStore
src/app/             React UI (state/ reducer, history, runner; editor/ SVG canvas; panels/)
src/cli/             headless `flow validate` / `flow run`
docs/semantics.md    normative semantics of graphs, validation, execution and files
tests/unit/          vitest suites (core behaviour, analysis, machine, differential, properties, CLI goldens, editor reducer)
tests/support/       reference interpreter (oracle), seeded program generator, large-graph builders
tests/bench/         vitest benchmarks
tests/fixtures/      sample projects and CLI golden outputs
e2e/                 Playwright workflow tests
```

### Key design decisions

- **Ports are derived, not stored.** A saved node is `{id, type, position, config}`. Its ports come from the node registry, the node's config and the declared variables. This keeps the file format small and makes migrations tractable. The cost is that every consumer resolves ports through the registry.
- **Two edge kinds.**
  - Exec edges carry control. An exec output has exactly one target, so control flow is unambiguous, and exec cycles are allowed (that is how loops are built).
  - Data edges carry typed values. A data input takes exactly one source. Data cycles are rejected.
- **Pull-based data evaluation.** Each executed node pulls its inputs through pure nodes. Values are memoised within a step and recomputed across steps, so loops observe updated variables. Evaluation is iterative, so graph depth isn't bounded by the JS stack.
- **Static checking first.** Graphs are validated before running, and an invalid graph never executes. There are no implicit conversions, and `any` is only an input type (it is accepted by Print).
- **Deterministic interpreter.** Nothing depends on time or randomness. The step limit defaults to 10,000. `step()` is exposed for a future debugger. Errors are structured as `{code, message, nodeId}`.
- **Hand-written SVG editor** instead of a node-editor library. This avoids dependencies, gives full control over interactions, and keeps the geometry in pure, tested functions.
- **Undo/redo stores immutable graph snapshots.** Structural sharing keeps this cheap.
- **Loading a project file** goes through these steps:
  1. JSON parse
  2. envelope check
  3. version check
  4. migrations
  5. strict shape check

  Semantic problems, such as an unknown node type, don't block loading. The project opens and the validator reports them, so users can repair it.
- **Minimal dependencies:** react and react-dom at runtime; vite, typescript, vitest and Playwright for development.

See `docs/semantics.md` for the precise rules.

## Node types

| Node | Kind | Notes |
|---|---|---|
| Program Entry | exec | exactly one per program |
| Print | exec | prints any value |
| Set Variable | exec | the value's type must match the declared variable |
| Branch | exec | boolean condition; `true` / `false` exec outputs |
| Number, String | pure | constants |
| Arithmetic | pure | add, sub, mul, div, mod; dividing by zero or producing a non-finite result is a runtime error |
| Compare | pure | `= ≠ < ≤ > ≥` on numbers |
| Get Variable | pure | its output type follows the declared variable |

## Tests and verification

- **Unit and integration (vitest):** see `npx vitest run` for the current count. They cover:
  - model edits and immutability
  - connection rules
  - every validation code
  - arithmetic, comparison, variables, branches and loops
  - step limits, invalid graphs and determinism
  - serialization and malformed imports
  - migrations and the project store
  - the core boundary
  - editor reducer behaviour
  - review regressions: 20,000-node graphs, id overflow, UTF-8 size limit
  - **differential testing:** 10,000 generated valid programs run on both the execution machine and the original reference interpreter, with identical results required
  - **property tests (fast-check):** `connect` never creates data cycles, `connectableInputs` agrees with `checkConnection`, validation and execution are deterministic, and serialization round-trips
  - **validator equivalence:** the pass-based validator is compared against a frozen copy of the previous validator on 3,000 malformed graphs
  - **bounded logs and snapshot immutability:** `runFor` and first-failing-port error order
  - **CLI golden files:** `tests/fixtures/golden/`
  - **performance guards** for the Milestone 1 targets
- **E2E (Playwright, Chrome):** 7 workflows.
  1. Build Entry → Print(2 + 3) in the UI. Run it and get `5`, change the op and get `6`, then save, reload and reopen.
  2. A type-mismatched connection is refused, and an invalid graph does not run.
  3. Delete, undo and redo.
  4. Export, then import. Future-version and malformed files are rejected without losing the current graph.
  5. Stop interrupts a long run and keeps its partial output.
  6. The Max steps field controls the step limit.
  7. A problem's related location selects the node it points at.

## Known limitations and technical debt

- **Node and type system**
  - Only the eight node kinds above. There are no functions, subgraphs, collections or string operations (no concatenation). Compare is numeric only.
  - Config is a flat map of primitives, which will need a richer, versioned shape later.
  - Ids are sequential (`n<k>`) and may be reused after deletion. That is fine for a single local editor, but not for merging or copy/paste across projects (planned for format v2).
- **Interpreter**
  - It runs on the UI thread in time-boxed slices (12 ms per frame), so very long runs are slower than in the CLI. A Web Worker is planned for the debugger milestone.
  - Output and trace keep the most recent 100,000 entries each; older entries are dropped and counted.
  - The step limit counts exec steps only. Data evaluation is bounded by graph size because data graphs are acyclic.
- **Editor**
  - No multi-select, copy/paste, comments, minimap, or reconnecting by dragging a wire end.
  - New nodes can stack in a small viewport.
  - Backward (loop) wires take long detours.
- **Performance**
  - A single React context drives the whole UI. Lists are memoised and capped at 500 rows, and validation is skipped during pure moves, but the canvas still re-renders fully while panning.
  - `checkConnection` is recomputed per port during wire drags. Graphs of thousands of nodes will need indexing and virtualised rendering.
- **The app hard-codes the built-in node registry.** Core accepts any registry, but the UI needs a registry context before plugin libraries can exist.
- **Persistence**
  - Projects live in browser localStorage, which is per browser profile with roughly a 5 MB quota. Export to a file for durable copies.
  - Deleting a saved slot asks for no confirmation, and there is no autosave or unsaved-changes prompt on page unload.
- **Accessibility** is minimal: the canvas is mouse-driven, and there is no keyboard-only graph editing yet.

The long-term roadmap is kept outside this repository, in the sibling `flow-plan/` folder.
