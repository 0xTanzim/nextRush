import { MIDDLEWARE_META, ROUTE_METADATA, type Context, type Middleware, type Next, type RouteMetaMarker } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import { renderDocsHtml } from './docs-ui.js';
import {
  createRouteCompilerFromSource,
  generateDocument,
  OpenApiConfigError,
} from './generate.js';
import type { OpenApiMiddlewareOptions, OpenApiMountableApp, OpenApiMountOptions, OpenApiOptions } from './types.js';

function computeWeakEtag(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `W/"${content.length.toString(16)}-${(hash >>> 0).toString(16)}"`;
}

function sendSpecResponse(ctx: Context, json: string, etag: string): void {
  ctx.set('Content-Type', 'application/json; charset=utf-8');
  ctx.set('ETag', etag);
  ctx.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const ifNoneMatch = typeof ctx.get === 'function' ? ctx.get('if-none-match') : undefined;
  if (ifNoneMatch === etag) {
    ctx.status = 304;
    return;
  }
  if (ctx.method === 'HEAD') {
    ctx.status = 200;
    return;
  }
  ctx.send(json);
}

function resolveNonce(
  ctx: Context,
  getNonce?: (ctx: Context) => string | undefined
): string | undefined {
  if (getNonce) {
    const val = getNonce(ctx);
    return val && val.length > 0 ? val : undefined;
  }
  const stateNonce = (ctx.state as { readonly cspNonce?: unknown }).cspNonce;
  return typeof stateNonce === 'string' && stateNonce.length > 0 ? stateNonce : undefined;
}

function createOpenApiHandlers(
  getRoutes: () => ReturnType<ReturnType<typeof createRouteCompilerFromSource>>,
  options: OpenApiMiddlewareOptions
): {
  specPath: string;
  docsPath: string | undefined;
  serveSpec: (ctx: Context) => Promise<void>;
  serveDocs: (ctx: Context) => string | undefined;
} {
  const specPath = options.path ?? '/openapi.json';
  const docsPath = options.docs === false ? undefined : (options.docs ?? '/docs');
  const title = options.info?.title ?? 'API';

  let cachedSpec: { readonly json: string; readonly etag: string } | undefined;
  let pendingSpec: Promise<{ readonly json: string; readonly etag: string }> | undefined;
  let cachedStaticDocsHtml: string | undefined;

  const ensureSpec = (): Promise<{ readonly json: string; readonly etag: string }> => {
    if (cachedSpec !== undefined) return Promise.resolve(cachedSpec);
    pendingSpec ??= generateDocument(getRoutes(), options).then(
      (doc) => {
        const json = JSON.stringify(doc);
        cachedSpec = { json, etag: computeWeakEtag(json) };
        return cachedSpec;
      },
      (err: unknown) => {
        pendingSpec = undefined;
        throw err;
      }
    );
    return pendingSpec;
  };

  const serveSpec = (ctx: Context): Promise<void> => {
    if (cachedSpec !== undefined) {
      sendSpecResponse(ctx, cachedSpec.json, cachedSpec.etag);
      return RESOLVED_PROMISE;
    }
    return ensureSpec().then((spec) => {
      sendSpecResponse(ctx, spec.json, spec.etag);
    });
  };

  const serveDocs = (ctx: Context): string | undefined => {
    const nonce = resolveNonce(ctx, options.getNonce);
    let html: string | undefined;
    if (nonce === undefined && typeof options.ui !== 'object') {
      cachedStaticDocsHtml ??= renderDocsHtml(specPath, title, {
        ...(options.ui !== undefined ? { ui: options.ui } : {}),
        ...(options.assetsBaseUrl !== undefined ? { assetsBaseUrl: options.assetsBaseUrl } : {}),
      });
      html = cachedStaticDocsHtml;
    } else {
      html = renderDocsHtml(specPath, title, {
        ...(options.ui !== undefined ? { ui: options.ui } : {}),
        ...(options.assetsBaseUrl !== undefined ? { assetsBaseUrl: options.assetsBaseUrl } : {}),
        ...(nonce !== undefined ? { nonce } : {}),
        ctx,
      });
    }
    if (html !== undefined) {
      if (nonce !== undefined) {
        if (!/^[A-Za-z0-9+/=_-]+$/.test(nonce)) {
          // ax-allow: web-spec
          throw new TypeError('Invalid CSP nonce: must contain only base64/URL-safe characters');
        }
        const cdnOrigin = options.assetsBaseUrl
          ? ''
          : options.ui === 'scalar'
            ? ' https://cdn.jsdelivr.net'
            : ' https://unpkg.com';
        ctx.set(
          'Content-Security-Policy',
          `default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'${cdnOrigin}; script-src 'self' 'nonce-${nonce}'${cdnOrigin}`
        );
      }
      ctx.html(html);
    }
    return html;
  };

  return { specPath, docsPath, serveSpec, serveDocs };
}

export function openapi(options: OpenApiOptions): Middleware {
  const enabled = options.enabled ?? true;
  const getRoutes = createRouteCompilerFromSource(options);
  const { specPath, docsPath, serveSpec, serveDocs } = createOpenApiHandlers(getRoutes, options);

  const mw: Middleware = (ctx: Context, next: Next): Promise<void> => {
    if (!enabled || (ctx.method !== 'GET' && ctx.method !== 'HEAD')) {
      return next();
    }
    if (ctx.path === specPath) {
      return serveSpec(ctx);
    }
    if (docsPath !== undefined && ctx.path === docsPath) {
      const html = serveDocs(ctx);
      if (html === undefined) return next();
      return RESOLVED_PROMISE;
    }
    return next();
  };

  Object.defineProperty(mw, MIDDLEWARE_META, {
    value: { name: 'openapi', category: 'docs' },
    enumerable: false,
  });
  return mw;
}

export function mountOpenApi(
  app: OpenApiMountableApp,
  options: OpenApiMountOptions = {}
): void {
  const enabled = options.enabled ?? true;
  if (!enabled) return;

  if (options.router !== undefined && options.app !== undefined) {
    throw new OpenApiConfigError(
      'NR_OPENAPI_AMBIGUOUS_SOURCE',
      'Pass either `app` or `router` to mountOpenApi(), not both.',
      500,
      'Pass only `app` or `router` in mountOpenApi() options.'
    );
  }

  const source = options.router !== undefined ? { router: options.router } : { app: options.app ?? app };
  const getRoutes = createRouteCompilerFromSource(source);
  const { specPath, docsPath, serveSpec, serveDocs } = createOpenApiHandlers(getRoutes, options);
  const internalMeta: RouteMetaMarker = { [ROUTE_METADATA]: { visibility: 'internal' } };

  const specHandler: Middleware = (ctx: Context): Promise<void> => serveSpec(ctx);
  Object.defineProperty(specHandler, MIDDLEWARE_META, {
    value: { name: 'openapi:spec', category: 'docs' },
    enumerable: false,
  });

  app.get(specPath, internalMeta, specHandler);

  if (docsPath !== undefined && options.ui !== 'none') {
    const docsHandler: Middleware = (ctx: Context): Promise<void> => {
      serveDocs(ctx);
      return RESOLVED_PROMISE;
    };
    Object.defineProperty(docsHandler, MIDDLEWARE_META, {
      value: { name: 'openapi:docs', category: 'docs' },
      enumerable: false,
    });
    app.get(docsPath, internalMeta, docsHandler);
  }
}
