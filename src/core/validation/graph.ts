/**
 * Whole-graph semantic validation. Implemented as named analysis passes in
 * `../analysis`; this module keeps the historical import path and names.
 */
export type { Diagnostic, DiagnosticCode, ValidationResult } from '../analysis/diagnostics';
export { validateGraph } from '../analysis/validate';
