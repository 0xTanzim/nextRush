import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isRouteAuthPolicy,
  isAuthPolicyPreserved,
  readCanonicalAuthPolicy,
  readDataProperty,
  readDescriptorChain,
} from '../metadata.js';
import {
  normalizeRouteParityKey,
  normalizeRoutePattern,
  routeIdentityKey,
} from '../route-path.js';
import { isBodylessMethod, isMutatingMethod } from '../http.js';
import { isThenable } from '../thenable.js';
import {
  filterEffectiveStages,
  isStageEffectiveForMethod,
  markSkipOnBodyless,
  recordWrappedStageOrigins,
  stageWrapsOrigin,
} from '../executor.js';
import { StageEffects, StageKind, type Middleware, type RouteAuthPolicy, type StageIR } from '@nextrush/types';

describe('@nextrush/shared/metadata canonical descriptor & authPolicy contract', () => {
  it('reads own and inherited data properties safely without invoking getters', () => {
    let getterCalls = 0;
    const proto = { inherited: 'ok' };
    Object.defineProperty(proto, 'trap', {
      get() {
        getterCalls += 1;
        return 'boom';
      },
    });
    const child = Object.create(proto) as Record<string, unknown>;
    child.own = 42;

    expect(readDataProperty(child, 'own')).toBe(42);
    expect(readDataProperty(child, 'inherited')).toBe('ok');
    expect(readDataProperty(child, 'trap')).toBeUndefined();
    expect(getterCalls).toBe(0);

    const chain = readDescriptorChain(child, 'trap');
    expect(chain.status).toBe('found');
    if (chain.status === 'found') {
      expect(chain.isOwn).toBe(false);
      expect(typeof chain.descriptor.get).toBe('function');
    }
  });

  it('enforces prototype depth limit deterministically', () => {
    let cur: object = { authPolicy: 'authorized' };
    for (let i = 0; i < 18; i++) {
      cur = Object.create(cur) as object;
    }
    expect(readDescriptorChain(cur, 'authPolicy', 16).status).toBe('depth-exceeded');
    expect(readCanonicalAuthPolicy(cur)).toMatchObject({ status: 'hostile' });
  });

  it('classifies absent, valid, invalid, accessor, non-plain, and hostile Proxy metadata', () => {
    expect(readCanonicalAuthPolicy(undefined)).toEqual({ status: 'absent' });
    expect(readCanonicalAuthPolicy(null)).toEqual({ status: 'absent' });
    expect(readCanonicalAuthPolicy({})).toEqual({ status: 'absent' });
    expect(readCanonicalAuthPolicy({ authPolicy: 'authenticated' })).toEqual({
      status: 'valid',
      value: 'authenticated',
    });
    expect(readCanonicalAuthPolicy({ authPolicy: 'bogus' })).toMatchObject({
      status: 'invalid',
      raw: 'bogus',
    });

    for (const nonPlain of [[], new Date(), /a/, new Map(), new Set()]) {
      expect(readCanonicalAuthPolicy(nonPlain)).toMatchObject({ status: 'hostile' });
    }

    let calls = 0;
    const withGetter = Object.defineProperty({}, 'authPolicy', {
      get() {
        calls += 1;
        return 'public';
      },
    });
    expect(readCanonicalAuthPolicy(withGetter)).toMatchObject({
      status: 'accessor',
      isOwn: true,
    });
    expect(calls).toBe(0);

    const hostileProxy = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('proxy trap');
        },
      },
    );
    expect(readCanonicalAuthPolicy(hostileProxy)).toMatchObject({ status: 'hostile' });
  });

  it('enforces the canonical authPolicy preservation lattice across all policy pairs', () => {
    const policies: readonly RouteAuthPolicy[] = [
      'public',
      'authenticated',
      'authorized',
      'webhook-hmac',
    ];
    for (const p of policies) {
      expect(isRouteAuthPolicy(p)).toBe(true);
      expect(isAuthPolicyPreserved(p, p)).toBe(true);
      expect(isAuthPolicyPreserved(p, undefined)).toBe(false);
    }
    expect(isAuthPolicyPreserved('public', 'authenticated')).toBe(true);
    expect(isAuthPolicyPreserved('public', 'authorized')).toBe(true);
    expect(isAuthPolicyPreserved('public', 'webhook-hmac')).toBe(true);
    expect(isAuthPolicyPreserved('authenticated', 'authorized')).toBe(true);
    expect(isAuthPolicyPreserved('authenticated', 'public')).toBe(false);
    expect(isAuthPolicyPreserved('authorized', 'authenticated')).toBe(false);
    expect(isAuthPolicyPreserved('webhook-hmac', 'authenticated')).toBe(false);
    expect(isAuthPolicyPreserved('webhook-hmac', 'authorized')).toBe(false);
    expect(isAuthPolicyPreserved('webhook-hmac', 'public')).toBe(false);
  });
});

describe('@nextrush/shared/route-path canonical normalization & HEAD parity', () => {
  it('collapses repeated slashes and strips trailing slashes matching router semantics', () => {
    expect(normalizeRoutePattern('/Admin///Users///', { caseSensitive: false, strict: false })).toBe(
      '/admin/users',
    );
    expect(normalizeRoutePattern('/Admin///Users///', { caseSensitive: true, strict: false })).toBe(
      '/Admin/Users',
    );
    expect(normalizeRoutePattern('/admin///', { caseSensitive: true, strict: true })).toBe('/admin/');
    expect(normalizeRoutePattern('///', { caseSensitive: false, strict: false })).toBe('/');
    expect(routeIdentityKey('get', '/Admin//', { caseSensitive: false, strict: false })).toBe(
      'GET /admin',
    );
  });

  it('pairs renamed route params while preserving param constraints for HEAD parity', () => {
    const opts = { caseSensitive: true, strict: false };
    expect(normalizeRouteParityKey('/users/:id', opts)).toBe(
      normalizeRouteParityKey('/users/:userId', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>/posts/:slug<slug>', opts)).toBe(
      normalizeRouteParityKey('/users/:uid<int>/posts/:postSlug<slug>', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>', opts)).not.toBe(
      normalizeRouteParityKey('/users/:userId', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>', opts)).not.toBe(
      normalizeRouteParityKey('/users/:id<uuid>', opts),
    );
  });

  it('normalizes idempotently across arbitrary route-like paths (fast-check)', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'A', 'users', ':id', ':id<int>', '', '/'), { maxLength: 10 }),
        fc.boolean(),
        fc.boolean(),
        (parts, caseSensitive, strict) => {
          const raw = `/${parts.join('/')}`;
          const once = normalizeRoutePattern(raw, { caseSensitive, strict });
          const twice = normalizeRoutePattern(once, { caseSensitive, strict });
          expect(twice).toBe(once);
          expect(once.includes('//')).toBe(false);
        },
      ),
      { seed: 20261224, numRuns: 100 },
    );
  });
});

describe('@nextrush/shared http, thenable, and executor canonical helpers', () => {
  it('classifies mutating and bodyless HTTP methods consistently', () => {
    for (const m of ['POST', 'post', 'PUT', 'PATCH', 'DELETE', 'delete']) {
      expect(isMutatingMethod(m)).toBe(true);
    }
    for (const m of ['GET', 'HEAD', 'OPTIONS', 'TRACE', 'QUERY']) {
      expect(isMutatingMethod(m)).toBe(false);
    }
    expect(isBodylessMethod('DELETE')).toBe(false);
    expect(isBodylessMethod('TRACE')).toBe(true);
  });

  it('surfaces throwing then getters fail-closed in isThenable per Promise/A+ semantics', () => {
    const throwingThen = Object.defineProperty({}, 'then', {
      get() {
        throw new Error('hostile then');
      },
    });
    expect(() => isThenable(throwingThen)).toThrow('hostile then');
    expect(isThenable({ then: () => undefined })).toBe(true);
  });

  it('filters skipOnBodyless stages and tracks wrapped stage origins safely', () => {
    const bodyParserFn: Middleware = markSkipOnBodyless(async (_ctx, next) => next());
    const authFn: Middleware = async (_ctx, next) => next();
    const wrappedAuth: Middleware = async (ctx, next) => authFn(ctx, next);
    recordWrappedStageOrigins(wrappedAuth, [authFn], StageEffects.ENFORCES_AUTHN);

    const stages: StageIR[] = [
      { kind: StageKind.BODY, name: 'bodyParser', fn: bodyParserFn, skipOnBodyless: true },
      { kind: StageKind.GUARD, name: 'auth', fn: wrappedAuth, effects: StageEffects.ENFORCES_AUTHN },
    ];

    expect(isStageEffectiveForMethod(stages[0]!, 'GET')).toBe(false);
    expect(isStageEffectiveForMethod(stages[0]!, 'POST')).toBe(true);
    expect(filterEffectiveStages(stages, 'GET').map((s) => s.name)).toEqual(['auth']);
    expect(filterEffectiveStages(stages, 'POST').map((s) => s.name)).toEqual(['bodyParser', 'auth']);
    expect(stageWrapsOrigin(wrappedAuth, authFn)).toBe(true);
    expect(stageWrapsOrigin(authFn, wrappedAuth)).toBe(false);
  });
});
