import type { NodeConfig, NodeInstance, PortType, Value, VariableDecl } from '../types';

export interface PortDef {
  readonly id: string;
  readonly label: string;
  readonly type: PortType;
}

export interface NodePorts {
  readonly inputs: readonly PortDef[];
  readonly outputs: readonly PortDef[];
}

export type ConfigField =
  | { readonly key: string; readonly label: string; readonly kind: 'number' }
  | { readonly key: string; readonly label: string; readonly kind: 'string' }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: 'select';
      readonly options: readonly { readonly value: string; readonly label: string }[];
    }
  /** A reference to a declared graph variable, by name. */
  | { readonly key: string; readonly label: string; readonly kind: 'variable' };

/** Graph-level information node definitions may need to compute ports / validate. */
export interface DefinitionContext {
  readonly variables: ReadonlyMap<string, VariableDecl>;
}

/** Services the interpreter offers to executing nodes. */
export interface ExecServices {
  getVariable(name: string): Value;
  setVariable(name: string, value: Value): void;
  print(value: Value): void;
}

export type NodeCategory = 'Flow' | 'Values' | 'Math' | 'Logic' | 'Variables' | 'Output';

interface BaseDefinition {
  readonly type: string;
  readonly title: string;
  readonly category: NodeCategory;
  readonly description: string;
  readonly configFields: readonly ConfigField[];
  defaultConfig(): NodeConfig;
  /** Ports may depend on config and graph context (e.g. Get Variable's output type). */
  ports(node: NodeInstance, ctx: DefinitionContext): NodePorts;
  /** Semantic config checks. Return human-readable problems (empty = valid). */
  validateConfig(node: NodeInstance, ctx: DefinitionContext): string[];
  /** Short label shown on the node body, derived from config. */
  summary?(node: NodeInstance): string;
}

/**
 * Pure nodes compute a single output `out` from their inputs. They have no side
 * effects and are evaluated on demand by the exec node that needs their value.
 */
export interface PureDefinition extends BaseDefinition {
  readonly kind: 'pure';
  evaluate(inputs: Readonly<Record<string, Value>>, node: NodeInstance, services: ExecServices): Value;
}

/**
 * Exec nodes run when control reaches them. They may have side effects and
 * return the id of the exec output port to continue from (or null to stop).
 */
export interface ExecDefinition extends BaseDefinition {
  readonly kind: 'exec';
  /** True for the single program entry point. */
  readonly isEntry?: boolean;
  execute(inputs: Readonly<Record<string, Value>>, node: NodeInstance, services: ExecServices): string | null;
}

export type NodeDefinition = PureDefinition | ExecDefinition;

/** Standard ids so that the UI and validator agree on exec port names. */
export const EXEC_IN = 'in';
export const EXEC_NEXT = 'next';
export const PURE_OUT = 'out';
