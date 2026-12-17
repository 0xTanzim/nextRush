import { SECURITY_AUDIT } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../../../router/src/index.js';
import { createApp } from '../index';

function makeThrowAuditMiddleware() {
  const mw = async (_ctx: unknown, next: () => Promise<void>) => {
    await next();
  };
  Object.defineProperty(mw, SECURITY_AUDIT, {
    value: () => ({
      level: 'throw',
      message: 'cors({ origin: true, credentials: true }) is forbidden in production',
    }),
    enumerable: false,
  });
  return mw;
}

describe('production boot security audit covers route-mounted middleware', () => {
  it('throws on app.ready() in production when a throw-audit middleware is mounted on app.get()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.get('/x', makeThrowAuditMiddleware(), (ctx) => ctx.send('ok'));
    await expect(app.ready()).rejects.toThrow(/origin: true, credentials: true/);
  });

  it('throws on app.ready() in production when a throw-audit middleware is mounted on a sub-router via app.route()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const sub = createRouter();
    sub.get('/x', makeThrowAuditMiddleware(), (ctx) => ctx.send('ok'));
    app.route('/api', sub);
    await expect(app.ready()).rejects.toThrow(/origin: true, credentials: true/);
  });

  it('throws on app.ready() in production when a throw-audit middleware is mounted via app.use(router.routes())', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', makeThrowAuditMiddleware(), (ctx) => ctx.send('ok'));
    app.use(sub.routes());
    await expect(app.ready()).rejects.toThrow(/origin: true, credentials: true/);
  });

  it('allows route-mounted throw-audit middleware in non-production', async () => {
    const app = createApp({ env: 'development', router: createRouter() });
    app.get('/x', makeThrowAuditMiddleware(), (ctx) => ctx.send('ok'));
    await expect(app.ready()).resolves.toBeDefined();
  });
});
