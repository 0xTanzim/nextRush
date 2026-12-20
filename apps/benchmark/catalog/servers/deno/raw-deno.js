import { LISTEN_HOST, MAX_BODY_BYTES } from '../../constants.js';
import {
  ERROR_BODY,
  ERROR_MESSAGE,
  HELLO_WORLD,
  JSON_USER,
  LARGE_JSON,
  MIDDLEWARE_BODY,
  MIDDLEWARE_HEADERS,
  REALISTIC_MW_HEADERS,
  headersResponse,
  mwHeaderValue,
  postUserResponse,
  realisticApiResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const PORT = parseInt(Deno.env.get('PORT') || '8080', 10);
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function jsonResponse(data, status = 200, extraHeaders = null) {
  const headers = extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS;
  return new Response(JSON.stringify(data), { status, headers });
}

const server = Deno.serve({ port: PORT, hostname: LISTEN_HOST }, async (req) => {
  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === 'GET') {
    if (path === '/') return jsonResponse(HELLO_WORLD);
    if (path === '/json') return jsonResponse(JSON_USER);
    if (path === '/large-json') return jsonResponse(LARGE_JSON);
    if (path === '/headers') {
      return jsonResponse(headersResponse(req.headers.get('x-request-id') ?? undefined, req.headers.get('user-agent') ?? undefined));
    }
    if (path === '/search') {
      return jsonResponse(searchResponse(url.searchParams.get('q') ?? undefined, url.searchParams.get('limit') ?? undefined));
    }
    if (path === '/middleware') {
      const headers = {};
      for (const h of MIDDLEWARE_HEADERS) headers[h.name] = mwHeaderValue(h);
      return jsonResponse(MIDDLEWARE_BODY, 200, headers);
    }
    if (path === '/error') {
      try {
        throw new Error(ERROR_MESSAGE);
      } catch {
        return jsonResponse(ERROR_BODY, 500);
      }
    }
    if (path.startsWith('/users/') && path.indexOf('/', 7) === -1) {
      return jsonResponse(userById(path.slice(7)));
    }
    if (path.startsWith('/api/v1/tenants/')) {
      const parts = path.split('/');
      if (parts.length === 7 && parts[5] === 'orders') {
        const headers = {};
        for (const h of REALISTIC_MW_HEADERS) headers[h.name] = mwHeaderValue(h);
        return jsonResponse(
          realisticApiResponse(
            parts[4],
            parts[6],
            url.searchParams.get('include') ?? undefined,
            url.searchParams.get('currency') ?? undefined,
            Boolean(req.headers.get('authorization')),
            req.headers.get('x-request-id') ?? undefined
          ),
          200,
          headers
        );
      }
    }
  }

  if (req.method === 'POST' && path === '/users') {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return jsonResponse({ error: 'Payload Too Large' }, 413);
    try {
      return jsonResponse(postUserResponse(JSON.parse(text)));
    } catch {
      return jsonResponse({ error: 'Invalid JSON' }, 400);
    }
  }

  return jsonResponse({ error: 'Not Found' }, 404);
});

Deno.addSignalListener('SIGTERM', async () => {
  await server.shutdown();
  Deno.exit(0);
});
