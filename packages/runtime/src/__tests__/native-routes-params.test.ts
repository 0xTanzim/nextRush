import { describe, expect, it, vi } from 'vitest';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context } from '@nextrush/types';
import { createNativeRouteHandler } from '../native-routes';
import { UniversalWebContext } from '../universal-context';
import { DeadlineScheduler } from '../deadline-scheduler';
import { unansweredErrorBody } from '../unanswered-response';

function makeRoute(pattern: string, handler: (ctx: Context) => unknown): CompiledRouteIR {
  const paramNames = pattern
    .split('/')
    .filter((s) => s.startsWith(':'))
    .map((s) => s.slice(1));
  return {
    id: 2,
    method: 'GET',
    pattern,
    staticSegments: pattern.split('/').filter(Boolean).map((s) => (s.startsWith(':') ? null : s)),
    params: paramNames.map((name, index) => ({ name, segmentIndex: index })),
    isWildcard: false,
    allowHeader: 'GET',
    caps: paramNames.length > 0 ? RouteCaps.NEEDS_PARAMS : RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
  } as unknown as CompiledRouteIR;
}

describe('native-routes indexed paramNames extraction', () => {
  it('builds the canonical envelope used for unanswered error responses', () => {
    expect(unansweredErrorBody(503)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service Unavailable',
      status: 503,
    });
  });

  it('keeps default deadline schedulers scoped to each native handler instance', async () => {
    const schedulers = new Set<DeadlineScheduler>();
    const register = vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
    ) {
      schedulers.add(this);
      return -1;
    });

    try {
      const route = makeRoute('/slow', () => new Promise<void>(() => undefined));
      const options = {
        makeContext: (req: Request) => new UniversalWebContext(req),
        onError: () => Promise.resolve(new Response('err', { status: 500 })),
        timeout: 100,
      };
      const first = createNativeRouteHandler(route, options);
      const second = createNativeRouteHandler(route, options);

      await Promise.all([
        first(new Request('http://localhost/slow')),
        second(new Request('http://localhost/slow')),
      ]);

      expect(schedulers.size).toBe(2);
    } finally {
      register.mockRestore();
    }
  });

  it('copies defined params into a null-prototype object and omits missing paramNames', async () => {
    let seenParams: Record<string, string> | undefined;
    const route = makeRoute('/orgs/:orgId/users/:userId', (ctx) => {
      seenParams = ctx.params;
      return ctx.json({ ok: true });
    });

    const nativeHandler = createNativeRouteHandler(route, {
      makeContext: (req) => new UniversalWebContext(req),
      onError: async () => new Response('err', { status: 500 }),
    });

    const req = new Request('http://localhost/orgs/acme/users/42') as Request & {
      params?: Record<string, string | undefined>;
    };
    req.params = { orgId: 'acme', userId: undefined, extraIgnored: 'nope' };

    const res = await nativeHandler(req);
    expect(res.status).toBe(200);
    expect(seenParams).toBeDefined();
    expect(Object.getPrototypeOf(seenParams)).toBeNull();
    expect(seenParams!['orgId']).toBe('acme');
    expect('userId' in seenParams!).toBe(false);
    expect('extraIgnored' in seenParams!).toBe(false);
  });
});
