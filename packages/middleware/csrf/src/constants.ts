export const DEFAULT_COOKIE_NAME = '__Host-csrf';

export const DEFAULT_TOKEN_SIZE = 32;

export const DEFAULT_IGNORED_METHODS = ['GET', 'HEAD', 'OPTIONS', 'TRACE', 'QUERY'] as const;

export const TOKEN_SEPARATOR = '.';

export const CSRF_HEADER = 'x-csrf-token';

export const XSRF_HEADER = 'x-xsrf-token';

export const CSRF_FIELD = '_csrf';


export const HMAC_ALGORITHM = 'HMAC';

export const HASH_ALGORITHM = 'SHA-256';


export const ERRORS = {
  MISSING_SECRET:
    'CSRF secret is required. Provide a cryptographically random string of at least 32 characters.',
  MISSING_TOKEN: 'CSRF token missing from request.',
  MISSING_COOKIE: 'CSRF cookie not found.',
  INVALID_TOKEN: 'CSRF token validation failed.',
  TOKEN_MISMATCH: 'CSRF token does not match cookie.',
  ORIGIN_MISMATCH: 'Request origin does not match allowed origins.',
  CROSS_SITE: 'Cross-site request blocked by CSRF protection.',
  SECRET_TOO_SHORT: 'CSRF secret must be at least 32 characters.',
  MISSING_SESSION_DECISION:
    'csrf() requires either a getSessionIdentifier function or an explicit ' +
    "sessionBinding: 'none' acknowledgement. Provide getSessionIdentifier to bind " +
    "tokens to sessions, or sessionBinding: 'none' to opt into the weaker unbound " +
    'double-submit mode intentionally.',
  INVALID_SESSION_BINDING: "sessionBinding must be 'none' when provided.",
  MISSING_ALLOWED_ORIGINS:
    'csrf() has origin checking active (originCheck is true by default) but no ' +
    'allowedOrigins were configured. Origin validation never falls back to the ' +
    'Host header, so allowedOrigins is required whenever origin checking runs. ' +
    'Provide allowedOrigins, or set originCheck: false to disable origin checking.',
  INVALID_MAX_AGE:
    'cookie.maxAge must be a non-negative, finite integer (seconds). Received: ',
} as const;
