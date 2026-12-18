/**
 * Message catalogue: one renderer per diagnostic code. Messages are rendered
 * only from a diagnostic's params, so the same params always give the same
 * text. The wording is part of the observable behaviour (UI, CLI, tests).
 *
 * Params used by each code:
 *   DUPLICATE_NODE_ID     nodeId
 *   DUPLICATE_EDGE_ID     edgeId
 *   DUPLICATE_VARIABLE    name
 *   INVALID_VARIABLE      name, problem ('name' | 'initial'), type
 *   UNKNOWN_NODE_TYPE     nodeId, type
 *   NO_ENTRY              —
 *   MULTIPLE_ENTRIES      nodeId, count
 *   INVALID_CONFIG        nodeId, title, problem
 *   DANGLING_EDGE         edgeId
 *   UNKNOWN_PORT          edgeId, nodeId, port, direction
 *   EDGE_KIND_MISMATCH    edgeId, kind, fromType, toType
 *   TYPE_MISMATCH         edgeId, fromType, toType, port
 *   MULTIPLE_INPUT_EDGES  nodeId, port, count
 *   MULTIPLE_EXEC_EDGES   nodeId, port, count
 *   DATA_CYCLE            nodeId, length
 *   MISSING_INPUT         nodeId, title, port, input (label, or id if no label)
 *   UNREACHABLE           nodeId, title
 */

export const DIAGNOSTIC_CODES = [
  'DUPLICATE_NODE_ID',
  'DUPLICATE_EDGE_ID',
  'DUPLICATE_VARIABLE',
  'INVALID_VARIABLE',
  'UNKNOWN_NODE_TYPE',
  'NO_ENTRY',
  'MULTIPLE_ENTRIES',
  'INVALID_CONFIG',
  'DANGLING_EDGE',
  'UNKNOWN_PORT',
  'EDGE_KIND_MISMATCH',
  'TYPE_MISMATCH',
  'MULTIPLE_INPUT_EDGES',
  'MULTIPLE_EXEC_EDGES',
  'DATA_CYCLE',
  'MISSING_INPUT',
  'UNREACHABLE',
] as const;

export type DiagnosticCode = (typeof DIAGNOSTIC_CODES)[number];

export type DiagnosticParams = Readonly<Record<string, string | number>>;

const p = (params: DiagnosticParams, key: string): string => String(params[key] ?? '');

export const MESSAGES: Readonly<Record<DiagnosticCode, (params: DiagnosticParams) => string>> = {
  DUPLICATE_NODE_ID: (x) => `Node id "${p(x, 'nodeId')}" is used more than once`,
  DUPLICATE_EDGE_ID: (x) => `Edge id "${p(x, 'edgeId')}" is used more than once`,
  DUPLICATE_VARIABLE: (x) => `Variable "${p(x, 'name')}" is declared more than once`,
  INVALID_VARIABLE: (x) =>
    x['problem'] === 'name'
      ? `Invalid variable name "${p(x, 'name')}"`
      : `Initial value of "${p(x, 'name')}" is not a ${p(x, 'type')}`,
  UNKNOWN_NODE_TYPE: (x) => `Unknown node type "${p(x, 'type')}"`,
  NO_ENTRY: () => 'The program has no Program Entry node',
  MULTIPLE_ENTRIES: () => 'A program must have exactly one Program Entry node',
  INVALID_CONFIG: (x) => `${p(x, 'title')}: ${p(x, 'problem')}`,
  DANGLING_EDGE: (x) => `Edge ${p(x, 'edgeId')} references a node that does not exist`,
  UNKNOWN_PORT: (x) => `Edge ${p(x, 'edgeId')} references a port that does not exist`,
  EDGE_KIND_MISMATCH: (x) => `Edge ${p(x, 'edgeId')} mixes execution and data ports`,
  TYPE_MISMATCH: (x) => `Cannot pass ${p(x, 'fromType')} into ${p(x, 'toType')} input "${p(x, 'port')}"`,
  MULTIPLE_INPUT_EDGES: (x) =>
    `Input ${p(x, 'nodeId')}:${p(x, 'port')} has ${p(x, 'count')} connections; a data input takes one`,
  MULTIPLE_EXEC_EDGES: (x) =>
    `Execution output ${p(x, 'nodeId')}:${p(x, 'port')} has ${p(x, 'count')} connections; it may have one`,
  DATA_CYCLE: () => 'Data connections form a cycle',
  MISSING_INPUT: (x) => `${p(x, 'title')}: input "${p(x, 'input')}" is not connected`,
  UNREACHABLE: (x) => `${p(x, 'title')} is never reached from Program Entry`,
};

export function renderMessage(code: DiagnosticCode, params: DiagnosticParams): string {
  return MESSAGES[code](params);
}
