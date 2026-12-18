/**
 * CLI golden tests. Each case runs `runCli` in-process against a fixture and
 * compares exit code + stdout + stderr with tests/fixtures/golden/<name>.txt.
 * Regenerate (after checking the diff by hand) with: UPDATE_GOLDEN=1 npx vitest run tests/unit/cli.test.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/main';

const F = 'tests/fixtures';
const cases: [name: string, argv: string[]][] = [
  ['run-hello', ['run', `${F}/hello.flow.json`]],
  ['run-counting-loop', ['run', `${F}/counting-loop.flow.json`]],
  ['run-divide-by-zero', ['run', `${F}/divide-by-zero.flow.json`]],
  ['run-infinite-loop-trace', ['run', `${F}/infinite-loop.flow.json`, '--max-steps', '8', '--trace']],
  ['run-invalid', ['run', `${F}/invalid.flow.json`]],
  ['validate-invalid', ['validate', `${F}/invalid.flow.json`]],
  ['validate-hello', ['validate', `${F}/hello.flow.json`]],
  ['run-future-version', ['run', `${F}/future-version.flow.json`]],
  ['run-missing-file', ['run', `${F}/does-not-exist.flow.json`]],
  ['usage-no-file', ['run']],
  ['usage-bad-max-steps', ['run', `${F}/hello.flow.json`, '--max-steps', '0']],
  ['usage-unknown-command', ['compile', `${F}/hello.flow.json`]],
  ['run-max-steps-equals', ['run', `${F}/infinite-loop.flow.json`, '--max-steps=5']],
  ['help-after-command', ['run', '--help']],
  ['usage-hex-max-steps', ['run', `${F}/hello.flow.json`, '--max-steps', '0x10']],
];

async function invoke(argv: string[]): Promise<string> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    readFile: (p) => readFileSync(p, 'utf8'),
    stdout: (t) => void (stdout += t),
    stderr: (t) => void (stderr += t),
  });
  // Normalise the platform-specific ENOENT text so goldens are portable.
  stderr = stderr.replace(/Cannot read (\S+): .*/g, 'Cannot read $1: <io error>');
  return `exit ${code}\n--- stdout\n${stdout}--- stderr\n${stderr}`;
}

describe('flow CLI (golden files)', () => {
  for (const [name, argv] of cases) {
    it(name, async () => {
      const actual = await invoke(argv);
      const path = `${F}/golden/${name}.txt`;
      if (process.env['UPDATE_GOLDEN'] || !existsSync(path)) {
        mkdirSync(`${F}/golden`, { recursive: true });
        writeFileSync(path, actual);
        if (!process.env['UPDATE_GOLDEN']) throw new Error(`Golden file ${path} was missing and has been created; review it and re-run`);
      }
      expect(actual).toBe(readFileSync(path, 'utf8'));
    });
  }
});
