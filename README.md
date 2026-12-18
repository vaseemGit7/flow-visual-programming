# FLOW

**A visual programming environment with its own graph model, validator and execution engine.**

In FLOW you build a program by placing nodes on a canvas and connecting them:
- **execution wires** decide which node runs next;
- **data wires** carry typed values between nodes.

Before a program runs, FLOW checks the whole graph and reports problems with their exact location. A program that has errors never executes. Valid programs run in a deterministic interpreter that records a step-by-step trace.

FLOW is a developer tool and runs entirely on your machine: there is no server, no account, and no network access at run time. It contains no AI features.

**Project status:** Milestone 1 (Core foundations) of a 14-milestone roadmap is complete. Everything under "Implemented features" exists and is tested; everything under "Roadmap" is planned and **not yet implemented**. See [docs/roadmap.md](docs/roadmap.md).

## Implemented features

**Language**
- Two kinds of connection:
  - **Execution edges:** each exec output has exactly one target, and cycles are allowed, which is how loops are written.
  - **Data edges:** each data input has exactly one source, values are `number`, `string` or `boolean`, there are no implicit conversions, and data cycles are rejected.
- Variables declared on the program, each with a type and an initial value.
- Eight node kinds:

| Node | Kind | Behaviour |
|---|---|---|
| Program Entry | exec | Where execution starts; exactly one per program |
| Print | exec | Writes a value of any type to the output |
| Set Variable | exec | Assigns a value whose type matches the variable |
| Branch | exec | Continues on `true` or `false` depending on a boolean |
| Number, String | pure | Constants |
| Arithmetic | pure | `+ − × ÷ mod` on numbers. Dividing by zero, or a result that is NaN or infinite, is a runtime error |
| Compare | pure | `= ≠ < ≤ > ≥` on numbers, giving a boolean |
| Get Variable | pure | Reads a variable; its output type follows the variable's type |

**Validation**
- 17 diagnostic codes: type mismatch, data cycle, missing or duplicate entry, unconnected input, unknown variable, unreachable node and more.
- Each diagnostic names a primary location (node, port, edge, variable or program) and labelled related locations.
- Validation runs live while you edit.

**Execution**
- **Deterministic.** The same program always gives the same output, variables and trace.
- **Structured runtime errors:** `{ code, message, nodeId }`.
- **Configurable step limit** (default 10,000), so an endless loop stops safely.
- **Bounded logs.** Output and trace keep the most recent 100,000 entries each and count what was dropped.
- **Step-by-step API:** `step()`, `runFor(n)` and `run()` return immutable state snapshots.

**Editor**
- **Canvas:** palette, SVG canvas with pan and zoom, node selection and dragging.
- **Connecting:** by dragging or by clicking an output, then an input. Inputs that can't accept the wire are dimmed, and a refused connection shows its reason.
- **Inspector:** node settings, ports and problems, plus the program's variables.
- **Undo and redo:** 100 steps.
- **Run and Stop**, with a **Max steps** field (1 to 10,000,000).
- **Console:** output, problems (click one to jump to the node) and the execution trace.
- Run results are marked "outdated" after you change the program.

**Projects**
- Save and Open use named slots in browser storage; Export and Import use `.flow.json` files.
- Imported files are checked strictly: size, JSON, format, schema version (newer versions are refused with a clear message), and structure. A rejected file never replaces the current program.

**Command line**
- `flow validate <file>` and `flow run <file> [--max-steps N] [--trace]`.
- `run` streams output and stops quietly when its reader exits early (for example `| head`).

## Technology stack

| Area | Technology |
|---|---|
| Language | TypeScript 7 (strict) |
| UI | React 19, hand-written SVG canvas, plain CSS |
| Build and dev server | Vite 8 |
| Unit and property tests | vitest 5, fast-check 5 |
| Browser tests | Playwright 1.66 (driving Google Chrome) |
| Runtime dependencies | `react`, `react-dom` only |

## Architecture overview

```
src/app (React editor) ──┐
src/cli (flow CLI) ──────┼──► src/core public API (src/core/index.ts)
tests ───────────────────┘        model · nodes · analysis · validation · runtime · persistence
```

- **The core is independent of the UI.** `src/core` contains the graph model, validation, the execution engine and persistence, and it has no React, DOM or Node dependencies. A core-only typecheck and a boundary test enforce this.
- **Graphs are immutable values.** Every edit returns a new graph.
- **Ports aren't stored in files.** They are derived from each node's definition.
- **The execution engine compiles the graph once.** It turns the validated graph into integer tables, evaluates data inputs in port order (depth-first) with an explicit work stack, and memoises pure nodes within each step.

Details: [docs/architecture.md](docs/architecture.md). Precise rules: [docs/semantics.md](docs/semantics.md).

## Project structure

```
flow/
├── src/
│   ├── core/              UI-independent engine (public API: index.ts)
│   │   ├── model/         Graph edit operations, GraphIndex
│   │   ├── nodes/         Node definitions and registry
│   │   ├── analysis/      Validator passes, diagnostics, message catalogue
│   │   ├── validation/    Connection checks
│   │   ├── runtime/       Execution machine, bounded logs, interpreter API
│   │   └── persistence/   Project format, migrations, shape check, storage
│   ├── app/               React editor (state/, editor/, panels/)
│   └── cli/               Command-line tool
├── tests/
│   ├── unit/              vitest suites
│   ├── support/           Reference interpreter, program generator, large-graph builders
│   ├── fixtures/          Sample .flow.json projects and CLI golden outputs
│   └── bench/             Benchmarks
├── e2e/                   Playwright browser workflows
├── scripts/perf.ts        Performance check (npm run perf)
├── docs/                  semantics.md, architecture.md, roadmap.md
└── index.html, package.json, tsconfig*.json, vite*.config.ts, playwright.config.ts
```

## Prerequisites

- **Node.js 22 or newer** and npm. Developed with Node 22.23 and npm 10.9.
- **Google Chrome**, only for the browser tests (`npm run test:e2e`). Without Chrome, see [Browser tests](#browser-tests).
- **Tested on macOS** (Apple Silicon). The code uses nothing platform-specific, but Linux and Windows haven't been verified. No other services are required.

## Installation

```bash
git clone <repository-url> flow
cd flow
npm ci            # installs exactly the versions in package-lock.json
```

## Development

```bash
npm run dev       # editor at http://localhost:5199
```

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload on port 5199 |
| `npm run build` | Typecheck, then production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | Typecheck the whole project, plus a core-only pass without DOM or Node types |
| `npm run build:cli` | Bundle the CLI into `dist/cli/flow.mjs` |
| `npm run flow -- <args>` | Build the CLI, then run it, for example `npm run flow -- run tests/fixtures/hello.flow.json` |

No linter or formatter is configured. The code follows the conventions already present in the codebase.

## Running tests

```bash
npm test          # unit, property, differential and CLI golden tests (about 25 s)
npm run test:e2e  # browser workflows in Chrome (starts or reuses the dev server)
npm run perf      # Milestone 1 performance targets on a production bundle; exits 1 if one is missed
npm run bench     # benchmark tables (vitest bench)
```

`npm test` contains no absolute timing thresholds, because parallel test workers make wall-clock times unreliable. The only timing check is a loose relative one: `step()` must not become more than 10× slower late in a long run, which guards against quadratic snapshot cost. The performance targets are checked by `npm run perf`.

### Browser tests

The browser tests use your installed Google Chrome. To use Playwright's own Chromium instead:

```bash
npx playwright install chromium
```
```bash
FLOW_E2E_CHANNEL=bundled npm run test:e2e
```

(On Windows PowerShell, run `$env:FLOW_E2E_CHANNEL="bundled"; npm run test:e2e`.)

## Creating and running a program

The editor opens with a small sample program (Program Entry → Print "Hello, FLOW"). Press **Run** and the Output panel shows `Hello, FLOW`.

To build a counting loop that prints 0 to 4:

1. Click **New**. The canvas now holds only a Program Entry node.
2. **Declare the variable:** with nothing selected, the Inspector (right) shows **Variables**. Enter the name `i`, keep the type `number` and the initial value `0`, then click **Add**.
3. **Add nodes** by clicking them in the Palette (left):
   - Branch
   - Compare
   - Get Variable
   - Number
   - Print
   - Set Variable
   - Arithmetic
   - a second Number

   Drag nodes by their title bar to tidy the layout.
4. **Configure** them: select a node and edit its fields in the Inspector.
   - The first Number is `5`, the second is `1`.
   - Get Variable and Set Variable both use the variable `i`.
   - Compare uses `<` (the default). Arithmetic uses `+` (the default).
5. **Connect execution** (drag from an output port to an input port, or click one and then the other). Execution ports are the triangle pins. Their names, such as `in` on the left and `next` on the right, appear when you hover over them; Branch's `true` and `false` are labelled on the node.
   - Program Entry `next` → Branch `in`
   - Branch `true` → Print `in`
   - Print `next` → Set Variable `in`
   - Set Variable `next` → Branch `in` (the loop back)
6. **Connect data:**
   - Get Variable → Compare `a`; Number 5 → Compare `b`; Compare `result` → Branch `condition`
   - Get Variable → Print `value`
   - Get Variable → Arithmetic `a`; Number 1 → Arithmetic `b`; Arithmetic `result` → Set Variable `value`
7. The **Problems** panel should now say "No problems". Press **Run**:
   - **Output:** shows `0 1 2 3 4`, `completed` and 17 steps;
   - **Final variables:** shows `i = 5`;
   - **Trace:** lists every executed step.
8. **Save:** enter a name in the toolbar's project name field and click **Save**. Choose it under **Saved projects** and click **Open** to reopen it, even after reloading the page. **Export** downloads a `.flow.json` file, and **Import** loads one.

To run a project file from the command line instead:

```bash
npm run build:cli
node dist/cli/flow.mjs run tests/fixtures/counting-loop.flow.json
node dist/cli/flow.mjs validate tests/fixtures/invalid.flow.json
node dist/cli/flow.mjs run tests/fixtures/infinite-loop.flow.json --max-steps 20 --trace
```

Exit codes are `0` (ok), `1` (invalid program, runtime error or step limit) and `2` (usage or load error).

## Current limitations and known issues

- **Small language.** Only the eight node kinds above. There are no functions, lists, string operations or generics, and Compare is numeric only.
- **Ids.** Node ids are sequential and can be reused after a deletion. That's fine in one editor, but unsuitable for merging or copying between projects; format v2 is planned to fix this.
- **The editor runs programs on the browser's main thread**, in short slices. For very long programs the CLI is faster.
- **Editing gaps:**
  - no multi-select, copy and paste, comments or minimap;
  - an edge can't be reconnected by dragging its end;
  - new nodes can be placed on top of each other in a small window, covering ports;
  - loop wires take wide detours.
- **Rendering.** The whole canvas re-renders while panning, so graphs with thousands of nodes will need virtualised rendering.
- **Built-in nodes only.** The editor uses the built-in node set; the core already accepts custom node registries.
- **Diagnostics:**
  - a duplicate-id problem can't point at the second copy of the id;
  - diagnostics don't offer automatic fixes.
- **Storage:** browser storage is per browser profile and limited to about 5 MB. There is no autosave, no unsaved-changes warning on page unload, and deleting a saved project asks for no confirmation.
- **Accessibility:** editing the canvas requires a mouse.
- **Tooling:** no lint or format tooling and no CI configuration.

## Roadmap

Completed: the initial version and **M1, Core foundations**. Nothing is in progress. Planned, in dependency order:

- **Editor and project format**
  - M2: editor ergonomics and keyboard editing
  - M3: project format v2 with migrations
- **Language**
  - M4: static types and type inference
  - M5: functions and recursion
  - M6: collections and loops
- **Debugging**
  - M7: debugger with breakpoints and stepping
  - M8: execution history and replay
- **Scale**
  - M9: modules and multi-file projects
  - M10: large-graph performance and profiling
  - M11: node libraries and plugins
- **Compiler**
  - M12: intermediate representation and optimizer
  - M13: JavaScript code generation
- **Release**
  - M14: documentation and 1.0 hardening

[docs/roadmap.md](docs/roadmap.md) has each milestone's planned outcome and M1's measured acceptance results.

## Licence

Copyright © 2026 vaseemGit7. All rights reserved.

This project is not released under an open-source licence; `package.json` declares it `UNLICENSED`. Its dependencies are third-party packages under their own licences. The packages used at run time are `react`, `react-dom` and `scheduler`, all MIT-licensed.
