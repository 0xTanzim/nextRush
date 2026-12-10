import { NEXTRUSH_ERROR_BRAND } from '@nextrush/types';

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
  readonly code: TelemetryErrorCode;
  readonly message: string;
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
      code: this.code,
      message: this.message,
      fix: this.fix,
      severity: this.severity,
      retryable: this.retryable,
      ...(this.docs !== undefined ? { docs: this.docs } : {}),
      ...(this.hint !== undefined ? { hint: this.hint } : {}),
    };
  }
}

Object.defineProperty(TelemetryConfigError.prototype, NEXTRUSH_ERROR_BRAND, { value: true });

export class TelemetryError extends Error {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly schema = 'nextrush.error.v1' as const;
  readonly code: string;
  readonly status: number;

  constructor(
    code: string,
    message: string,
    options?: { readonly status?: number; readonly cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'TelemetryError';
    this.code = code;
    this.status = options?.status ?? 500;
  }

  toJSON(): {
    readonly schema: 'nextrush.error.v1';
    readonly code: string;
    readonly message: string;
    readonly status: number;
  } {
    return {
      schema: this.schema,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

Object.defineProperty(TelemetryError.prototype, NEXTRUSH_ERROR_BRAND, { value: true });

export function isProductionEnvironment(explicitEnvironment?: string): boolean {
  if (explicitEnvironment !== undefined) {
    return explicitEnvironment !== 'development' && explicitEnvironment !== 'test';
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env?.NODE_ENV;
  return env !== 'development' && env !== 'test';
}
