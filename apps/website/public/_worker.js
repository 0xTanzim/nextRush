/**
 * Cloudflare Pages _worker.js — Markdown content negotiation.
 *
 * When request includes `Accept: text/markdown`, rewrites HTML paths to
 * pre-generated markdown equivalents. Passes all other requests through to
 * the static ASSETS binding.
 *
 * Homepage  → /                → /api/mdx/index.md
 * Docs      → /docs/*          → /api/mdx/*.md
 * Blog      → /blog/*          → /api/blog/*.md
 * Skills    → /skills/*        → /api/skills/*.md
 */

const ROUTE_MAP = [
  { prefix: '/docs/',   replace: '/api/mdx/',    stripIndex: '/docs' },
  { prefix: '/blog/',   replace: '/api/blog/',    stripIndex: '/blog' },
  { prefix: '/skills/', replace: '/api/skills/',  stripIndex: '/skills' },
];

function toMarkdownPath(pathname) {
  const normalized = pathname.endsWith('/') && pathname !== '/'
    ? pathname.slice(0, -1)
    : pathname;

  if (normalized === '/') {
    return '/api/mdx/index.md';
  }

  for (const route of ROUTE_MAP) {
    if (normalized === route.stripIndex) {
      return `${route.replace}index.md`;
    }
    if (normalized.startsWith(route.prefix)) {
      const rest = normalized.slice(route.prefix.length);
      if (!rest) return `${route.replace}index.md`;
      return rest.endsWith('.md')
        ? `${route.replace}${rest}`
        : `${route.replace}${rest}.md`;
    }
  }

  return null;
}

function isDirectMarkdownSuffix(pathname) {
  if (!pathname.endsWith('.md')) return false;
  return ROUTE_MAP.some((route) => pathname.startsWith(route.prefix));
}

function isNegotiableHtmlPath(pathname) {
  if (pathname === '/') return true;
  if (pathname.endsWith('.md')) return false;
  return ROUTE_MAP.some(
    (route) => pathname === route.stripIndex || pathname.startsWith(route.prefix),
  );
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization',
};

const CONTENT_SIGNAL = 'ai-train=yes, search=yes, ai-input=yes';

function withNegotiationHeaders(response, pathname) {
  if (!isNegotiableHtmlPath(pathname)) return response;
  const headers = new Headers(response.headers);
  const existingVary = headers.get('Vary') || '';
  if (!existingVary.toLowerCase().includes('accept')) {
    headers.set('Vary', existingVary ? `${existingVary}, Accept` : 'Accept');
  }
  if (!headers.has('Content-Signal')) {
    headers.set('Content-Signal', CONTENT_SIGNAL);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// MIME types for static assets — Cloudflare CDN may cache with wrong type
const MIME_MAP = {
  '.js':    'application/javascript',
  '.mjs':   'application/javascript',
  '.css':   'text/css',
  '.json':  'application/json',
  '.md':    'text/markdown; charset=utf-8',
  '.wasm':  'application/wasm',
  '.svg':   'image/svg+xml',
  '.png':   'image/png',
  '.ico':   'image/x-icon',
  '.woff':  'font/woff',
  '.woff2': 'font/woff2',
  '.ttf':   'font/ttf',
  '.otf':   'font/otf',
  '.eot':   'application/vnd.ms-fontobject',
};

function fixMimeType(response, pathname) {
  for (const [ext, mime] of Object.entries(MIME_MAP)) {
    if (!pathname.endsWith(ext)) continue;
    const ct = response.headers.get('Content-Type') || '';
    if (ct === mime || ct.startsWith(mime + ';')) return response;
    // Wrong (or missing) Content-Type — fix it
    const headers = new Headers(response.headers);
    headers.set('Content-Type', mime);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  return response;
}

function estimateTokens(text) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.ceil(words * 1.3);
}

// Static responses served directly to bypass asset cache issues
const AUTH_MD_CONTENT = `# auth.md — Agent Registration for NextRush Documentation

This service supports **agentic registration**: discover → register → access. It is a public documentation site with no authentication required. Follow the steps in order; do not skip ahead.

## Step 1 — Discover

Fetch the OAuth Protected Resource Metadata:

\`\`\`http
GET /.well-known/oauth-protected-resource HTTP/1.1
Host: nextrush.dev
\`\`\`

Response:

\`\`\`json
{
  "resource": "https://nextrush.dev",
  "authorization_servers": ["https://nextrush.dev"],
  "scopes_supported": ["read:docs", "read:blog", "read:skills", "read:catalog"],
  "bearer_methods_supported": ["header"],
  "resource_documentation": "https://nextrush.dev/auth.md"
}
\`\`\`

## Step 2 — Fetch the Authorization Server Metadata

\`\`\`http
GET /.well-known/oauth-authorization-server HTTP/1.1
Host: nextrush.dev
\`\`\`

Response uses standard RFC 8414 fields plus the \`agent_auth\` block:

\`\`\`json
{
  "issuer": "https://nextrush.dev",
  "token_endpoint": "https://nextrush.dev/auth.md",
  "grant_types_supported": ["urn:ietf:params:oauth:grant-type:jwt-bearer"],
  "scopes_supported": ["read:docs", "read:blog", "read:skills", "read:catalog"],
  "agent_auth": {
    "skill": "https://nextrush.dev/auth.md",
    "identity_endpoint": "https://nextrush.dev/auth.md",
    "claim_endpoint": "https://nextrush.dev/auth.md",
    "events_endpoint": "https://nextrush.dev/auth.md",
    "identity_types_supported": ["anonymous"],
    "identity_assertion": {
      "assertion_types_supported": []
    },
    "events_supported": []
  }
}
\`\`\`

## Step 3 — Pick a method

The only supported identity type is \`anonymous\`. This service is a public documentation site — no authentication required.

## Step 4 — Register

Send an anonymous registration request:

\`\`\`http
POST /auth.md HTTP/1.1
Host: nextrush.dev
Content-Type: application/json

{ "type": "anonymous" }
\`\`\`

This service is open-access. All scopes are granted automatically. No bearer token, API key, or cookie is needed.

\`\`\`json
{
  "registration_id": "reg_anonymous",
  "registration_type": "anonymous",
  "scopes": ["read:docs", "read:blog", "read:skills", "read:catalog"]
}
\`\`\`

## Step 5 — Access Resources

All endpoints are publicly accessible. Use \`Accept: text/markdown\` for markdown responses.

| Scope | Resource | Endpoint |
|---|---|---|
| \`read:docs\` | Framework documentation | \`GET /docs/*\`, \`GET /docs/*.md\`, \`GET /llms.txt\`, \`GET /llms-functional.txt\`, \`GET /llms-class.txt\`, \`GET /llms-full.txt\`, \`GET /ax.json\`, \`GET /errors.json\`, \`GET /ask-ai-index.json\` |
| \`read:blog\` | Blog posts | \`GET /blog/*\`, \`GET /blog/*.md\` |
| \`read:skills\` | Agent skills | \`GET /.well-known/agent-skills/index.json\`, \`GET /skills.json\`, \`GET /skills/*.md\` |
| \`read:catalog\` | API catalog | \`GET /.well-known/api-catalog\`, \`GET /openapi.json\` |

## Access Policies

- **Authentication**: None required — public documentation site.
- **Rate limiting**: None enforced.
- **Contact**: https://nextrush.dev/docs

## DNS-AID Discovery

DNS-AID records published under \`_agents.nextrush.dev\`:
- \`_index._agents.nextrush.dev\` — Discovery entry
- \`_a2a._agents.nextrush.dev\` — A2A interface
`;

// OAuth metadata responses — served directly to guarantee correct content
const OAUTH_METADATA = new Map([
  ['/.well-known/oauth-authorization-server', {
    contentType: 'application/json',
    body: JSON.stringify({
      issuer: 'https://nextrush.dev',
      authorization_endpoint: 'https://nextrush.dev/auth.md',
      token_endpoint: 'https://nextrush.dev/auth.md',
      scopes_supported: ['read:docs', 'read:blog', 'read:skills', 'read:catalog'],
      response_types_supported: [],
      grant_types_supported: [
        'urn:ietf:params:oauth:grant-type:jwt-bearer'
      ],
      token_endpoint_auth_methods_supported: [],
      service_documentation: 'https://nextrush.dev/auth.md',
      op_policy_uri: 'https://nextrush.dev/auth.md',
      op_tos_uri: 'https://nextrush.dev/docs',
      agent_auth: {
        skill: 'https://nextrush.dev/auth.md',
        identity_endpoint: 'https://nextrush.dev/auth.md',
        claim_endpoint: 'https://nextrush.dev/auth.md',
        events_endpoint: 'https://nextrush.dev/auth.md',
        identity_types_supported: ['anonymous'],
        identity_assertion: {
          assertion_types_supported: []
        },
        events_supported: []
      }
    }),
  }],
  ['/.well-known/oauth-protected-resource', {
    contentType: 'application/oauth-protected-resource-v1+json',
    body: JSON.stringify({
      resource: 'https://nextrush.dev',
      authorization_servers: ['https://nextrush.dev'],
      scopes_supported: ['read:docs', 'read:blog', 'read:skills', 'read:catalog'],
      bearer_methods_supported: ['header'],
      resource_documentation: 'https://nextrush.dev/auth.md'
    }),
  }],
]);

/**
 * Attempts to fetch an asset with clean-URL fallback.
 *
 * Cloudflare Pages ASSETS binding does NOT auto-resolve clean URLs
 * (unlike the default Pages worker). We try the exact path first, then
 * .html extension, then index.html for directory-like paths.
 *
 * IMPORTANT: ASSETS must receive a path-only request. Passing the full
 * original request (with Accept: text/markdown, cookies, Sec-Fetch-*,
 * etc.) makes ASSETS intermittently 404 on valid static files — the
 * Accept header can trigger content negotiation, and other headers can
 * make the edge treat the asset as missable. Always rebuild a minimal
 * GET/HEAD request from just the URL.
 */
function assetRequest(url, method) {
  return new Request(url, { method });
}

async function fetchAsset(request, env, pathname) {
  const method = request.method === 'HEAD' ? 'HEAD' : 'GET';

  // 1. Try exact path (path-only request — never the original request)
  const exactUrl = new URL(request.url);
  exactUrl.pathname = pathname;
  exactUrl.search = '';
  exactUrl.hash = '';
  let res = await env.ASSETS.fetch(assetRequest(exactUrl, method));
  if (res.ok) return res;

  // 2. Try + .html (Next.js static export generates .html files)
  const trimmed = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const htmlUrl = new URL(exactUrl);
  htmlUrl.pathname = trimmed + '.html';
  res = await env.ASSETS.fetch(assetRequest(htmlUrl, method));
  if (res.ok) return res;

  // 3. Try /index.html
  const indexUrl = new URL(exactUrl);
  indexUrl.pathname = pathname.replace(/\/?$/, '/') + 'index.html';
  res = await env.ASSETS.fetch(assetRequest(indexUrl, method));
  if (res.ok) return res;

  // 4. Try path without trailing slash
  if (pathname !== '/' && pathname.endsWith('/')) {
    const noSlash = new URL(exactUrl);
    noSlash.pathname = pathname.slice(0, -1);
    res = await env.ASSETS.fetch(assetRequest(noSlash, method));
    if (res.ok) return res;
  }

  // None worked — return the original 404
  return res;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const accept = request.headers.get('Accept') || '';
    const isHead = request.method === 'HEAD';

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS_HEADERS,
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (url.pathname === '/auth.md' || url.pathname === '/.well-known/auth.md') {
      return new Response(isHead ? null : AUTH_MD_CONTENT, {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'no-cache',
          ...CORS_HEADERS,
        },
      });
    }

    const metadata = OAUTH_METADATA.get(url.pathname);
    if (metadata) {
      return new Response(isHead ? null : metadata.body, {
        headers: {
          'Content-Type': metadata.contentType,
          'Cache-Control': 'no-cache',
          ...CORS_HEADERS,
        },
      });
    }

    const directMd = isDirectMarkdownSuffix(url.pathname);
    const wantsMarkdown = directMd || accept.includes('text/markdown');

    if (!wantsMarkdown) {
      const res = await fetchAsset(request, env, url.pathname);
      return withNegotiationHeaders(fixMimeType(res, url.pathname), url.pathname);
    }

    const markdownPath = toMarkdownPath(url.pathname);

    if (!markdownPath) {
      const res = await fetchAsset(request, env, url.pathname);
      return withNegotiationHeaders(fixMimeType(res, url.pathname), url.pathname);
    }

    const mdUrl = new URL(markdownPath, url);
    const mdRes = await env.ASSETS.fetch(assetRequest(mdUrl, 'GET'));

    if (!mdRes.ok) {
      if (directMd) {
        return new Response(isHead ? null : 'Page not found', {
          status: 404,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            ...CORS_HEADERS,
          },
        });
      }
      const res = await fetchAsset(request, env, url.pathname);
      return withNegotiationHeaders(fixMimeType(res, url.pathname), url.pathname);
    }

    const body = await mdRes.text();
    const tokens = estimateTokens(body);

    return new Response(isHead ? null : body, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'x-markdown-tokens': String(tokens),
        'Content-Signal': CONTENT_SIGNAL,
        'Vary': 'Accept',
        'Cache-Control': 'public, max-age=3600',
        ...CORS_HEADERS,
      },
    });
  }
};
