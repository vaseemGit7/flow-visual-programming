/**
 * Shared, UI-independent types for the FLOW graph model.
 * Nothing in src/core may import React or any browser-only API.
 */

/** Current version of the serialized graph/project format. */
export const SCHEMA_VERSION = 1;

/** Types a data value can have. `any` is only legal as an *input* port type. */
export type DataType = 'number' | 'string' | 'boolean' | 'any';
/** Concrete runtime value types (what a variable can be declared as). */
export type ValueType = Exclude<DataType, 'any'>;
/** Every port is either an execution-flow port or a typed data port. */
export type PortType = 'exec' | DataType;

/** Runtime values. Numbers are always finite (NaN/Infinity are runtime errors). */
export type Value = number | string | boolean;

export interface Position {
  x: number;
  y: number;
}

/** Node configuration: flat map of primitive values (JSON-safe, migration-friendly). */
export type NodeConfig = Readonly<Record<string, Value>>;

export interface NodeInstance {
  /** Stable identifier, unique within the graph. Never reused while the node exists. */
  readonly id: string;
  /** Registry key of the node definition, e.g. "math.arithmetic". */
  readonly type: string;
  readonly position: Position;
  readonly config: NodeConfig;
}

export type EdgeKind = 'exec' | 'data';

export interface PortRef {
  readonly node: string;
  readonly port: string;
}

/** A directed connection from an output port to an input port. */
export interface Edge {
  readonly id: string;
  readonly kind: EdgeKind;
  readonly from: PortRef;
  readonly to: PortRef;
}

export interface VariableDecl {
  readonly name: string;
  readonly type: ValueType;
  readonly initial: Value;
}

export interface GraphMetadata {
  readonly name: string;
  readonly description?: string;
}

/** The complete, serializable program. Immutable: all edits return a new Graph. */
export interface Graph {
  readonly schemaVersion: number;
  readonly metadata: GraphMetadata;
  readonly nodes: readonly NodeInstance[];
  readonly edges: readonly Edge[];
  readonly variables: readonly VariableDecl[];
}

export type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
