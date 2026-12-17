export type RuntimeErrorCode =
  | 'DIVISION_BY_ZERO'
  | 'NON_FINITE_RESULT'
  | 'TYPE_MISMATCH'
  | 'MISSING_INPUT'
  | 'UNKNOWN_VARIABLE'
  | 'INVALID_CONFIG'
  | 'STEP_LIMIT'
  | 'INTERNAL';

/** Structured runtime error, attributed to the node that raised it where possible. */
export interface RuntimeError {
  readonly code: RuntimeErrorCode;
  readonly message: string;
  readonly nodeId: string | null;
}

/** Thrown inside node implementations; caught by the interpreter and converted to RuntimeError. */
export class RuntimeFault extends Error {
  constructor(
    readonly code: RuntimeErrorCode,
    message: string,
    readonly nodeId: string | null = null,
  ) {
    super(message);
    this.name = 'RuntimeFault';
  }
}

export const fault = (code: RuntimeErrorCode, message: string): never => {
  throw new RuntimeFault(code, message);
};
