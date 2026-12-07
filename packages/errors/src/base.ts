import { codeForStatus } from './codes';
import { unwrapErrorChain } from './coerce';

export type ErrorSeverity = 'fatal' | 'error' | 'warn' | 'info';

interface HydrateOptions {
  status?: number;
  code?: string;
  details?: Record<string, unknown>;
  requestId?: string;
  traceId?: string;
  timestamp?: string;
  fix?: string;
  hint?: string;
  severity?: ErrorSeverity;
  retryable?: boolean;
  docs?: string;
}

const V8Error = Error as ErrorConstructor & {
  captureStackTrace?: (targetObject: object, constructorOpt?: Function) => void;
};

const MAX_CAUSE_DEPTH = 5;

function serializeCause(cause: unknown, seen: Set<unknown>, depth: number): unknown {
  if (cause === undefined || cause === null || depth >= MAX_CAUSE_DEPTH) return undefined;
  if (typeof cause !== 'object') return { message: String(cause) };
  if (seen.has(cause)) return undefined;
  seen.add(cause);

  const err = cause as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'message', 'code'] as const) {
    if (typeof err[k] === 'string') out[k] = err[k];
  }

  const nested = serializeCause(err.cause, seen, depth + 1);
  if (nested !== undefined) out.cause = nested;

  return out;
}

export class NextRushError extends Error {
  readonly status: number;

  readonly code: string;

  readonly expose: boolean;

  readonly details?: Record<string, unknown>;

  readonly cause?: unknown;

  readonly requestId?: string;

  readonly traceId?: string;

  readonly timestamp?: string;

  readonly fix?: string;

  readonly hint?: string;

  readonly severity?: ErrorSeverity;

  readonly retryable?: boolean;

  readonly docs?: string;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      expose?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
      requestId?: string;
      traceId?: string;
      timestamp?: string;
      fix?: string;
      hint?: string;
      severity?: ErrorSeverity;
      retryable?: boolean;
      docs?: string;
    } = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = this.constructor.name;
    this.status = options.status ?? 500;
    this.code = options.code ?? 'INTERNAL_ERROR';
    this.expose = options.expose ?? this.status < 500;
    this.details = options.details ? Object.freeze({ ...options.details }) : undefined;
    this.cause = options.cause;
    this.requestId = options.requestId;
    this.traceId = options.traceId;
    this.timestamp = options.timestamp;
    this.fix = options.fix;
    this.hint = options.hint;
    this.severity = options.severity;
    this.retryable = options.retryable;
    this.docs = options.docs;

    if (V8Error.captureStackTrace && !(this.expose && this.status < 500)) {
      V8Error.captureStackTrace(this, this.constructor);
    }
  }

  toJSON(): Record<string, unknown> {
    const json: Record<string, unknown> = {
      schema: 'nextrush.error.v1',
      error: this.name,
      message: this.expose ? this.message : 'Internal Server Error',
      code: this.code,
      status: this.status,
    };

    if (this.expose) {
      if (this.details) json.details = this.details;
      if (this.fix !== undefined) json.fix = this.fix;
      if (this.hint !== undefined) json.hint = this.hint;
      if (this.docs !== undefined) json.docs = this.docs;
      if (this.cause !== undefined) {
        const serialized = serializeCause(this.cause, new Set(), 0);
        if (serialized !== undefined) {
          json.cause = serialized;
        }
        const causeChain = unwrapErrorChain(this.cause);
        if (causeChain.length > 0) {
          json.causeChain = causeChain;
        }
      }
    }

    if (this.severity !== undefined) json.severity = this.severity;
    if (this.retryable !== undefined) json.retryable = this.retryable;

    for (const k of ['requestId', 'traceId', 'timestamp'] as const) {
      if (this[k] !== undefined) json[k] = this[k];
    }

    return json;
  }

  static fromJSON(json: Record<string, unknown>): NextRushError {
    return NextRushError.hydrate(json, (message, options) => new NextRushError(message, options));
  }

  protected static hydrate<T extends NextRushError>(
    json: Record<string, unknown>,
    build: (message: string, options: HydrateOptions) => T
  ): T {
    const s = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    const status = typeof json.status === 'number' ? json.status : 500;
    const sev = json.severity;
    const severity =
      sev === 'fatal' || sev === 'error' || sev === 'warn' || sev === 'info' ? sev : undefined;
    return build(s(json.message) ?? getHttpStatusMessage(status), {
      status,
      code: s(json.code),
      details:
        json.details !== null && typeof json.details === 'object'
          ? (json.details as Record<string, unknown>)
          : undefined,
      requestId: s(json.requestId),
      traceId: s(json.traceId),
      timestamp: s(json.timestamp),
      fix: s(json.fix),
      hint: s(json.hint),
      severity,
      retryable: typeof json.retryable === 'boolean' ? json.retryable : undefined,
      docs: s(json.docs),
    });
  }

  toResponse(): { status: number; body: Record<string, unknown> } {
    return {
      status: this.status,
      body: this.toJSON(),
    };
  }
}

const HTTP_STATUS_MESSAGES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  414: 'URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a Teapot",
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  510: 'Not Extended',
  511: 'Network Authentication Required',
};

export function getHttpStatusMessage(status: number): string {
  return HTTP_STATUS_MESSAGES[status] ?? `HTTP Error ${status}`;
}

export class HttpError extends NextRushError {
  constructor(
    status: number,
    message?: string,
    options: {
      code?: string;
      expose?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
      requestId?: string;
      traceId?: string;
      timestamp?: string;
      fix?: string;
      hint?: string;
      severity?: ErrorSeverity;
      retryable?: boolean;
      docs?: string;
    } = {}
  ) {
    super(message ?? getHttpStatusMessage(status), {
      status,
      code: options.code ?? codeForStatus(status),
      expose: options.expose ?? status < 500,
      details: options.details,
      cause: options.cause,
      requestId: options.requestId,
      traceId: options.traceId,
      timestamp: options.timestamp,
      fix: options.fix,
      hint: options.hint,
      severity: options.severity,
      retryable: options.retryable,
      docs: options.docs,
    });
  }

  static override fromJSON(json: Record<string, unknown>): HttpError {
    return NextRushError.hydrate(
      json,
      (message, options) => new HttpError(options.status ?? 500, message, options)
    );
  }
}
