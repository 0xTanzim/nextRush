import {
  NEXTRUSH_ERROR_BRAND,
  StructuredError,
  type StructuredErrorOptions,
} from '@nextrush/errors/structured';
import type {
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
} from '@nextrush/types';

export type TelemetryErrorCode =
  | 'TELEMETRY_ENDPOINT_UNPROTECTED'
  | 'TELEMETRY_UNSAFE_BAGGAGE'
  | 'TELEMETRY_CARDINALITY_SUSPECT_KEY'
  | 'TELEMETRY_INVALID_CONFIG'
  | 'TELEMETRY_ALREADY_SEALED';

export interface TelemetryErrorOptions {
  readonly severity?: 'error' | 'warn';
  readonly retryable?: boolean;
  readonly docs?: string;
  readonly hint?: string;
  readonly cause?: unknown;
}

export interface TelemetryErrorEnvelope {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: TelemetryErrorCode;
  readonly message: string;
  readonly status: number;
  readonly fix: string;
  readonly severity: 'error' | 'warn';
  readonly retryable: boolean;
  readonly docs?: string;
  readonly hint?: string;
}

export class TelemetryConfigError extends Error {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly schema = 'nextrush.error.v1' as const;
  readonly status = 500;
  readonly expose = false;
  readonly code: TelemetryErrorCode;
  readonly fix: string;
  readonly severity: 'error' | 'warn';
  readonly retryable: boolean;
  readonly docs: string | undefined;
  readonly hint: string | undefined;

  constructor(
    code: TelemetryErrorCode,
    message: string,
    fix: string,
    options?: TelemetryErrorOptions,
  ) {
    super(`${code}: ${message}\nFix: ${fix}`, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'TelemetryConfigError';
    this.code = code;
    this.fix = fix;
    this.severity = options?.severity ?? 'error';
    this.retryable = options?.retryable ?? false;
    this.docs = options?.docs;
    this.hint = options?.hint;
  }

  toJSON(): TelemetryErrorEnvelope {
    return {
      schema: this.schema,
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
      fix: this.fix,
      severity: this.severity,
      retryable: this.retryable,
      ...(this.docs !== undefined ? { docs: this.docs } : {}),
      ...(this.hint !== undefined ? { hint: this.hint } : {}),
    };
  }
}

Object.defineProperty(TelemetryConfigError.prototype, NEXTRUSH_ERROR_BRAND, { value: true });

export class TelemetryError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'TelemetryError';
  }
}

export interface TelemetryEndpointErrorOptions {
  readonly fix?: string;
  readonly retryable?: boolean;
  readonly extra?: Readonly<Record<string, unknown>>;
}

export class TelemetryEndpointError extends Error implements NextRushDiagnosticError {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly status: number;
  readonly code: string;
  readonly errorLabel: string;
  readonly expose = true;
  readonly severity = 'error' as const;
  readonly fix?: string;
  readonly retryable?: boolean;
  readonly extra?: Readonly<Record<string, unknown>>;

  constructor(
    status: number,
    code: string,
    errorLabel: string,
    message: string,
    options?: TelemetryEndpointErrorOptions,
  ) {
    super(message);
    this.name = 'TelemetryEndpointError';
    this.status = status;
    this.code = code;
    this.errorLabel = errorLabel;
    this.fix = options?.fix;
    this.retryable = options?.retryable;
    this.extra = options?.extra;
  }

  toJSON(): NextRushErrorEnvelope {
    return {
      schema: 'nextrush.error.v1',
      code: this.code,
      error: this.errorLabel,
      message: this.message,
      status: this.status,
      ...(this.fix !== undefined ? { fix: this.fix, severity: this.severity } : {}),
      ...(this.retryable !== undefined ? { retryable: this.retryable } : {}),
      ...this.extra,
    };
  }
}

Object.defineProperty(TelemetryEndpointError.prototype, NEXTRUSH_ERROR_BRAND, { value: true });

export function isProductionEnvironment(explicitEnvironment?: string): boolean {
  if (explicitEnvironment !== undefined) {
    return explicitEnvironment !== 'development' && explicitEnvironment !== 'test';
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env?.NODE_ENV;
  return env !== 'development' && env !== 'test';
}
