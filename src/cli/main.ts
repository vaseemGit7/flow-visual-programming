/**
 * FLOW command-line interface (headless). Pure function over injected I/O so it
 * can be unit-tested without spawning processes; `bin.ts` wires it to Node.
 *
 *   flow validate <file>
 *   flow run <file> [--max-steps N] [--trace]
 *
 * Exit codes: 0 ok · 1 invalid graph or runtime error/step limit · 2 usage or load error.
 */
import {
  DEFAULT_MAX_STEPS,
  createInterpreter,
  formatValue,
  parseProject,
  validateGraph,
  type Diagnostic,
  type Graph,
  type Value,
} from '../core';

export interface CliIo {
  readFile(path: string): string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Lets pending I/O events run between execution slices (e.g. a closed pipe). */
  yield?(): Promise<void>;
  /** True once stdout can no longer be written (EPIPE): the run stops early. */
  closed?(): boolean;
}

/** Steps executed between yields while streaming a run. */
export const CLI_SLICE_STEPS = 50_000;

export const USAGE = `Usage:
  flow validate <file.flow.json>
  flow run <file.flow.json> [--max-steps N] [--trace]

Exit codes: 0 ok, 1 invalid program or runtime error, 2 usage or load error.`;

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    io.stderr(USAGE + '\n');
    return 2;
  }
  if (command === '-h' || command === '--help' || rest.includes('--help') || rest.includes('-h')) {
    io.stdout(USAGE + '\n');
    return 0;
  }
  if (command !== 'validate' && command !== 'run') return usageError(io, `Unknown command "${command}"`);

  let file: string | undefined;
  let maxSteps = DEFAULT_MAX_STEPS;
  let trace = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--trace' && command === 'run') trace = true;
    else if ((a === '--max-steps' || a.startsWith('--max-steps=')) && command === 'run') {
      const raw = a === '--max-steps' ? rest[++i] : a.slice('--max-steps='.length);
      const n = raw !== undefined && /^[1-9][0-9]*$/.test(raw) ? Number(raw) : NaN;
      if (!Number.isSafeInteger(n)) return usageError(io, '--max-steps needs a positive integer');
      maxSteps = n;
    } else if (a.startsWith('-')) return usageError(io, `Unknown option "${a}"`);
    else if (file === undefined) file = a;
    else return usageError(io, `Unexpected argument "${a}"`);
  }
  if (file === undefined) return usageError(io, 'Missing <file>');

  const graph = load(file, io);
  if (!graph) return 2;

  if (command === 'validate') {
    const result = validateGraph(graph);
    for (const d of result.diagnostics) io.stdout(formatDiagnostic(d) + '\n');
    const errors = result.diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = result.diagnostics.length - errors;
    io.stdout(`${result.valid ? 'valid' : 'invalid'}: ${errors} error(s), ${warnings} warning(s)\n`);
    return result.valid ? 0 : 1;
  }

  // Stream output as it is produced; the interpreter only retains a short tail.
  const interp = createInterpreter(graph, {
    maxSteps,
    outputLimit: 1,
    ...(trace ? {} : { traceLimit: 1 }),
    onOutput: (line) => {
      if (!io.closed?.()) io.stdout(line.text + '\n');
    },
  });
  let state = interp.getState();
  if (state.status === 'invalid') {
    for (const d of state.diagnostics) if (d.severity === 'error') io.stderr(formatDiagnostic(d) + '\n');
    io.stderr('invalid: the program has errors and was not run\n');
    return 1;
  }
  while (!interp.isFinished()) {
    interp.runFor(CLI_SLICE_STEPS);
    if (io.yield) await io.yield();
    if (io.closed?.()) return 0; // the reader went away (e.g. `| head`): stop quietly
  }
  state = interp.getState();
  if (trace) {
    if (state.traceDropped > 0) io.stderr(`trace: first ${state.traceDropped} steps dropped\n`);
    for (const t of state.trace) {
      const inputs = Object.entries(t.inputs)
        .map(([k, v]) => `${k}=${show(v)}`)
        .join(', ');
      io.stderr(`trace ${t.step} ${t.nodeId} ${t.nodeType}${inputs ? ` (${inputs})` : ''} -> ${t.exitPort ?? 'error'}\n`);
    }
  }
  if (state.error) {
    io.stderr(`${state.status}: ${state.error.code} ${state.error.message}${state.error.nodeId ? ` at ${state.error.nodeId}` : ''}\n`);
  }
  const vars = Object.entries(state.variables);
  io.stderr(`${state.status} after ${state.steps} step(s)${vars.length ? `; ${vars.map(([k, v]) => `${k}=${show(v)}`).join(', ')}` : ''}\n`);
  return state.status === 'completed' ? 0 : 1;
}

export function formatDiagnostic(d: Diagnostic): string {
  const where = d.nodeId ? ` [${d.nodeId}]` : d.edgeId ? ` [${d.edgeId}]` : '';
  return `${d.severity} ${d.code}${where}: ${d.message}`;
}

function load(file: string, io: CliIo): Graph | null {
  let text: string;
  try {
    text = io.readFile(file);
  } catch (e) {
    io.stderr(`Cannot read ${file}: ${e instanceof Error ? e.message : String(e)}\n`);
    return null;
  }
  const parsed = parseProject(text);
  if (!parsed.ok) {
    io.stderr(`Cannot load ${file}:\n${parsed.error.map((p) => `  ${p}`).join('\n')}\n`);
    return null;
  }
  return parsed.value.graph;
}

function usageError(io: CliIo, message: string): number {
  io.stderr(`${message}\n\n${USAGE}\n`);
  return 2;
}

const show = (v: Value) => (typeof v === 'string' ? JSON.stringify(v) : formatValue(v));
