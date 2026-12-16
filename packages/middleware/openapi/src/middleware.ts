import { MIDDLEWARE_META, RESOLVED_PROMISE, type Context, type Middleware, type Next } from '@nextrush/types';
import { swaggerUiHtml } from './docs-ui.js';
import { generateDocument } from './generate.js';
import type { OpenApiOptions } from './types.js';

export function openapi(options: OpenApiOptions): Middleware {
  const specPath = options.path ?? '/openapi.json';
  const docsPath = options.docs === false ? undefined : (options.docs ?? '/docs');
  const enabled = options.enabled ?? true;
  const title = options.info?.title ?? 'API';

  let cachedJson: string | undefined;
  let pendingJson: Promise<string> | undefined;
  let cachedDocsHtml: string | undefined;

  const sendCachedJson = (ctx: Context, json: string): void => {
    ctx.set('Content-Type', 'application/json; charset=utf-8');
    ctx.send(json);
  };

  const mw: Middleware = (ctx: Context, next: Next): Promise<void> => {
    if (!enabled || ctx.method !== 'GET') {
      return next();
    }
    if (ctx.path === specPath) {
      if (cachedJson !== undefined) {
        sendCachedJson(ctx, cachedJson);
        return RESOLVED_PROMISE;
      }
      pendingJson ??= generateDocument(options.router.compileRoutes(), options).then(
        (doc) => {
          cachedJson = JSON.stringify(doc);
          return cachedJson;
        },
        (err: unknown) => {
          pendingJson = undefined;
          throw err;
        },
      );
      return pendingJson.then((json) => {
        sendCachedJson(ctx, json);
      });
    }
    if (docsPath !== undefined && ctx.path === docsPath) {
      cachedDocsHtml ??= swaggerUiHtml(specPath, title);
      ctx.html(cachedDocsHtml);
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
