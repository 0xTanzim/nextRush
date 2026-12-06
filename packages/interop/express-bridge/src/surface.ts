export const PROTO_DENYLIST: ReadonlySet<string | symbol> = Object.freeze(
  new Set<string | symbol>(['__proto__', 'prototype', 'constructor'])
);

export const UNSUPPORTED_REQUEST_API: ReadonlySet<string | symbol> = Object.freeze(
  new Set<string | symbol>([
    'accepts',
    'acceptsCharsets',
    'acceptsEncodings',
    'acceptsLanguages',
    'is',
    'range',
    'param',
    'xhr',
    'app',
  ])
);

export const UNSUPPORTED_RESPONSE_API: ReadonlySet<string | symbol> = Object.freeze(
  new Set<string | symbol>([
    'render',
    'download',
    'sendFile',
    'format',
    'links',
    'location',
    'vary',
  ])
);

export const REQUEST_OVERLAY: ReadonlySet<string | symbol> = Object.freeze(
  new Set<string | symbol>(['method', 'url', 'originalUrl', 'path', 'query', 'params', 'headers', 'body', 'ip', 'protocol', 'secure', 'hostname', 'cookies', 'get'])
);

export const RESPONSE_OVERLAY: ReadonlySet<string | symbol> = Object.freeze(
  new Set<string | symbol>(['status', 'statusCode', 'set', 'setHeader', 'get', 'getHeader', 'removeHeader', 'send', 'json', 'end', 'redirect', 'cookie', 'headersSent', 'locals'])
);

export function isDenylisted(key: string | symbol): boolean {
  return PROTO_DENYLIST.has(key);
}

export function isUnsupportedRequestApi(key: string | symbol): boolean {
  return UNSUPPORTED_REQUEST_API.has(key);
}

export function isUnsupportedResponseApi(key: string | symbol): boolean {
  return UNSUPPORTED_RESPONSE_API.has(key);
}
