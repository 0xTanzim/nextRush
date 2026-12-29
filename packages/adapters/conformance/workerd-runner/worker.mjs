/**
 * Worker entry for real-workerd conformance (task 3.3).
 *
 * Boots an app on the edge adapter and exposes a `fetch` handler. Bundled by the
 * test (esbuild) and loaded into a real workerd isolate via miniflare, so the
 * edge adapter is exercised on-runtime, not simulated under Node/vitest.
 */

import { createApp } from '@nextrush/core';
import { acceptQuery, createRouter } from '@nextrush/router';
import { createFetchHandler } from '@nextrush/adapter-edge';
import { bodyParser } from '@nextrush/body-parser';
import { stream } from '@nextrush/stream';

const app = createApp({ router: createRouter() });

const defaultParser = bodyParser();
const rejectingParser = bodyParser({ onUnsupportedContentType: 'reject' });

app.use((ctx, next) =>
  ctx.path === '/reject-xml' ? rejectingParser(ctx, next) : defaultParser(ctx, next)
);

const router = createRouter();
router.get('/Users/:name', (ctx) => {
  ctx.json({ name: ctx.params.name, path: ctx.path });
});
router.get('/Files/*', (ctx) => {
  ctx.json({ wildcard: ctx.params['*'] });
});
app.route('/API', router);

const mountedThrowRouter = createRouter();
mountedThrowRouter.get('/orders/:id', async (ctx) => {
  await Promise.resolve();
  throw new Error(`boom:${ctx.path}`);
});
app.setErrorHandler((err, ctx) => {
  if (err.message.startsWith('boom:')) {
    ctx.json({ observedPath: ctx.path, err: err.message }, 500);
  }
});
app.route('/api/v1', mountedThrowRouter);

app.get('/booted', (ctx) => {
  ctx.json({ booted: true });
});

app.query('/query-search/:tenantId', acceptQuery(['application/json']), (ctx) => {
  ctx.set('Content-Location', `/results/${ctx.params.tenantId}`);
  ctx.json({
    method: ctx.method,
    tenantId: ctx.params.tenantId,
    page: ctx.query.page,
    body: ctx.body ?? null,
  });
});

app.get('/returned-array', () => [{ id: 1 }, { id: 2 }]);
app.get(
  '/returned-response',
  () =>
    new Response(JSON.stringify({ id: 1 }), {
      status: 201,
      headers: { 'content-type': 'application/json', 'x-made': 'yes' },
    })
);

app.use(async (ctx) => {
  if (ctx.path === '/bad-json' && ctx.method === 'POST') {
    ctx.json({ parsed: ctx.body });
    return;
  }
  if (ctx.path === '/reject-xml' && ctx.method === 'POST') {
    ctx.json({ reached: true });
    return;
  }
  if (ctx.path === '/ignore-xml' && ctx.method === 'POST') {
    ctx.json({ body: ctx.body ?? null });
    return;
  }
  if (ctx.path === '/echo' && ctx.method === 'POST') {
    const echo = ctx.body !== undefined ? ctx.body : JSON.parse(await ctx.bodySource.text());
    ctx.json({ echo });
    return;
  }
  if (ctx.path === '/dup') {
    ctx.json({ value: ctx.get('x-dup'), upper: ctx.get('X-DUP') });
    return;
  }
  if (ctx.path === '/headers-shape') {
    const h = ctx.headers;
    const dupLower = h['x-dup'];
    const dupUpper = h['X-DUP'];
    const setCookie = h['set-cookie'];
    const spreadBefore = { ...h };
    Object.freeze(h);
    const frozen = Object.isFrozen(h);
    const spreadAfter = { ...h };
    ctx.json({
      dupLower: dupLower ?? null,
      dupUpperIsUndefined: dupUpper === undefined,
      setCookie: setCookie ?? null,
      setCookieIsArray: Array.isArray(setCookie),
      frozen,
      spreadBefore,
      spreadAfter,
      ownSymbolCount: Object.getOwnPropertySymbols(h).length,
    });
    return;
  }
  if (ctx.path === '/q-echo') {
    ctx.json({
      a: ctx.query.a,
      flag: ctx.query.flag,
      plus: ctx.query.plus,
      keys: Object.keys(ctx.query).sort(),
    });
    return;
  }
  if (ctx.path === '/stream-echo') {
    await stream(ctx, async (writer) => {
      await writer.write('alpha-');
      await writer.write('beta-');
      await writer.write('gamma');
    });
    return;
  }
  if (ctx.path === '/boom') {
    ctx.throw(403, 'Forbidden-XYZ');
    return;
  }
  if (ctx.path === '/cookies') {
    ctx.set('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/']);
    ctx.status = 204;
    return;
  }
  if (ctx.path === '/crash') {
    throw new Error('secret-leak-123');
  }
  if (ctx.path === '/unserializable') {
    ctx.json({ id: 10n });
    return;
  }
  if (ctx.path === '/nothing-written') {
    ctx.status = 503;
    return;
  }
  if (ctx.path === '/') {
    ctx.json({ hello: 'world', n: 42, nested: { a: [1, 2, 3] } });
    return;
  }
  if (
    ctx.path === '/booted' ||
    ctx.path === '/unrouted' ||
    ctx.path === '/returned-array' ||
    ctx.path === '/returned-response' ||
    ctx.path.startsWith('/query-search/') ||
    ctx.path.startsWith('/api/v1/')
  ) {
    await ctx.next();
    return;
  }
  ctx.json({ method: ctx.method, path: ctx.path, a: ctx.query.a });
});

const hungErrorApp = createApp({ router: createRouter() });
hungErrorApp.setErrorHandler(async (_err, ctx) => {
  await new Promise((resolve) => setTimeout(resolve, 120));
  ctx.json({ late: true }, 418);
});
hungErrorApp.get('/hung-error-handler', async () => {
  await Promise.resolve();
  throw new Error('trigger hung error handler');
});

let handler;
let hungHandler;

export default {
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/hung-error-handler') {
      hungHandler ??= createFetchHandler(hungErrorApp, { timeout: 25 });
      return hungHandler(request);
    }
    handler ??= createFetchHandler(app);
    return handler(request);
  },
};
