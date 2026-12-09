export const HELLO_WORLD = Object.freeze({ message: 'Hello World' });

export const JSON_USER = Object.freeze({
  id: 1,
  name: 'John Doe',
  email: 'john@example.com',
  role: 'developer',
  active: true,
});

export const LARGE_JSON = Object.freeze(
  Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    name: `User ${i + 1}`,
    email: `user${i + 1}@example.com`,
    role: i % 2 === 0 ? 'developer' : 'designer',
    active: i % 3 !== 0,
  }))
);

export const MIDDLEWARE_BODY = Object.freeze({ middleware: true, layers: 5 });

export function userById(id) {
  return { id, name: `User ${id}`, email: `user${id}@example.com` };
}

export function searchResponse(q, rawLimit) {
  const limit = Math.min(parseInt(rawLimit ?? '10', 10) || 0, 10);
  return {
    query: q ?? '',
    limit,
    results: Array.from({ length: limit }, (_, i) => ({
      id: i + 1,
      title: `Result ${i + 1} for "${q ?? ''}"`,
    })),
  };
}

export function headersResponse(requestId, userAgent) {
  return { requestId: requestId ?? '', userAgent: userAgent ?? '' };
}

export function realisticApiResponse(tenantId, orderId, include, currency, hasAuth, requestId) {
  return {
    tenantId,
    orderId,
    currency: currency ?? 'USD',
    include: include ?? 'summary',
    authenticated: Boolean(hasAuth),
    requestId: requestId ?? '',
    totalCents: 14900,
    items: [
      { sku: 'NR-PRO-01', qty: 2, unitCents: 4950 },
      { sku: 'NR-EDGE-02', qty: 1, unitCents: 5000 },
    ],
  };
}

export const REALISTIC_MW_HEADERS = Object.freeze([
  Object.freeze({ name: 'X-Tenant-Checked', value: 'true' }),
  Object.freeze({ name: 'X-Api-Version', value: 'v1' }),
]);

export function postUserResponse(data) {
  return {
    success: true,
    user: {
      id: Math.floor(Math.random() * 10000),
      ...data,
      createdAt: new Date().toISOString(),
    },
  };
}

export const MIDDLEWARE_HEADERS = Object.freeze([
  Object.freeze({ name: 'X-Request-Id', value: '12345' }),
  Object.freeze({ name: 'X-Timestamp', value: null }),
  Object.freeze({ name: 'X-Framework', value: 'bench' }),
  Object.freeze({ name: 'X-Version', value: '1.0' }),
  Object.freeze({ name: 'X-Processed', value: 'true' }),
]);

export function mwHeaderValue(header) {
  return header.value === null ? Date.now().toString() : header.value;
}

export const ERROR_BODY = Object.freeze({ error: 'Internal Server Error' });

export const ERROR_MESSAGE = 'Benchmark error';
