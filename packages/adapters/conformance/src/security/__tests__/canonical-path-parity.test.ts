import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import type { Application } from '@nextrush/core';
import { primarySecurityDrivers, securityScenario } from '..';
import { PATH_TARGET_VARIANTS, DOT_SEGMENT_PATHS } from '..';

describe.each(primarySecurityDrivers())(
  'canonical request path conformance [$name]',
  (driver) => {
    it('publishes the canonical ctx.path and preserves ctx.originalPath identically', async () => {
      const results = await securityScenario(
        {
          path: PATH_TARGET_VARIANTS.mixedCaseAdminUsers,
          configure: (app: Application) => {
            const admin = createRouter();
            admin.get('/admin/users', (ctx) => {
              ctx.json({
                path: ctx.path,
                originalPath: (ctx as unknown as { originalPath?: string }).originalPath,
              });
            });
            app.route('/', admin);
          },
        },
        [driver]
      );

      const [{ result }] = [results[0]!];
      const body = JSON.parse(result.text()) as { path: string; originalPath: string };
      expect(body.path).toBe('/admin/users');
      expect(body.originalPath).toBe(PATH_TARGET_VARIANTS.mixedCaseAdminUsers);
    });

    it('a mount-prefix guard sees the SAME canonical path the router dispatched with — SEC-02 mount-boundary fix', async () => {
      const results = await securityScenario(
        {
          path: PATH_TARGET_VARIANTS.mixedCaseAdminUsers,
          configure: (app: Application) => {
            let guardRan = false;
            const admin = createRouter();
            admin.get('/users', (ctx) => {
              ctx.send(guardRan ? 'guarded' : 'bypassed');
            });
            app.use(async (ctx, next) => {
              if (ctx.path.startsWith('/admin')) guardRan = true;
              await next();
            });
            app.route('/admin', admin);
          },
        },
        [driver]
      );

      const [{ result }] = [results[0]!];
      expect(result.status).toBe(200);
      expect(result.text()).toBe('guarded');
    });

    it('global path-prefix guards see slash and case variants the router accepts (NR-RT-001)', async () => {
      for (const path of ['/ADMIN/users', '/Admin/Users', '//admin/users', '//admin//users']) {
        const results = await securityScenario(
          {
            path,
            configure: (app: Application) => {
              app.use(async (ctx, next) => {
                if (ctx.path.startsWith('/admin')) {
                  ctx.status = 401;
                  ctx.send('denied');
                  return;
                }
                await next();
              });
              const admin = createRouter();
              admin.get('/admin/users', (ctx) => ctx.send('SECRET'));
              app.route('/', admin);
            },
          },
          [driver]
        );
        const [{ result }] = [results[0]!];
        expect(result.status).toBe(401);
        expect(result.text()).toBe('denied');
      }
    });

    it('rejects the literal dot-segment path /api/webhooks/../admin with 400 on Node; on Fetch-based adapters the WHATWG URL parser has already resolved it to /api/admin before the app runs (a 404 here, since /api/admin is unregistered) — never a silent dispatch to an unintended route', async () => {
      const results = await securityScenario(
        {
          path: '/api/webhooks/../admin',
          configure: (app: Application) => {
            const router = createRouter();
            router.get('/api/webhooks/handler', (ctx) => ctx.send('ok'));
            router.get('/admin', (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );
      const [{ result }] = [results[0]!];
      expect(result.status).toBe(driver.name === 'node' ? 400 : 404);
    });

    it('rejects the single-dot segment path /api/./users with 400 on Node; Fetch-based adapters resolve it to /api/users before the app runs (404, since /api/users is unregistered here)', async () => {
      const results = await securityScenario(
        {
          path: '/api/./users',
          configure: (app: Application) => {
            const router = createRouter();
            router.get('/users/:id', (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );
      const [{ result }] = [results[0]!];
      expect(result.status).toBe(driver.name === 'node' ? 400 : 404);
    });

    it('rejects leading dot segments past root /../.. with 400 on Node; Fetch-based adapters resolve it to / before the app runs (404, since / is unregistered here)', async () => {
      const results = await securityScenario(
        {
          path: '/../..',
          configure: (app: Application) => {
            const router = createRouter();
            router.get('/admin', (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );
      const [{ result }] = [results[0]!];
      expect(result.status).toBe(driver.name === 'node' ? 400 : 404);
    });

    it('a single-encoded double-dot /api/%2e%2e/admin is rejected with 400 where the target is preserved (Node); on Fetch-based adapters the WHATWG parser resolved it to /admin before the app ran, so the registered route answers 200 — the proxy-desync motivation for rejecting rather than resolving, and the reason the expectation follows the adapter\u2019s declared capability instead of one assumed answer', async () => {
      const results = await securityScenario(
        {
          path: '/api/%2e%2e/admin',
          configure: (app: Application) => {
            const router = createRouter();
            router.get('/admin', (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );
      const [{ result }] = [results[0]!];
      expect(result.status).toBe(driver.name === 'node' ? 400 : 200);
    });

    it('a double-encoded double-dot /api/%252e%252e/admin is never resolved by URL parsing (percent-encoding is preserved verbatim) — 404 on every adapter, since the literal, unresolved segment matches nothing', async () => {
      const results = await securityScenario(
        {
          path: '/api/%252e%252e/admin',
          configure: (app: Application) => {
            const router = createRouter();
            router.get('/admin', (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );
      const [{ result }] = [results[0]!];
      expect(result.status).toBe(404);
    });

    it.each(DOT_SEGMENT_PATHS.accept)('accepts non-traversal dot-in-filename path %s', async (path) => {
      const results = await securityScenario(
        {
          path,
          configure: (app: Application) => {
            const router = createRouter();
            router.get(path, (ctx) => ctx.send('ok'));
            app.route('/', router);
          },
        },
        [driver]
      );

      const [{ result }] = [results[0]!];
      expect(result.status).toBe(200);
    });
  }
);
