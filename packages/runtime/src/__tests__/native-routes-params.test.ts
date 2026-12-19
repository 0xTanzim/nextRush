import { describe, expect, it } from 'vitest';
import { RouteCaps, StageKind, type CompiledRouteIR, type Context } from '@nextrush/types';
import { createNativeRouteHandler } from '../native-routes';
import { UniversalWebContext } from '../universal-context';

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
  it('copies defined params into a null-prototype object and omits missing paramNames', async () => {
    let seenParams: Record<string, string> | undefined;
    const route = makeRoute('/orgs/:orgId/users/:userId', (ctx) => {
      seenParams = ctx.params;
      return ctx.json({ ok: true });
    });

    const nativeHandler = createNativeRouteHandler(route, {
      makeContext: (req) => new UniversalWebContext(req),
      onError: () => new Response('err', { status: 500 }),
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
