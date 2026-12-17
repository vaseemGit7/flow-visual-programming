import { err, ok, type Result } from '../types';

/**
 * A migration upgrades the raw (untrusted, unvalidated) graph JSON from version
 * N to N+1. Migrations must be pure and must not assume the input is well-formed;
 * structural validation runs after the final migration.
 */
export type Migration = (graph: unknown) => unknown;

/**
 * Registry keyed by the version a migration upgrades FROM.
 * Version 1 is the first published format, so there are no migrations yet.
 * Example for a future v2: `{ 1: (g) => ({ ...g, schemaVersion: 2, ... }) }`.
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

export function migrate(
  graph: unknown,
  fromVersion: number,
  toVersion: number,
  migrations: Readonly<Record<number, Migration>>,
): Result<unknown> {
  let current = graph;
  for (let v = fromVersion; v < toVersion; v++) {
    const m = migrations[v];
    if (!m) return err(`No migration available from schema version ${v} to ${v + 1}`);
    try {
      current = m(current);
    } catch (e) {
      return err(`Migration from version ${v} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return ok(current);
}
