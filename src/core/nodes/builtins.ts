import { fault } from '../runtime/errors';
import { formatValue, typeOfValue } from '../runtime/values';
import type { NodeInstance, Value } from '../types';
import {
  EXEC_IN,
  EXEC_NEXT,
  PURE_OUT,
  type DefinitionContext,
  type ExecDefinition,
  type PortDef,
  type PureDefinition,
} from './definition';

const execIn: PortDef = { id: EXEC_IN, label: '', type: 'exec' };
const execNext: PortDef = { id: EXEC_NEXT, label: '', type: 'exec' };

const num = (inputs: Readonly<Record<string, Value>>, key: string): number => {
  const v = inputs[key];
  if (typeof v !== 'number') fault('TYPE_MISMATCH', `Input "${key}" expected number, got ${v === undefined ? 'nothing' : typeOfValue(v)}`);
  return v as number;
};

const finite = (n: number, what: string): number => {
  if (!Number.isFinite(n)) fault('NON_FINITE_RESULT', `${what} produced a non-finite number`);
  return n;
};

const varName = (node: NodeInstance): string => {
  const v = node.config['variable'];
  return typeof v === 'string' ? v : '';
};

const checkVariableRef = (node: NodeInstance, ctx: DefinitionContext): string[] => {
  const name = varName(node);
  if (name === '') return ['No variable selected'];
  if (!ctx.variables.has(name)) return [`Unknown variable "${name}"`];
  return [];
};

// ---------------------------------------------------------------- Flow

export const entryNode: ExecDefinition = {
  type: 'flow.entry',
  kind: 'exec',
  isEntry: true,
  title: 'Program Entry',
  category: 'Flow',
  description: 'Where execution starts. A program has exactly one.',
  configFields: [],
  defaultConfig: () => ({}),
  ports: () => ({ inputs: [], outputs: [execNext] }),
  validateConfig: () => [],
  execute: () => EXEC_NEXT,
};

export const branchNode: ExecDefinition = {
  type: 'flow.branch',
  kind: 'exec',
  title: 'Branch',
  category: 'Flow',
  description: 'Continues along "true" or "false" depending on the condition.',
  configFields: [],
  defaultConfig: () => ({}),
  ports: () => ({
    inputs: [execIn, { id: 'condition', label: 'condition', type: 'boolean' }],
    outputs: [
      { id: 'true', label: 'true', type: 'exec' },
      { id: 'false', label: 'false', type: 'exec' },
    ],
  }),
  validateConfig: () => [],
  execute: (inputs) => {
    const c = inputs['condition'];
    if (typeof c !== 'boolean') return fault('TYPE_MISMATCH', 'Branch condition must be a boolean');
    return c ? 'true' : 'false';
  },
};

// ---------------------------------------------------------------- Values

export const numberNode: PureDefinition = {
  type: 'value.number',
  kind: 'pure',
  title: 'Number',
  category: 'Values',
  description: 'A constant number.',
  configFields: [{ key: 'value', label: 'Value', kind: 'number' }],
  defaultConfig: () => ({ value: 0 }),
  ports: () => ({ inputs: [], outputs: [{ id: PURE_OUT, label: 'number', type: 'number' }] }),
  validateConfig: (node) => {
    const v = node.config['value'];
    return typeof v === 'number' && Number.isFinite(v) ? [] : ['Value must be a finite number'];
  },
  summary: (node) => formatValue(node.config['value'] ?? 0),
  evaluate: (_inputs, node) => {
    const v = node.config['value'];
    if (typeof v !== 'number' || !Number.isFinite(v)) return fault('INVALID_CONFIG', 'Number constant is not a finite number');
    return v;
  },
};

export const stringNode: PureDefinition = {
  type: 'value.string',
  kind: 'pure',
  title: 'String',
  category: 'Values',
  description: 'A constant string.',
  configFields: [{ key: 'value', label: 'Value', kind: 'string' }],
  defaultConfig: () => ({ value: '' }),
  ports: () => ({ inputs: [], outputs: [{ id: PURE_OUT, label: 'string', type: 'string' }] }),
  validateConfig: (node) => (typeof node.config['value'] === 'string' ? [] : ['Value must be a string']),
  summary: (node) => JSON.stringify(node.config['value'] ?? ''),
  evaluate: (_inputs, node) => {
    const v = node.config['value'];
    if (typeof v !== 'string') return fault('INVALID_CONFIG', 'String constant is not a string');
    return v;
  },
};

// ---------------------------------------------------------------- Math

export const ARITHMETIC_OPS = { add: '+', sub: '−', mul: '×', div: '÷', mod: 'mod' } as const;
type ArithOp = keyof typeof ARITHMETIC_OPS;
const isArithOp = (v: unknown): v is ArithOp => typeof v === 'string' && Object.hasOwn(ARITHMETIC_OPS, v);

export const arithmeticNode: PureDefinition = {
  type: 'math.arithmetic',
  kind: 'pure',
  title: 'Arithmetic',
  category: 'Math',
  description: 'a (+ − × ÷ mod) b on numbers. Division or modulo by zero is a runtime error.',
  configFields: [
    {
      key: 'op',
      label: 'Operation',
      kind: 'select',
      options: Object.entries(ARITHMETIC_OPS).map(([value, label]) => ({ value, label })),
    },
  ],
  defaultConfig: () => ({ op: 'add' }),
  ports: () => ({
    inputs: [
      { id: 'a', label: 'a', type: 'number' },
      { id: 'b', label: 'b', type: 'number' },
    ],
    outputs: [{ id: PURE_OUT, label: 'result', type: 'number' }],
  }),
  validateConfig: (node) => (isArithOp(node.config['op']) ? [] : [`Unknown operation "${String(node.config['op'])}"`]),
  summary: (node) => (isArithOp(node.config['op']) ? `a ${ARITHMETIC_OPS[node.config['op']]} b` : '?'),
  evaluate: (inputs, node) => {
    const op = node.config['op'];
    const a = num(inputs, 'a');
    const b = num(inputs, 'b');
    if (!isArithOp(op)) return fault('INVALID_CONFIG', `Unknown arithmetic operation "${String(op)}"`);
    switch (op) {
      case 'add':
        return finite(a + b, 'Addition');
      case 'sub':
        return finite(a - b, 'Subtraction');
      case 'mul':
        return finite(a * b, 'Multiplication');
      case 'div':
        if (b === 0) return fault('DIVISION_BY_ZERO', 'Division by zero');
        return finite(a / b, 'Division');
      case 'mod':
        if (b === 0) return fault('DIVISION_BY_ZERO', 'Modulo by zero');
        return finite(a % b, 'Modulo');
    }
  },
};

// ---------------------------------------------------------------- Logic

export const COMPARE_OPS = { eq: '=', neq: '≠', lt: '<', lte: '≤', gt: '>', gte: '≥' } as const;
type CompareOp = keyof typeof COMPARE_OPS;
const isCompareOp = (v: unknown): v is CompareOp => typeof v === 'string' && Object.hasOwn(COMPARE_OPS, v);

export const compareNode: PureDefinition = {
  type: 'logic.compare',
  kind: 'pure',
  title: 'Compare',
  category: 'Logic',
  description: 'Compares two numbers and produces a boolean.',
  configFields: [
    {
      key: 'op',
      label: 'Operation',
      kind: 'select',
      options: Object.entries(COMPARE_OPS).map(([value, label]) => ({ value, label })),
    },
  ],
  defaultConfig: () => ({ op: 'lt' }),
  ports: () => ({
    inputs: [
      { id: 'a', label: 'a', type: 'number' },
      { id: 'b', label: 'b', type: 'number' },
    ],
    outputs: [{ id: PURE_OUT, label: 'result', type: 'boolean' }],
  }),
  validateConfig: (node) => (isCompareOp(node.config['op']) ? [] : [`Unknown comparison "${String(node.config['op'])}"`]),
  summary: (node) => (isCompareOp(node.config['op']) ? `a ${COMPARE_OPS[node.config['op']]} b` : '?'),
  evaluate: (inputs, node) => {
    const op = node.config['op'];
    const a = num(inputs, 'a');
    const b = num(inputs, 'b');
    if (!isCompareOp(op)) return fault('INVALID_CONFIG', `Unknown comparison "${String(op)}"`);
    switch (op) {
      case 'eq':
        return a === b;
      case 'neq':
        return a !== b;
      case 'lt':
        return a < b;
      case 'lte':
        return a <= b;
      case 'gt':
        return a > b;
      case 'gte':
        return a >= b;
    }
  },
};

// ---------------------------------------------------------------- Variables

export const setVariableNode: ExecDefinition = {
  type: 'var.set',
  kind: 'exec',
  title: 'Set Variable',
  category: 'Variables',
  description: 'Assigns a value to a declared variable.',
  configFields: [{ key: 'variable', label: 'Variable', kind: 'variable' }],
  defaultConfig: () => ({ variable: '' }),
  ports: (node, ctx) => ({
    inputs: [execIn, { id: 'value', label: 'value', type: ctx.variables.get(varName(node))?.type ?? 'any' }],
    outputs: [execNext],
  }),
  validateConfig: checkVariableRef,
  summary: (node) => (varName(node) ? `${varName(node)} ←` : '(no variable)'),
  execute: (inputs, node, services) => {
    const v = inputs['value'];
    if (v === undefined) return fault('MISSING_INPUT', 'Set Variable has no value');
    services.setVariable(varName(node), v);
    return EXEC_NEXT;
  },
};

export const getVariableNode: PureDefinition = {
  type: 'var.get',
  kind: 'pure',
  title: 'Get Variable',
  category: 'Variables',
  description: "Reads a declared variable's current value.",
  configFields: [{ key: 'variable', label: 'Variable', kind: 'variable' }],
  defaultConfig: () => ({ variable: '' }),
  ports: (node, ctx) => ({
    inputs: [],
    outputs: [{ id: PURE_OUT, label: varName(node) || 'value', type: ctx.variables.get(varName(node))?.type ?? 'any' }],
  }),
  validateConfig: checkVariableRef,
  summary: (node) => varName(node) || '(no variable)',
  evaluate: (_inputs, node, services) => services.getVariable(varName(node)),
};

// ---------------------------------------------------------------- Output

export const printNode: ExecDefinition = {
  type: 'io.print',
  kind: 'exec',
  title: 'Print',
  category: 'Output',
  description: 'Writes a value to the output console.',
  configFields: [],
  defaultConfig: () => ({}),
  ports: () => ({ inputs: [execIn, { id: 'value', label: 'value', type: 'any' }], outputs: [execNext] }),
  validateConfig: () => [],
  execute: (inputs, _node, services) => {
    const v = inputs['value'];
    if (v === undefined) return fault('MISSING_INPUT', 'Print has no value');
    services.print(v);
    return EXEC_NEXT;
  },
};

export const BUILTIN_NODES = [
  entryNode,
  numberNode,
  stringNode,
  arithmeticNode,
  compareNode,
  setVariableNode,
  getVariableNode,
  branchNode,
  printNode,
] as const;
