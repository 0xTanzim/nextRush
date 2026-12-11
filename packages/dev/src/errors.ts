const NEXTRUSH_ERROR_BRAND = Symbol.for('nextrush.error.v1');

export class DevError extends Error {
  readonly [NEXTRUSH_ERROR_BRAND] = true as const;
  readonly schema = 'nextrush.error.v1' as const;
  readonly code: string;
  readonly status: number;

  constructor(
    code: string,
    message: string,
    options?: { readonly status?: number; readonly cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'DevError';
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

export function describeThrown(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return 'Non-Error value thrown';
}
