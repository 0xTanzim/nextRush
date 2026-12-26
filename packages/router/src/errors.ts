import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import type {
  ErrorSeverity,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
} from '@nextrush/types';

export interface RouterErrorOptions {
  readonly code: string;
  readonly status?: number;
  readonly expose?: boolean;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
}

export function buildRouterErrorEnvelope(
  err: Error & Partial<NextRushDiagnosticError>
): NextRushErrorEnvelope {
  return {
    schema: 'nextrush.error.v1',
    error: err.name || 'RouterError',
    code: err.code ?? 'NR_RTR_ERROR',
    message: err.message,
    status: err.status ?? 500,
    ...(err.fix !== undefined ? { fix: err.fix } : {}),
    ...(err.hint !== undefined ? { hint: err.hint } : {}),
    ...(err.docs !== undefined ? { docs: err.docs } : {}),
    ...(err.severity !== undefined ? { severity: err.severity } : {}),
    ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
    ...(err.details !== undefined ? { details: err.details } : {}),
  };
}

function defHidden(target: object, key: PropertyKey, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: false, configurable: true });
}

function stampRouterDiagnostic<T extends Error>(
  err: T,
  options: RouterErrorOptions
): T & NextRushDiagnosticError {
  defHidden(err, NEXTRUSH_ERROR_BRAND, true);
  defHidden(err, 'code', options.code);
  defHidden(err, 'status', options.status ?? 500);
  defHidden(err, 'expose', options.expose ?? false);
  defHidden(err, 'severity', options.severity ?? 'error');
  defHidden(err, 'retryable', options.retryable ?? false);
  if (options.fix !== undefined) defHidden(err, 'fix', options.fix);
  if (options.hint !== undefined) defHidden(err, 'hint', options.hint);
  if (options.docs !== undefined) defHidden(err, 'docs', options.docs);
  if (options.details !== undefined) defHidden(err, 'details', options.details);
  defHidden(err, 'toJSON', function toJSON(this: Error & Partial<NextRushDiagnosticError>) {
    return buildRouterErrorEnvelope(this);
  });
  return err as T & NextRushDiagnosticError;
}

export class RouterError extends Error implements NextRushDiagnosticError {
  readonly [NEXTRUSH_ERROR_BRAND] = true as const;
  readonly code: string;
  readonly status: number;
  readonly expose: boolean;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity: ErrorSeverity;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(message: string, options: RouterErrorOptions) {
    super(message);
    this.name = 'RouterError';
    this.code = options.code;
    this.status = options.status ?? 500;
    this.expose = options.expose ?? false;
    this.fix = options.fix;
    this.hint = options.hint;
    this.docs = options.docs;
    this.severity = options.severity ?? 'error';
    this.retryable = options.retryable ?? false;
    this.details = options.details;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  toJSON(): NextRushErrorEnvelope {
    return buildRouterErrorEnvelope(this);
  }
}

export function createRouterTypeError(
  message: string,
  options: RouterErrorOptions
): TypeError & NextRushDiagnosticError {
  return stampRouterDiagnostic(new TypeError(message), options);
}
