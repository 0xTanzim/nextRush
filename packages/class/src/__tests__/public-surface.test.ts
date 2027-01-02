import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AuthPolicy,
  GuardForbiddenError,
  GuardUnauthorizedError,
  Public,
  type RouteAuthPolicy,
} from '../index.js';

describe('@nextrush/class public surface (guard & auth policy exports)', () => {
  it('exports @AuthPolicy, @Public, GuardUnauthorizedError, GuardForbiddenError, and RouteAuthPolicy', () => {
    expect(typeof AuthPolicy).toBe('function');
    expect(typeof Public).toBe('function');
    expect(new GuardUnauthorizedError().status).toBe(401);
    expect(new GuardForbiddenError().status).toBe(403);
    expectTypeOf<RouteAuthPolicy>().toEqualTypeOf<
      'public' | 'optional' | 'authenticated' | 'authorized' | 'webhook-hmac'
    >();
  });
});
