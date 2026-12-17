import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CORE = join(ROOT, 'src', 'core');
const APP = join(ROOT, 'src', 'app');

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Every module specifier in static imports/exports, dynamic import() and require(). */
function specifiers(source: string): string[] {
  const out: string[] = [];
  const patterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) out.push(m[1]!);
  return out;
}

function forbidden(file: string, spec: string): string | null {
  if (spec === 'react' || spec.startsWith('react/') || spec === 'react-dom' || spec.startsWith('react-dom/')) {
    return `imports ${spec}`;
  }
  if (spec.startsWith('.')) {
    const target = resolve(dirname(file), spec);
    if (target === APP || target.startsWith(APP + sep)) return `imports from src/app (${spec})`;
  } else if (/(^|\/)src\/app(\/|$)/.test(spec) || /^@\/app(\/|$)/.test(spec)) {
    return `imports from src/app (${spec})`;
  }
  return null;
}

describe('architecture boundaries', () => {
  const files = tsFiles(CORE);

  it('finds the core sources', () => {
    expect(files.length).toBeGreaterThan(5);
    expect(files.some((f) => f.endsWith(join('core', 'index.ts')))).toBe(true);
  });

  it('the import scanner recognises forbidden imports (self-check)', () => {
    const f = join(CORE, 'x.ts');
    const src = `import React from 'react';\nimport { x } from "../app/thing";\nexport * from 'react-dom/client';\nconst m = await import('react');`;
    const bad = specifiers(src).map((s) => forbidden(f, s)).filter(Boolean);
    expect(bad).toHaveLength(4);
  });

  it('no file under src/core imports react, react-dom or src/app', () => {
    const violations: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const spec of specifiers(src)) {
        const why = forbidden(f, spec);
        if (why) violations.push(`${relative(ROOT, f)} ${why}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
