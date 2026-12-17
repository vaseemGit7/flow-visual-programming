/**
 * Project file format: a versioned envelope around a Graph.
 *
 *   { "format": "flow-project", "schemaVersion": 1, "savedAt": "...", "graph": { ... } }
 *
 * Loading pipeline: parse JSON → check envelope → check version → migrate →
 * structural validation. Semantic problems (unknown ports, type errors, cycles)
 * are NOT load errors: the graph loads and the validator reports them, so users
 * can open and fix a broken program.
 */
import { SCHEMA_VERSION, err, ok, type Graph, type Result } from '../types';
import { MIGRATIONS, migrate, type Migration } from './migrate';
import { checkGraphShape } from './shape';

export const PROJECT_FORMAT = 'flow-project';
/** Upper bound on imported file size, to fail fast on absurd input. */
export const MAX_PROJECT_BYTES = 5 * 1024 * 1024;

export interface ProjectFile {
  readonly format: typeof PROJECT_FORMAT;
  readonly schemaVersion: number;
  readonly savedAt?: string;
  readonly graph: Graph;
}

/** Serialize with a stable key order so identical graphs produce identical files. */
export function serializeProject(graph: Graph, savedAt?: string): string {
  const file = {
    format: PROJECT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    ...(savedAt ? { savedAt } : {}),
    graph: {
      schemaVersion: SCHEMA_VERSION,
      metadata: {
        name: graph.metadata.name,
        ...(graph.metadata.description !== undefined ? { description: graph.metadata.description } : {}),
      },
      variables: graph.variables.map((v) => ({ name: v.name, type: v.type, initial: v.initial })),
      nodes: graph.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: { x: n.position.x, y: n.position.y },
        config: sortKeys(n.config),
      })),
      edges: graph.edges.map((e) => ({
        id: e.id,
        kind: e.kind,
        from: { node: e.from.node, port: e.from.port },
        to: { node: e.to.node, port: e.to.port },
      })),
    },
  };
  return JSON.stringify(file, null, 2);
}

export function parseProject(
  text: string,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  currentVersion: number = SCHEMA_VERSION,
): Result<ProjectFile, string[]> {
  if (typeof text !== 'string') return err(['Project data must be text']);
  if (utf8Length(text) > MAX_PROJECT_BYTES) return err([`Project file is too large (limit ${MAX_PROJECT_BYTES} bytes)`]);

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return err([`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`]);
  }
  if (!isRecord(raw)) return err(['Project file must be a JSON object']);
  if (raw['format'] !== PROJECT_FORMAT) return err([`Not a FLOW project (expected format "${PROJECT_FORMAT}")`]);

  const version = raw['schemaVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return err(['Missing or invalid schemaVersion']);
  }
  if (version > currentVersion) {
    return err([
      `This project uses schema version ${version}, but this version of FLOW supports up to ${currentVersion}. ` +
        'Open it with a newer FLOW release.',
    ]);
  }
  const migrated = migrate(raw['graph'], version, currentVersion, migrations);
  if (!migrated.ok) return err([migrated.error]);

  const problems = checkGraphShape(migrated.value, currentVersion);
  if (problems.length > 0) return err(problems);

  const savedAt = typeof raw['savedAt'] === 'string' ? raw['savedAt'] : undefined;
  return ok({
    format: PROJECT_FORMAT,
    schemaVersion: currentVersion,
    ...(savedAt ? { savedAt } : {}),
    graph: migrated.value as Graph,
  });
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sortKeys<T>(obj: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]!]));
}

/** UTF-8 byte length without relying on TextEncoder (keeps core free of host APIs). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}
