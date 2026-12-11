const ERROR_BRAND = Symbol.for('nextrush.error.v1');

export class RateLimitConfigError extends Error {
  readonly code: string;
  readonly status: number;
  readonly [ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'RateLimitConfigError';
    this.code = code;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}
