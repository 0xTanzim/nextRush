export interface ErrorCatalogEntry {
  readonly code: string;
  readonly status: number;
  readonly title: string;
  readonly fix: string;
  readonly docs: string;
}

const DOCS_BASE = 'https://nextrush.dev/docs/errors';

function entry(code: string, status: number, title: string, fix: string): ErrorCatalogEntry {
  return Object.freeze({ code, status, title, fix, docs: `${DOCS_BASE}/${code}` });
}

const ENTRIES: readonly ErrorCatalogEntry[] = [
  entry('BAD_REQUEST', 400, 'Bad Request', 'Send a syntactically valid request; check the body, query, and headers against the route schema.'),
  entry('VALIDATION_ERROR', 400, 'Validation Failed', 'Fix each field listed in details.issues so it matches the declared schema.'),
  entry('UNAUTHORIZED', 401, 'Unauthorized', 'Send valid credentials, such as a fresh Authorization Bearer token.'),
  entry('PAYMENT_REQUIRED', 402, 'Payment Required', 'Resolve the billing requirement on the account before retrying.'),
  entry('FORBIDDEN', 403, 'Forbidden', 'Use an identity that holds the permission this route requires; do not retry unchanged.'),
  entry('NOT_FOUND', 404, 'Not Found', 'Verify the method and path against the route table; check for a missing prefix or parameter.'),
  entry('METHOD_NOT_ALLOWED', 405, 'Method Not Allowed', 'Use one of the methods listed in the Allow header for this path.'),
  entry('NOT_ACCEPTABLE', 406, 'Not Acceptable', 'Request a representation the server can produce, as declared by the Accept header.'),
  entry('PROXY_AUTH_REQUIRED', 407, 'Proxy Authentication Required', 'Authenticate with the intermediate proxy before reaching the origin.'),
  entry('REQUEST_TIMEOUT', 408, 'Request Timeout', 'Send the full request body promptly, or raise the client timeout.'),
  entry('CONFLICT', 409, 'Conflict', 'Re-read the current resource state and resolve the conflicting change before retrying.'),
  entry('GONE', 410, 'Gone', 'The resource was removed permanently; stop retrying and use the replacement resource if one exists.'),
  entry('LENGTH_REQUIRED', 411, 'Length Required', 'Send a Content-Length header with the request body.'),
  entry('PRECONDITION_FAILED', 412, 'Precondition Failed', 'Re-fetch the resource and retry with its current ETag or validator.'),
  entry('PAYLOAD_TOO_LARGE', 413, 'Payload Too Large', 'Reduce the request body below the route limit, or upload in smaller chunks.'),
  entry('URI_TOO_LONG', 414, 'URI Too Long', 'Shorten the URL, moving bulky query parameters into the request body.'),
  entry('UNSUPPORTED_MEDIA_TYPE', 415, 'Unsupported Media Type', 'Send a Content-Type the route accepts, such as application/json.'),
  entry('RANGE_NOT_SATISFIABLE', 416, 'Range Not Satisfiable', 'Request a byte range within the current resource length.'),
  entry('EXPECTATION_FAILED', 417, 'Expectation Failed', 'Remove the Expect header or use a value the server supports.'),
  entry('IM_A_TEAPOT', 418, "I'm a Teapot", 'This is a protocol-level signal; check the client is talking to the intended service.'),
  entry('UNPROCESSABLE_ENTITY', 422, 'Unprocessable Entity', 'The payload is well-formed but semantically invalid; correct the values named in the response.'),
  entry('LOCKED', 423, 'Locked', 'Wait for the resource lock to be released, then retry.'),
  entry('FAILED_DEPENDENCY', 424, 'Failed Dependency', 'Fix the earlier failed operation this request depends on, then retry.'),
  entry('TOO_EARLY', 425, 'Too Early', 'Retry once the server is ready to process replayed requests.'),
  entry('UPGRADE_REQUIRED', 426, 'Upgrade Required', 'Switch to the protocol named in the Upgrade header.'),
  entry('PRECONDITION_REQUIRED', 428, 'Precondition Required', 'Send a conditional header such as If-Match to prevent lost updates.'),
  entry('TOO_MANY_REQUESTS', 429, 'Too Many Requests', 'Back off for the duration in Retry-After before sending another request.'),
  entry('REQUEST_HEADER_FIELDS_TOO_LARGE', 431, 'Request Header Fields Too Large', 'Reduce header size, for example by trimming cookies or tokens.'),
  entry('UNAVAILABLE_FOR_LEGAL_REASONS', 451, 'Unavailable For Legal Reasons', 'The resource is blocked by a legal requirement; there is no client-side fix.'),
  entry('INTERNAL_SERVER_ERROR', 500, 'Internal Server Error', 'Find the server log entry by traceId; the response intentionally hides internals in production.'),
  entry('INTERNAL_ERROR', 500, 'Internal Server Error', 'Find the server log entry by traceId; the response intentionally hides internals in production.'),
  entry('NOT_IMPLEMENTED', 501, 'Not Implemented', 'The server does not support this capability; use a supported alternative.'),
  entry('BAD_GATEWAY', 502, 'Bad Gateway', 'The upstream returned an invalid response; check the upstream service health and logs.'),
  entry('SERVICE_UNAVAILABLE', 503, 'Service Unavailable', 'The service is temporarily unavailable; retry with backoff after the Retry-After delay.'),
  entry('GATEWAY_TIMEOUT', 504, 'Gateway Timeout', 'The upstream did not respond in time; check upstream latency and timeout settings.'),
  entry('HTTP_VERSION_NOT_SUPPORTED', 505, 'HTTP Version Not Supported', 'Use an HTTP version the server supports.'),
  entry('VARIANT_ALSO_NEGOTIATES', 506, 'Variant Also Negotiates', 'Server-side content negotiation is misconfigured; report to the service operator.'),
  entry('INSUFFICIENT_STORAGE', 507, 'Insufficient Storage', 'The server is out of storage; free space or report to the service operator.'),
  entry('LOOP_DETECTED', 508, 'Loop Detected', 'Remove the circular internal forwarding or proxy configuration.'),
  entry('NOT_EXTENDED', 510, 'Not Extended', 'Add the policy extensions the server requires to the request.'),
  entry('NETWORK_AUTH_REQUIRED', 511, 'Network Authentication Required', 'Authenticate with the network gateway before reaching the service.'),
];

export const ERROR_CATALOG: Readonly<Record<string, ErrorCatalogEntry>> = Object.freeze(
  Object.fromEntries(ENTRIES.map((item) => [item.code, item]))
);

export function getErrorCatalogEntry(code: string): ErrorCatalogEntry | undefined {
  return Object.hasOwn(ERROR_CATALOG, code) ? ERROR_CATALOG[code] : undefined;
}
