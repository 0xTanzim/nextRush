import { describe, expect, it } from 'vitest';
import { StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, SecurityCapability, StageIR } from '@nextrush/types';
import { RESOLVED_PROMISE } from '../settle.js';
import { verifyRouteSecurityPolicy } from '../policy.js';
import {
  appendStagesWithAfter,
  compileStageExecutor,
  filterEffectiveStages,
  isStageEffectiveForMethod,
  resetRouteMiss404,
  stageToMiddleware,
  wrapMountedExecutor,
} from '../stage-executor.js';

function createBareCtx(method = 'GET', path = '/test'): Context {
  const rec: Record<string, unknown> = {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    set() {},
    getHeader() {
      return undefined;
    },
    send(body: unknown) {
      rec['body'] = body;
      rec['responded'] = true;
    },
    json(body: unknown) {
      rec['body'] = body;
      rec['responded'] = true;
    },
    next() {
      return RESOLVED_PROMISE;
    },
  };
  return rec as unknown as Context;
}

function caps(...items: SecurityCapability[]): ReadonlySet<SecurityCapability> {
  return new Set(items);
}

describe('verifyRouteSecurityPolicy', () => {
  it('enforces webhook-hmac policy strictly', () => {
    expect(
      verifyRouteSecurityPolicy({
        policy: 'webhook-hmac',
        capabilities: caps(),
        isMutation: true,
      })
    ).toEqual({ ok: false, violations: ['missing-webhook-hmac'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'webhook-hmac',
        capabilities: caps('webhook-hmac'),
        isMutation: true,
      })
    ).toEqual({ ok: true, violations: [] });
  });

  it('enforces authenticated policy with profile-sensitive authz for mutations', () => {
    expect(
      verifyRouteSecurityPolicy({
        policy: 'authenticated',
        capabilities: caps(),
        isMutation: false,
      })
    ).toEqual({ ok: false, violations: ['missing-authn'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authenticated',
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'public-webhook',
      })
    ).toEqual({ ok: true, violations: [] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authenticated',
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'strict-api',
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authenticated',
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'internal-service',
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authenticated',
        capabilities: caps('authn', 'authz'),
        isMutation: true,
        profile: 'strict-api',
      })
    ).toEqual({ ok: true, violations: [] });
  });

  it('enforces authorized and public policies', () => {
    expect(
      verifyRouteSecurityPolicy({
        policy: 'authorized',
        capabilities: caps(),
        isMutation: false,
      })
    ).toEqual({ ok: false, violations: ['missing-authn', 'missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authorized',
        capabilities: caps('authn'),
        isMutation: false,
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authorized',
        capabilities: caps('authz'),
        isMutation: false,
      })
    ).toEqual({ ok: false, violations: ['missing-authn'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'authorized',
        capabilities: caps('authn', 'authz'),
        isMutation: true,
      })
    ).toEqual({ ok: true, violations: [] });

    expect(
      verifyRouteSecurityPolicy({
        policy: 'public',
        capabilities: caps(),
        isMutation: true,
        profile: 'strict-api',
      })
    ).toEqual({ ok: true, violations: [] });
  });

  it('applies default policy checks to mutations when policy is undefined', () => {
    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps(),
        isMutation: false,
        profile: 'strict-api',
      })
    ).toEqual({ ok: true, violations: [] });

    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps(),
        isMutation: true,
      })
    ).toEqual({ ok: false, violations: ['missing-authn'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'public-webhook',
      })
    ).toEqual({ ok: true, violations: [] });

    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'strict-api',
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps('authn'),
        isMutation: true,
        profile: 'internal-service',
      })
    ).toEqual({ ok: false, violations: ['missing-authz'] });

    expect(
      verifyRouteSecurityPolicy({
        policy: undefined,
        capabilities: caps('authn', 'authz'),
        isMutation: true,
        profile: 'internal-service',
      })
    ).toEqual({ ok: true, violations: [] });
  });
});

describe('isStageEffectiveForMethod and filterEffectiveStages', () => {
  it('skips only stages marked skipOnBodyless on bodyless methods (case-insensitively)', () => {
    const bodyStage: StageIR = {
      kind: StageKind.BODY,
      name: 'body',
      skipOnBodyless: true,
      fn: () => RESOLVED_PROMISE,
    };
    const guardStage: StageIR = {
      kind: StageKind.GUARD,
      name: 'guard',
      fn: () => RESOLVED_PROMISE,
    };

    expect(isStageEffectiveForMethod(bodyStage, 'get')).toBe(false);
    expect(isStageEffectiveForMethod(bodyStage, 'HEAD')).toBe(false);
    expect(isStageEffectiveForMethod(bodyStage, 'POST')).toBe(true);
    expect(isStageEffectiveForMethod(guardStage, 'GET')).toBe(true);

    const mixed = [guardStage, bodyStage];
    expect(filterEffectiveStages(mixed, 'POST')).toBe(mixed);
    expect(filterEffectiveStages(mixed, 'GET')).toEqual([guardStage]);

    const noSkipped = [guardStage];
    expect(filterEffectiveStages(noSkipped, 'GET')).toBe(noSkipped);
  });
});

describe('stage executor edge branches without setNext and with hostile returns', () => {
  it('runs single handler and multi-stage direct executors when ctx.setNext is absent', async () => {
    const handlerCtx = createBareCtx();
    const singleExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'sync-handler',
          fn: (ctx) => {
            ctx.send('ok');
          },
        },
      ],
      { warnDoubleResponse: false, mountPrefix: '/' }
    );
    await singleExec(handlerCtx);
    expect(handlerCtx.body).toBe('ok');

    const throwCtx = createBareCtx();
    const throwExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'throw-handler',
          fn: () => {
            throw new Error('boom');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    await expect(throwExec(throwCtx)).rejects.toThrow('boom');

    const returnValCtx = createBareCtx();
    const returnValExec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'value-handler',
          fn: () => 'returned' as unknown as Promise<void>,
        },
      ],
      { warnDoubleResponse: false }
    );
    await returnValExec(returnValCtx);
    expect(returnValCtx.responded).toBe(true);
    expect(returnValCtx.body).toBe('returned');

    const hostileReturn = {
      get then() {
        throw new Error('thenable trap');
      },
    };
    const directExec = compileStageExecutor(
      [
        {
          kind: StageKind.BEFORE,
          name: 'hostile-before',
          fn: () => hostileReturn as unknown as Promise<void>,
        },
        {
          kind: StageKind.HANDLER,
          name: 'never-reached',
          fn: (ctx) => {
            ctx.send('bad');
          },
        },
      ],
      { warnDoubleResponse: false }
    );
    await expect(directExec(createBareCtx())).rejects.toThrow('thenable trap');
  });

  it('tracks trailing after stages in appendStagesWithAfter and rejects throwing then getter in stageToMiddleware', async () => {
    const target: Middleware[] = [];
    const hasAfter = appendStagesWithAfter(
      target,
      [
        {
          kind: StageKind.BEFORE,
          name: 'before',
          fn: (ctx) => {
            ctx.send('early');
          },
        },
        {
          kind: StageKind.AFTER,
          name: 'after',
          fn: (ctx) => {
            ctx.state.afterRan = true;
          },
        },
      ],
      false
    );
    expect(hasAfter).toBe(true);
    expect(target).toHaveLength(2);
    const afterCtx = createBareCtx();
    await target[0]!(afterCtx, async () => {
      await target[1]!(afterCtx, () => RESOLVED_PROMISE);
    });
    expect(afterCtx.body).toBe('early');
    expect(afterCtx.state.afterRan).toBe(true);

    const hostileReturn = {
      get then() {
        throw new Error('mw thenable trap');
      },
    };
    const wrapped = stageToMiddleware({
      kind: StageKind.BEFORE,
      name: 'hostile-mw',
      fn: () => hostileReturn as unknown as Promise<void>,
    });
    await expect(wrapped(createBareCtx(), () => RESOLVED_PROMISE)).rejects.toThrow('mw thenable trap');

    const mounted = wrapMountedExecutor(
      (ctx) => {
        ctx.state.seenPath = ctx.path;
        return RESOLVED_PROMISE;
      },
      '/api',
      undefined,
      true
    );
    const ctx = createBareCtx('GET', '/api/users');
    await mounted(ctx);
    expect(ctx.state.seenPath).toBe('/users');
    expect(ctx.path).toBe('/api/users');

    const customMounted = wrapMountedExecutor(
      (c) => {
        c.state.seenPath = c.path;
        return RESOLVED_PROMISE;
      },
      '/api',
      (p) => (p.startsWith('/v1/') ? p.slice(3) : undefined)
    );
    const customCtx = createBareCtx('GET', '/v1/orders');
    await customMounted(customCtx);
    expect(customCtx.state.seenPath).toBe('/orders');
    expect(customCtx.path).toBe('/v1/orders');

    const missCtx = createBareCtx('GET', '/other');
    await customMounted(missCtx);
    expect(missCtx.state.seenPath).toBe('/other');
  });

  it('resets 404 only when _routeMiss404 flag is set', () => {
    const missCtx = createBareCtx();
    missCtx.status = 404;
    (missCtx as { _routeMiss404?: boolean })._routeMiss404 = true;
    resetRouteMiss404(missCtx);
    expect(missCtx.status).toBe(200);
    expect((missCtx as { _routeMiss404?: boolean })._routeMiss404).toBe(false);

    const explicit404 = createBareCtx();
    explicit404.status = 404;
    resetRouteMiss404(explicit404);
    expect(explicit404.status).toBe(404);

    const okCtx = createBareCtx();
    okCtx.status = 201;
    (okCtx as { _routeMiss404?: boolean })._routeMiss404 = true;
    resetRouteMiss404(okCtx);
    expect(okCtx.status).toBe(201);
  });
});
