export const DEFAULT_HEADER = 'X-Request-Id';

export const CORRELATION_HEADER = 'X-Correlation-Id';

export const TRACE_HEADER = 'X-Trace-Id';

export const DEFAULT_STATE_KEY = 'requestId';

export const CORRELATION_STATE_KEY = 'correlationId';

export const TRACE_STATE_KEY = 'traceId';

export const DEFAULT_MAX_LENGTH = 128;

export const MIN_ID_LENGTH = 1;

// Uses global crypto.randomUUID() rather than node:crypto to remain edge-runtime portable.
export const defaultGenerator = (): string => crypto.randomUUID();
