import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { runCli } from './main';

// A reader that exits early (e.g. `flow run x | head`) closes the pipe: stop quietly.
let stdoutClosed = false;
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') stdoutClosed = true;
  else throw e;
});

process.exitCode = await runCli(process.argv.slice(2), {
  readFile: (path) => readFileSync(path, 'utf8'),
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  yield: () => setImmediate(),
  closed: () => stdoutClosed,
});
