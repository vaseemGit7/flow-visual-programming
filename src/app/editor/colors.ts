import type { NodeCategory, PortType } from '../../core';

export const PORT_COLORS: Record<PortType, string> = {
  exec: '#e4e7ec',
  number: '#5aa9ff',
  string: '#f0a35e',
  boolean: '#e3667c',
  any: '#9aa3b2',
};

export const CATEGORY_COLORS: Record<NodeCategory, string> = {
  Flow: '#3b4660',
  Values: '#2f4d3a',
  Math: '#45395c',
  Logic: '#58432c',
  Variables: '#28494f',
  Output: '#523436',
};

export const UNKNOWN_CATEGORY_COLOR = '#5a2a2a';
