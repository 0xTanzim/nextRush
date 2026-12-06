export const DEFAULT_METHODS = 'GET,HEAD,PUT,PATCH,POST,DELETE,QUERY';

export const DEFAULT_ALLOWED_HEADERS: readonly string[] = [
  'Content-Type',
  'Accept',
  'X-Requested-With',
];

export const DEFAULT_OPTIONS_SUCCESS_STATUS = 204;

export const DEFAULT_MAX_AGE = 86400;

export const PREFLIGHT_INDICATORS = {
  method: 'access-control-request-method',
  headers: 'access-control-request-headers',
  privateNetwork: 'access-control-request-private-network',
} as const;

export const CORS_HEADERS = {
  allowOrigin: 'Access-Control-Allow-Origin',
  allowMethods: 'Access-Control-Allow-Methods',
  allowHeaders: 'Access-Control-Allow-Headers',
  allowCredentials: 'Access-Control-Allow-Credentials',
  exposeHeaders: 'Access-Control-Expose-Headers',
  maxAge: 'Access-Control-Max-Age',
  allowPrivateNetwork: 'Access-Control-Allow-Private-Network',
} as const;

export const VARY_HEADER = 'Vary';

export const ORIGIN_HEADER = 'Origin';
