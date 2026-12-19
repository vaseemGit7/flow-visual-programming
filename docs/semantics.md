# FLOW graph semantics (schema version 1)

This document is the normative definition of what a FLOW graph means. The
implementation lives in `src/core`; the public API is exported from
`src/core/index.ts`.

## 1. Graph

A graph is an immutable value:

| Field | Meaning |
|---|---|
| `schemaVersion` | Format version (currently `1`). |
| `metadata` | `{ name, description? }`. |
| `variables` | Declarations `{ name, type, initial }`. `type` ∈ `number`, `string`, `boolean`. Names match `^[A-Za-z_][A-Za-z0-9_]*$` and are unique. `initial` must have the declared type. |
| `nodes` | `{ id, type, position: {x,y}, config }`. `id` is unique and stable. `config` is a flat map of primitive values. |
| `edges` | `{ id, kind: 'exec' \| 'data', from: {node, port}, to: {node, port} }`. Always output → input. |

Ports are **not** stored in the graph. They are derived from the node's type
(via the node registry), its config, and the declared variables.

All editing operations (`addNode`, `removeNode`, `moveNode`, `updateNodeConfig`,
`connect`, `disconnect`, `addVariable`, `updateVariable`, `removeVariable`,
`renameGraph`) are pure functions returning a new graph. New ids are
`n<k>` / `e<k>` where `k` is one greater than the largest existing canonical
numeric suffix (falling back to the smallest unused `k` if that would exceed the
safe-integer range), so the same sequence of edits always produces the same graph
and a new id never collides. Ids of deleted elements may be reused. Edits that
change nothing return the same graph object.

## 2. Types and ports

Port types: `exec`, `number`, `string`, `boolean`, `any`.

* An **exec** port carries control flow. Exec connects only to exec.
* A **data** port carries a value. A data edge from output type `S` to input
  type `T` is allowed iff `T = any` or `S = T`. There are no implicit conversions;
  an output of type `any` (e.g. Get Variable with an unknown variable) cannot feed a
  concrete-typed input.
* Numbers are IEEE doubles that must be finite. Any operation producing NaN or
  ±Infinity is a runtime error.

Occupancy rules:

* A **data input** has at most one incoming edge. Data outputs may fan out.
* An **exec output** has at most one outgoing edge (so control flow is never
  ambiguous). Exec inputs may have many incoming edges.
* `connect()` enforces these by **replacing** the existing edge; the validator
  reports violations found in loaded files.
* Data edges must not form a cycle (a node may not feed itself, directly or
  indirectly). `connect()` refuses such an edge. Exec edges may form cycles: that
  is how loops are written.

## 3. Node types

Exec nodes (run when control reaches them; one step each):

| Type | Inputs | Outputs | Behaviour |
|---|---|---|---|
| `flow.entry` Program Entry | – | exec `next` | Start of the program. Exactly one per graph. |
| `io.print` Print | exec `in`, `value: any` | exec `next` | Appends the value's text form to the output. |
| `var.set` Set Variable | exec `in`, `value: <var type>` | exec `next` | `config.variable` names a declared variable; assigns `value`. |
| `flow.branch` Branch | exec `in`, `condition: boolean` | exec `true`, exec `false` | Continues from `true` or `false`. |

Pure nodes (no side effects; single output `out`):

| Type | Config | Inputs | Output |
|---|---|---|---|
| `value.number` Number | `value: number` (finite) | – | number |
| `value.string` String | `value: string` | – | string |
| `math.arithmetic` Arithmetic | `op` ∈ `add sub mul div mod` | `a, b: number` | number |
| `logic.compare` Compare | `op` ∈ `eq neq lt lte gt gte` | `a, b: number` | boolean |
| `var.get` Get Variable | `variable: string` | – | `<var type>` |

`mod` is the JavaScript remainder (result has the sign of `a`). Division or
modulo by zero raises `DIVISION_BY_ZERO`. Text form (Print): numbers via
JavaScript `String(n)` with `-0` printed as `0`; booleans as `true`/`false`;
strings verbatim.

## 4. Validation

`validateGraph(graph)` returns `{ valid, diagnostics }`. Each diagnostic has
`severity` (`error` | `warning`), `code`, `message`, and optionally `nodeId` / `edgeId`.
The graph is valid iff there are no errors. Diagnostics are produced in a
deterministic order.

Errors: `DUPLICATE_NODE_ID`, `DUPLICATE_EDGE_ID`, `DUPLICATE_VARIABLE`,
`INVALID_VARIABLE`, `UNKNOWN_NODE_TYPE`, `NO_ENTRY`, `MULTIPLE_ENTRIES`,
`INVALID_CONFIG` (e.g. unknown op, unselected/unknown variable, non-finite constant),
`DANGLING_EDGE`, `UNKNOWN_PORT`, `EDGE_KIND_MISMATCH`, `TYPE_MISMATCH`,
`MULTIPLE_INPUT_EDGES`, `MULTIPLE_EXEC_EDGES`, `DATA_CYCLE`, `MISSING_INPUT`.

Warnings: `UNREACHABLE` (exec node not reachable from entry); `MISSING_INPUT` on
a node that is not *live*. A node is live if it is an exec node reachable from
the entry, or a pure node whose value (transitively) feeds a live node. Unconnected
inputs on live nodes are errors; on dead nodes they are warnings.

## 5. Execution

`createInterpreter(graph, options)` returns `{ getState, step, runFor, run, isFinished }`.
`runGraph(graph, options)` is shorthand for `createInterpreter(...).run()`.
Options: `maxSteps` (default 10,000), `traceLimit` (default 100,000), `outputLimit`
(default 100,000), `registry`. Each must be a positive integer, otherwise
`createInterpreter` throws `RangeError`.

1. The graph is validated first. If invalid, status is `invalid`, the
   diagnostics are attached, and nothing executes.
2. Variables are initialised from their declarations.
3. Control starts at the entry node. Each **step** executes one exec node:
   a. **Evaluation order.** The node's data inputs are evaluated in **port order**
      (the order of the node definition's inputs). Each input is evaluated
      **depth-first**: a pure node's own inputs are evaluated, in port order,
      before the node itself (pull / lazy evaluation).
   b. Each input value is type-checked against the consuming port **immediately
      after it is produced**, and a mismatch is attributed to the consuming node.
      Consequently, when several inputs would fail, the reported error is the one
      reached first in this order.
   c. Within a single step each pure node is evaluated at most once (memoised);
      across steps nothing is cached, so loops see updated variables. Evaluation
      uses an explicit work stack, so data-chain depth is not limited by the host's
      call stack (validation is likewise iterative).
   d. The node runs and names an exec output; control moves along that output's
      edge. If the output has no edge, the program **completes**.
4. Before each step, if `steps === maxSteps` the program stops with status
   `step_limit` and error code `STEP_LIMIT`. A program needing exactly `maxSteps`
   steps completes normally. `runFor(n)` executes at most `n` steps and returns the
   state; calling it repeatedly is equivalent to `run()`.
5. Any runtime error stops execution with status `error` and a structured error
   `{ code, message, nodeId }`. Codes: `DIVISION_BY_ZERO`, `NON_FINITE_RESULT`,
   `TYPE_MISMATCH`, `MISSING_INPUT`, `UNKNOWN_VARIABLE`, `INVALID_CONFIG`,
   `STEP_LIMIT`, `INTERNAL`. Output produced before the error is kept. A node
   implementation that returns an exit port it does not declare raises `INTERNAL`.

State (`ExecutionState`): `status` (`ready` | `running` | `completed` | `error` |
`step_limit` | `invalid`), `currentNode` (the node the next step will execute;
`null` once finished), `steps`, `variables`, `output` (lines `{ step, nodeId, text,
value }`), `trace` (entries `{ step, nodeId, nodeType, inputs, exitPort }`, one per
executed exec node; `exitPort` is `null` for the node that raised an error),
`outputDropped`, `traceDropped`, `error`, `diagnostics`.

**Change in M1 (error attribution).** The first published build (`a7501ca`) evaluated
inputs in port order. A later hardening change (`d1dd8d8`, iterative evaluation)
accidentally evaluated the *last* port first and type-checked inputs only after all
of them were evaluated. When several inputs of one node failed, that build blamed a
different node: 97 of 10,000 generated programs differ, always in `error.nodeId` /
`error.message`. M1 restores and specifies the port-order rule above; the
differential test's oracle is the `a7501ca` interpreter for that reason.

**Streaming output.** The `onOutput(line)` option is called synchronously for every
output line as it is produced, before `outputLimit` truncation, so hosts can stream
complete output while retaining only a short log. `logLength(state, log)` and
`logSlice(state, log, start, end?)` read part of a snapshot's output or trace
without copying the whole retained log.

**Bounded logs.** `output` and `trace` keep only the most recent `outputLimit` /
`traceLimit` entries; `outputDropped` / `traceDropped` count the entries discarded
from the start. Step numbers inside entries are unaffected.

**Snapshots.** Every state returned by `getState`, `step`, `runFor` or `run` is an
immutable snapshot: continuing execution never changes a state already returned.
Taking a snapshot costs O(number of variables); `output` and `trace` are copied
lazily when first read.

Execution is **deterministic**: it uses no clocks, randomness, or environment
input. The same graph always produces identical state, output, and trace.

## 6. Persistence

Project file: `{ "format": "flow-project", "schemaVersion": 1, "savedAt"?: ISO string, "graph": Graph }`.
`serializeProject(graph, savedAt?)` emits stable key order. `parseProject(text)` returns
`Result<ProjectFile, string[]>` and runs:

1. size limit (5 MB, measured in UTF-8 bytes) and JSON parse;
2. envelope check (`format` must be `"flow-project"`);
3. version check: a missing or non-integer version, or one below 1, is rejected. A version
   newer than supported is rejected with a message telling the user to upgrade;
4. migrations, applied one version at a time (`MIGRATIONS[v]` upgrades v → v+1);
5. structural shape check (types of every field, unique node/edge ids, edges
   referencing existing nodes, finite numbers, primitive config values).

Semantic problems (unknown node types, bad ports, type errors) are **not** load
errors: the project loads and `validateGraph` reports them, so users can repair it.

`ProjectStore(storageAdapter, clock?)` provides named slots: `list()`, `save(name, graph)`,
`load(name)`, `remove(name)`. `memoryStorage()` is an in-memory adapter for tests.
