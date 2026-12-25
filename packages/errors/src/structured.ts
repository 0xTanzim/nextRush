import type { NEXTRUSH_ERROR_BRAND as NEXTRUSH_ERROR_BRAND_KEY } from '@nextrush/types';

export const NEXTRUSH_ERROR_BRAND: typeof NEXTRUSH_ERROR_BRAND_KEY =
  Symbol.for('nextrush.error.v1') as typeof NEXTRUSH_ERROR_BRAND_KEY;
export const CAUGHT_ERROR_KEY: unique symbol = Symbol.for('nr.caughtError');
export const UNTRACEABLE_TRACE_ID = '00000000000000000000000000000000';

export interface StructuredErrorOptions {
  readonly status?: number;
  readonly cause?: unknown;
}

export interface StructuredErrorJSON {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
}

export class StructuredError extends Error {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly schema = 'nextrush.error.v1' as const;
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'StructuredError';
    this.code = code;
    this.status = options?.status ?? 500;
    Object.defineProperty(this, NEXTRUSH_ERROR_BRAND, { value: true });
  }

  toJSON(): StructuredErrorJSON {
    return {
      schema: this.schema,
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

const UNCONVERTIBLE_THROWN = 'Non-Error value thrown (not convertible to string)';

export function describeThrown(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return String(value);
  } catch {
    return UNCONVERTIBLE_THROWN;
  }
}

export function safeReadString(record: Record<string, unknown>, key: string): string | undefined {
  try {
    const v = record[key];
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function safeReadNumber(record: Record<string, unknown>, key: string): number | undefined {
  try {
    const v = record[key];
    return typeof v === 'number' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value !== 'object' || value === null) {
    return new Error(describeThrown(value), { cause: value });
  }
  const record = value as Record<string, unknown>;
  const message = safeReadString(record, 'message') ?? describeThrown(value);
  const error = new Error(message, { cause: value }) as Error & { status?: number; code?: string };
  const status = safeReadNumber(record, 'status');
  if (status !== undefined) error.status = status;
  const code = safeReadString(record, 'code');
  if (code !== undefined) error.code = code;
  return error;
}
