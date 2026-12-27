import type { BodyParserErrorCode } from './types.js';

export class BodyParserError extends Error {
  public readonly status: number;

  public readonly code: BodyParserErrorCode;

  public readonly expose: boolean;

  constructor(message: string, status: number, code: BodyParserErrorCode, cause?: unknown) {
    const expose = status < 500;
    if (expose) {
      const prevLimit = Error.stackTraceLimit;
      Error.stackTraceLimit = 0;
      try {
        super(message, cause === undefined ? undefined : { cause });
      } finally {
        Error.stackTraceLimit = prevLimit;
      }
    } else {
      super(message, cause === undefined ? undefined : { cause });
    }
    this.name = 'BodyParserError';
    this.status = status;
    this.code = code;
    this.expose = expose;
  }

  toJSON(): {
    schema: 'nextrush.error.v1';
    error: BodyParserErrorCode;
    name: string;
    message: string;
    status: number;
    code: BodyParserErrorCode;
  } {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
    };
  }
}

export const Errors = {
  entityTooLarge(received: number, limit: number): BodyParserError {
    return new BodyParserError(
      `Request body too large (${String(received)} bytes exceeds ${String(limit)} byte limit)`,
      413,
      'ENTITY_TOO_LARGE'
    );
  },

  entityTooLargeStreaming(limit: number): BodyParserError {
    return new BodyParserError(
      `Request body too large (exceeds ${String(limit)} byte limit)`,
      413,
      'ENTITY_TOO_LARGE'
    );
  },

  invalidJson(parseError: string): BodyParserError {
    return new BodyParserError('Invalid JSON', 400, 'INVALID_JSON', parseError);
  },

  strictModeViolation(): BodyParserError {
    return new BodyParserError(
      'Request body must be a JSON object or array in strict mode',
      400,
      'STRICT_MODE_VIOLATION'
    );
  },

  invalidUrlEncoded(parseError: string): BodyParserError {
    return new BodyParserError(
      'Invalid URL-encoded body',
      400,
      'INVALID_URLENCODED',
      parseError
    );
  },

  tooManyParameters(count: number, limit: number): BodyParserError {
    return new BodyParserError(
      `Too many parameters (${String(count)} exceeds ${String(limit)} limit)`,
      413,
      'TOO_MANY_PARAMETERS'
    );
  },

  depthExceeded(depth: number, maxDepth: number): BodyParserError {
    return new BodyParserError(
      `Nesting depth exceeded (${String(depth)} exceeds ${String(maxDepth)} limit)`,
      400,
      'DEPTH_EXCEEDED'
    );
  },

  invalidParameter(name: string): BodyParserError {
    return new BodyParserError(`Invalid parameter name: "${name}"`, 400, 'INVALID_PARAMETER');
  },

  bodyReadError(originalError: string): BodyParserError {
    return new BodyParserError('Error reading request body', 400, 'BODY_READ_ERROR', originalError);
  },

  requestClosed(): BodyParserError {
    return new BodyParserError(
      'Request connection closed before body was fully received',
      400,
      'REQUEST_CLOSED'
    );
  },

  requestAborted(): BodyParserError {
    return new BodyParserError('Request aborted by client', 400, 'REQUEST_ABORTED');
  },

  unsupportedCharset(charset: string): BodyParserError {
    return new BodyParserError(`Unsupported charset: "${charset}"`, 415, 'UNSUPPORTED_CHARSET');
  },

  jsonDepthExceeded(depth: number, maxDepth: number): BodyParserError {
    return new BodyParserError(
      `JSON nesting depth exceeded (${String(depth)} exceeds ${String(maxDepth)} limit)`,
      400,
      'JSON_DEPTH_EXCEEDED'
    );
  },

  bodyNotRead(): BodyParserError {
    return new BodyParserError(
      'Request body has not been read. With bodyParser({ lazy: true }) call ' +
        '`await ctx.readBody()` before reading `ctx.body`.',
      500,
      'BODY_NOT_READ'
    );
  },

  unsupportedContentType(contentType: string, hint?: string): BodyParserError {
    const message = hint
      ? `Unsupported content type: "${contentType}". ${hint}`
      : `Unsupported content type: "${contentType}"`;
    return new BodyParserError(message, 415, 'UNSUPPORTED_CONTENT_TYPE');
  },

  unsupportedContentEncoding(encoding: string): BodyParserError {
    return new BodyParserError(
      `Unsupported content encoding: "${encoding}". Only "identity" is supported for request bodies.`,
      415,
      'UNSUPPORTED_CONTENT_ENCODING'
    );
  },
} as const;
