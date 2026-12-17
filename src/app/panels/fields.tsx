import { useState, type KeyboardEvent } from 'react';
import { defaultValueFor, formatValue, type Value, type ValueType } from '../../core';

/** Parse user text as a value of `type`. Empty text means the type's default. */
export function parseValueText(text: string, type: ValueType): { ok: true; value: Value } | { ok: false; error: string } {
  const t = text.trim();
  switch (type) {
    case 'number': {
      if (t === '') return { ok: true, value: defaultValueFor('number') };
      const n = Number(t);
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: `"${text}" is not a finite number` };
    }
    case 'boolean': {
      if (t === '') return { ok: true, value: false };
      if (/^true$/i.test(t)) return { ok: true, value: true };
      if (/^false$/i.test(t)) return { ok: true, value: false };
      return { ok: false, error: 'Boolean must be true or false' };
    }
    case 'string':
      return { ok: true, value: text };
  }
}

export const valueToText = (v: Value | undefined): string => (v === undefined ? '' : formatValue(v));

const blurOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') e.currentTarget.blur();
};

/**
 * Number input that keeps its own draft text. Every keystroke that parses to a
 * finite number is committed; anything else (empty, "-", "1e999") is ignored
 * and flagged until corrected.
 */
export function NumberInput(props: { value: number | undefined; onCommit: (n: number) => void; testId?: string }) {
  const [text, setText] = useState(valueToText(props.value));
  const [seen, setSeen] = useState(props.value);
  if (props.value !== seen) {
    // External change (undo, another editor): adopt it unless the draft already means it.
    setSeen(props.value);
    if (Number(text) !== props.value || text.trim() === '') setText(valueToText(props.value));
  }
  const n = Number(text.trim());
  const invalid = text.trim() === '' || !Number.isFinite(n);
  return (
    <input
      type="text"
      inputMode="decimal"
      className={invalid ? 'invalid' : undefined}
      data-testid={props.testId}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        const v = Number(t.trim());
        if (t.trim() !== '' && Number.isFinite(v)) props.onCommit(v);
      }}
      onBlur={() => {
        if (invalid) setText(valueToText(props.value));
      }}
      onKeyDown={blurOnEnter}
    />
  );
}

/** Text input that commits on blur / Enter and reverts on Escape. */
export function CommitInput(props: {
  value: string;
  onCommit: (text: string) => void;
  testId?: string;
  placeholder?: string;
  className?: string;
}) {
  const [text, setText] = useState(props.value);
  const [seen, setSeen] = useState(props.value);
  if (props.value !== seen) {
    setSeen(props.value);
    setText(props.value);
  }
  return (
    <input
      type="text"
      className={props.className}
      data-testid={props.testId}
      placeholder={props.placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== props.value) props.onCommit(text);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(props.value);
          setSeen(props.value);
        }
      }}
    />
  );
}
