/**
 * Structured diagnostics produced by graph analysis.
 *
 * A diagnostic names its code, severity, a primary location, any related
 * locations (each with a short label), and the parameters its message is
 * rendered from. `message` is always `renderMessage(code, params)`.
 *
 * `nodeId` / `edgeId` are derived convenience fields kept for existing
 * consumers (UI selection, tests). They are derived from the primary location
 * (node → nodeId, port → nodeId, edge → edgeId); a diagnostic that concerns a
 * single edge but is anchored on a port (UNKNOWN_PORT, TYPE_MISMATCH) also
 * carries that edge's id via `edgeId`.
 */
import { renderMessage, type DiagnosticCode, type DiagnosticParams } from './messages';

export type { DiagnosticCode, DiagnosticParams } from './messages';

export type Severity = 'error' | 'warning';

export type Location =
  | { readonly kind: 'graph' }
  | { readonly kind: 'node'; readonly nodeId: string }
  | { readonly kind: 'edge'; readonly edgeId: string }
  | { readonly kind: 'port'; readonly nodeId: string; readonly port: string; readonly direction: 'in' | 'out' }
  | { readonly kind: 'variable'; readonly name: string };

export interface RelatedLocation {
  readonly location: Location;
  readonly label: string;
}

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  readonly primary: Location;
  readonly related: readonly RelatedLocation[];
  readonly params: DiagnosticParams;
  readonly message: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- location constructors
export const graphLoc = (): Location => GRAPH;
export const nodeLoc = (nodeId: string): Location => ({ kind: 'node', nodeId });
export const edgeLoc = (edgeId: string): Location => ({ kind: 'edge', edgeId });
export const portLoc = (nodeId: string, port: string, direction: 'in' | 'out'): Location => ({
  kind: 'port',
  nodeId,
  port,
  direction,
});
export const variableLoc = (name: string): Location => ({ kind: 'variable', name });
const GRAPH: Location = { kind: 'graph' };

export interface DiagnosticInit {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  readonly params: DiagnosticParams;
  readonly primary: Location;
  readonly related?: readonly RelatedLocation[];
  /** The single edge the diagnostic concerns when the primary location is not that edge. */
  readonly edgeId?: string;
}

const NO_RELATED: readonly RelatedLocation[] = [];

export function createDiagnostic(init: DiagnosticInit): Diagnostic {
  const { code, severity, params, primary } = init;
  const d: {
    -readonly [K in keyof Diagnostic]: Diagnostic[K];
  } = {
    code,
    severity,
    primary,
    related: init.related ?? NO_RELATED,
    params,
    message: renderMessage(code, params),
  };
  // Keys are only present when set, matching the historical object shape.
  const edgeId = primary.kind === 'edge' ? primary.edgeId : init.edgeId;
  if (edgeId !== undefined) d.edgeId = edgeId;
  if (primary.kind === 'node' || primary.kind === 'port') d.nodeId = primary.nodeId;
  return d;
}
