import { describe, expect, it } from 'vitest';
import { csrf } from '../middleware.js';
import { generateToken } from '../token.js';

describe('csrf cookie quote stripping and exact-name matching', () => {
  it('accepts an RFC 6265 double-quoted cookie value matching the submitted header token', async () => {
    const secret = 'test-secret-0123456789abcdef012345';
    const token = await generateToken(secret);
    const mw = csrf({ secret, cookie: { name: '_csrf' }, sessionBinding: 'none', originCheck: false });

    const headers: Record<string, string> = {
      cookie: `other=1; _csrf="${token}"`,
      'x-csrf-token': token,
    };
    const ctx = {
      method: 'POST',
      path: '/submit',
      status: 200,
      headers,
      state: {},
      get(name: string) {
        return headers[name.toLowerCase()];
      },
      set() {},
      json() {},
      async readBody() {
        return undefined;
      },
    };

    let nextCalled = false;
    await mw(ctx as never, async () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
  });

  it('never matches a prefix-colliding cookie name ahead of the exact cookie', async () => {
    const secret = 'test-secret-0123456789abcdef012345';
    const realToken = await generateToken(secret);
    const mw = csrf({ secret, cookie: { name: 'csrf' }, sessionBinding: 'none', originCheck: false });

    const headers: Record<string, string> = {
      cookie: `csrf_old=ATTACKER; csrf=${realToken}`,
      'x-csrf-token': realToken,
    };
    const ctx = {
      method: 'POST',
      path: '/submit',
      status: 200,
      headers,
      state: {},
      get(name: string) {
        return headers[name.toLowerCase()];
      },
      set() {},
      json() {},
      async readBody() {
        return undefined;
      },
    };

    let nextCalled = false;
    await mw(ctx as never, async () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
  });
});
