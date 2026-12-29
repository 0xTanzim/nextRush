import { INSPECT_PROVIDER, MIDDLEWARE_META, MIDDLEWARE_NAME_KEY, SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { Middleware, SecurityAuditCheck } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';
import { buildApplicationModel } from '@nextrush/ax';
import type { CompiledMatcher, HttpMethod, Router } from '@nextrush/types';

function withCompileContract<T extends object>(
  routerLike: T
): T & Pick<Router, 'compileRoutes' | 'compileMatcher'> {
  const compileRoutes = () => [];
  const compileMatcher = (): CompiledMatcher => ({
    match: () => null,
    findAllowed: () => ({ allowed: [] as HttpMethod[], allowHeader: '' }),
  });
  return Object.assign(routerLike, { compileRoutes, compileMatcher });
}

describe('Adversarial overhaul — AX model & lifecycle rollback (AO-07, AO-08)', () => {
  it('AO-07: preserves route-level middleware identities from Router INSPECT_PROVIDER', () => {
    const authMw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(authMw, MIDDLEWARE_META, {
      value: { name: 'jwtAuth', category: 'security' },
      enumerable: false,
    });
    const rateMw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(rateMw, MIDDLEWARE_NAME_KEY, {
      value: 'routeRateLimit',
      enumerable: false,
    });
    const namedMw: Middleware = async function auditTrail(_ctx, next) {
      await next();
    };
    const anonMw: Middleware = async (_ctx, next) => next();

    const fakeRouter = withCompileContract({
      routes: () => async (_ctx: unknown, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]() {
        return {
          providerId: 'nextrush.router',
          pkg: '@nextrush/router',
          version: '4.4.0',
          state: 'declared',
          data: {
            prefix: '',
            caseSensitive: false,
            strict: false,
            routerMiddleware: [],
            mounts: [],
            groups: [],
            registrations: [
              {
                method: 'GET',
                path: '/admin/secrets',
                middleware: [authMw, rateMw, namedMw, anonMw, async (_ctx: unknown, next: () => Promise<void>) => next()],
              },
            ],
          },
        };
      },
    });

    const app = createApp();
    app.route('/', fakeRouter as never);

    const model = buildApplicationModel(app);
    const route = model.routes.find((r) => r.path === '/admin/secrets');
    expect(route).toBeDefined();
    expect(route?.middleware).toEqual(['jwtAuth', 'routeRateLimit', 'auditTrail', 'anonMw', 'anonymous']);
  });

  it('AO-08a: rolls back teardownUnits and securityAudits registered by extensions during a failed boot', async () => {
    const app = createApp({ env: 'production' });
    let teardownCalls = 0;
    let auditCalls = 0;

    const throwingAudit: SecurityAuditCheck = () => {
      auditCalls += 1;
      return { level: 'warn', message: 'test-audit' };
    };
    const secMw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(secMw, SECURITY_AUDIT, {
      value: throwingAudit,
      enumerable: false,
    });

    let failSecond = true;
    const teardownBootIds: number[] = [];
    let bootId = 0;
    app.extend({
      name: 'ext-1',
      setup(ctx) {
        const currentBoot = ++bootId;
        ctx.app.use(secMw);
        app.onClose(() => {
          teardownCalls += 1;
          teardownBootIds.push(currentBoot);
        });
      },
    });
    app.extend({
      name: 'ext-2',
      setup() {
        if (failSecond) {
          throw new Error('boom-ext-2');
        }
      },
    });

    await expect(app.ready()).rejects.toThrow('boom-ext-2');
    expect(teardownBootIds).toEqual([1]);

    failSecond = false;
    await app.ready();
    expect(auditCalls).toBe(1);

    await app.close();
    expect(teardownCalls).toBe(2);
    expect(teardownBootIds).toEqual([1, 2]);
  });

  it('AO-08b: destroys extensions booted by an interrupted ready() even if close() + immediate reboot ran concurrently', async () => {
    const app = createRestartableApp();
    let resolveExt1!: () => void;
    const ext1Started = new Promise<void>((r) => {
      resolveExt1 = r;
    });
    let releaseExt1!: () => void;
    const ext1Gate = new Promise<void>((r) => {
      releaseExt1 = r;
    });

    let poolOpen = false;
    let ext2Destroyed = 0;

    app.extend({
      name: 'slow-ext-1',
      async setup() {
        resolveExt1();
        await ext1Gate;
        poolOpen = true;
      },
      destroy() {
        poolOpen = false;
      },
    });

    const firstBoot = app.ready();
    await ext1Started;

    await app.close();

    app.extend({
      name: 'reboot-ext-2',
      setup() {},
      destroy() {
        ext2Destroyed += 1;
      },
    });
    const rebootPromise = app.ready();
    await rebootPromise;
    expect(app.isReady).toBe(true);

    releaseExt1();
    await expect(firstBoot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });

    expect(poolOpen).toBe(false);
    expect(app.isReady).toBe(true);

    await app.close();
    expect(ext2Destroyed).toBe(1);
  });
});
