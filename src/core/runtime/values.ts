import type { DataType, PortType, Value, ValueType } from '../types';

export function typeOfValue(v: Value): ValueType {
  return typeof v as ValueType;
}

export function isValue(v: unknown): v is Value {
  return (
    typeof v === 'string' ||
    typeof v === 'boolean' ||
    (typeof v === 'number' && Number.isFinite(v))
  );
}

/** Does a runtime value satisfy a declared port/variable type? */
export function valueMatches(v: Value, t: DataType): boolean {
  return t === 'any' || typeOfValue(v) === t;
}

/**
 * Static assignability between port types: can a value produced by `source`
 * flow into an input declared as `target`? Exec only connects to exec.
 * A source of type `any` is not assignable to a concrete type (no implicit casts).
 */
export function isAssignable(source: PortType, target: PortType): boolean {
  if (source === 'exec' || target === 'exec') return source === target;
  return target === 'any' || source === target;
}

/** Canonical text form used by Print. Deterministic across platforms. */
export function formatValue(v: Value): string {
  if (typeof v === 'number') return Object.is(v, -0) ? '0' : String(v);
  return String(v);
}

export function defaultValueFor(t: ValueType): Value {
  switch (t) {
    case 'number':
      return 0;
    case 'string':
      return '';
    case 'boolean':
      return false;
  }
}
