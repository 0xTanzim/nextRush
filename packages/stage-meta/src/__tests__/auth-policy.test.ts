import { describe, expect, it } from 'vitest';
import type { RouteAuthPolicy } from '@nextrush/types';
import {
  isAuthPolicyPreserved,
  isRouteAuthPolicy,
  readCanonicalAuthPolicy,
} from '../auth-policy.js';

describe('canonical route authPolicy inspection and preservation lattice', () => {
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
      }
    );
    expect(readCanonicalAuthPolicy(hostileProxy)).toMatchObject({ status: 'hostile' });

    let deep: object = { authPolicy: 'authorized' };
    for (let i = 0; i < 18; i++) {
      deep = Object.create(deep) as object;
    }
    expect(readCanonicalAuthPolicy(deep)).toMatchObject({ status: 'hostile' });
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
