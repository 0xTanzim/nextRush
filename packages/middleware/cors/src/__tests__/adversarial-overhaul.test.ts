import { OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } from '@nextrush/http-codec/symbols';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { cors } from '../middleware.js';

function createMockCtx(method: string, origin: string | undefined, initialVary?: string) {
  const headers = new Map<string, string>();
  if (initialVary !== undefined) {
    headers.set('vary', initialVary);
  }

  const ctx = {
    method,
    path: '/api/data',
    headers: origin ? { origin } : {},
    get(name: string) {
      return name.toLowerCase() === 'origin' ? origin : undefined;
    },
    set(name: string, value: string | string[]) {
      headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : value);
      return ctx;
    },
    status: 200,
    body: undefined as unknown,
    next: async () => {},
    [OUTGOING_RESPONSE]: {
      getHeader(name: string) {
        return headers.get(name.toLowerCase());
      },
    },
    [SET_TRUSTED_HEADERS](names: readonly string[], values: readonly string[]) {
      for (let i = 0; i < names.length; i++) {
        headers.set(names[i]!.toLowerCase(), values[i]!);
      }
    },
  } as unknown as Context;

  return { ctx, headers };
}

describe('Adversarial overhaul — CORS Vary preservation, stateful RegExp & dynamic callback (AO-05)', () => {
  it('AO-05a: preserves pre-existing Vary header set by earlier middleware on static and wildcard origins', async () => {
    const mwStatic = cors({ origin: 'https://app.example.com' });
    const { ctx: c1, headers: h1 } = createMockCtx('GET', 'https://app.example.com', 'Accept-Encoding');
    await mwStatic(c1, async () => {});
    expect(h1.get('vary')).toBe('Accept-Encoding, Origin');

    const mwWildcard = cors({ origin: '*' });
    const { ctx: c2, headers: h2 } = createMockCtx('GET', 'https://other.example.com', 'Accept-Encoding');
    await mwWildcard(c2, async () => {});
    expect(h2.get('vary')).toBe('Accept-Encoding, Origin');

    const { ctx: c3, headers: h3 } = createMockCtx('GET', undefined, 'Accept-Encoding');
    await mwStatic(c3, async () => {});
    expect(h3.get('vary')).toBe('Accept-Encoding, Origin');
  });

  it('AO-05b: handles global /g and sticky /y RegExp origins deterministically without lastIndex alternation', async () => {
    const mw = cors({ origin: /^https:\/\/[a-z0-9-]+\.example\.com$/g });

    for (let i = 0; i < 4; i++) {
      const origin = `https://app${i}.example.com`;
      const { ctx, headers } = createMockCtx('GET', origin);
      await mw(ctx, async () => {});
      expect(headers.get('access-control-allow-origin')).toBe(origin);
    }
  });

  it('AO-05c: rejects wildcard "*" with credentials:true and CRLF injection returned by dynamic origin callback', async () => {
    const mwCreds = cors({
      credentials: true,
      origin: async () => '*',
    });
    const { ctx: c1, headers: h1 } = createMockCtx('GET', 'https://app.example.com');
    await mwCreds(c1, async () => {});
    expect(h1.get('access-control-allow-origin')).toBeUndefined();

    const mwCrlf = cors({
      origin: async () => 'https://app.example.com\r\nX-Injected: pwn',
    });
    const { ctx: c2, headers: h2 } = createMockCtx('GET', 'https://app.example.com');
    await mwCrlf(c2, async () => {});
    expect(h2.get('access-control-allow-origin')).toBeUndefined();
  });
});
