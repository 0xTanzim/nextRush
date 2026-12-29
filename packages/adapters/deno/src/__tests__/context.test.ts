import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime/core')>();
  return {
    ...actual,
    getClientIp: vi.fn(actual.getClientIp),
  };
});

import { getClientIp } from '@nextrush/runtime/core';
import { DenoContext } from '../context';

const DIRECT_IP = '203.0.113.7';

const getClientIpMock = vi.mocked(getClientIp);

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  getClientIpMock.mockClear();
});

function createMockRequest(url = 'http://localhost/', init?: RequestInit): Request {
  return new Request(url, init);
}

describe('DenoContext', () => {
  describe('constructor', () => {
    it('should use connection info IP', () => {
      const request = createMockRequest('http://localhost/');
      const ctx = new DenoContext(request, { remoteAddr: { hostname: '192.168.1.100' } });
      expect(ctx.ip).toBe('192.168.1.100');
    });

    it('should extract IP from x-forwarded-for header when proxy is a hop count', () => {
      const request = createMockRequest('http://localhost/', {
        headers: { 'x-forwarded-for': '10.0.0.1, 10.0.0.2' },
      });
      const ctx = new DenoContext(request, undefined, 1);

      expect(ctx.ip).toBe('10.0.0.2');
    });

    it('ignores a client-authored x-real-ip when the hop count cannot be satisfied', () => {
      const request = createMockRequest('http://localhost/', {
        headers: { 'x-real-ip': '172.16.0.1' },
      });
      const ctx = new DenoContext(request, { remoteAddr: { hostname: DIRECT_IP } }, 1);

      expect(ctx.ip).toBe(DIRECT_IP);
    });

    it('should not trust proxy headers when proxy is false', () => {
      const request = createMockRequest('http://localhost/', {
        headers: { 'x-forwarded-for': '10.0.0.1', 'x-real-ip': '172.16.0.1' },
      });
      const ctx = new DenoContext(request);

      expect(ctx.ip).toBe('');
    });

    it('2.3 proxy: 1 (hop count) + no proxy header → directIp fallback', () => {
      const ctx = new DenoContext(createMockRequest('http://localhost/'), { remoteAddr: { hostname: DIRECT_IP } }, 1);
      expect(ctx.ip).toBe(DIRECT_IP);
    });

    it('2.5 proxy: false ignores x-forwarded-for / x-real-ip (returns connection address)', () => {
      const ctx = new DenoContext(
        createMockRequest('http://localhost/', { headers: { 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8' } }),
        { remoteAddr: { hostname: DIRECT_IP } },
        false
      );
      expect(ctx.ip).toBe(DIRECT_IP);
    });

    it('2.6 [trim] proxy: 1 (hop count) resolves via getClientIp on the first ctx.ip read, once', () => {
      const ctx = new DenoContext(createMockRequest('http://localhost/', { headers: { 'x-forwarded-for': '9.9.9.9' } }), { remoteAddr: { hostname: DIRECT_IP } }, 1);
      expect(getClientIpMock).not.toHaveBeenCalled();

      expect(ctx.ip).toBe('9.9.9.9');
      expect(ctx.ip).toBe('9.9.9.9');
      expect(getClientIpMock).toHaveBeenCalledTimes(1);
      expect(getClientIpMock).toHaveBeenCalledWith(expect.any(Request), DIRECT_IP, 1);
    });
  });

  describe('set()', () => {
    it('should accumulate multiple Set-Cookie headers', () => {
      const ctx = new DenoContext(createMockRequest('http://localhost/'));
      ctx.set('Set-Cookie', 'session=abc; Path=/');
      ctx.set('Set-Cookie', 'csrf=xyz; Path=/');

      const response = ctx.getResponse();
      const cookies = response.headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies).toContain('session=abc; Path=/');
      expect(cookies).toContain('csrf=xyz; Path=/');
    });

    it('should replace all Set-Cookie headers when array is passed', () => {
      const ctx = new DenoContext(createMockRequest('http://localhost/'));
      ctx.set('Set-Cookie', 'old=value; Path=/');
      ctx.set('Set-Cookie', ['new1=a; Path=/', 'new2=b; Path=/']);

      const response = ctx.getResponse();
      const cookies = response.headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies).toContain('new1=a; Path=/');
      expect(cookies).toContain('new2=b; Path=/');
    });

    it('should overwrite non-cookie headers on repeated set', () => {
      const ctx = new DenoContext(createMockRequest('http://localhost/'));
      ctx.set('X-Custom', 'first');
      ctx.set('X-Custom', 'second');

      const response = ctx.getResponse();
      expect(response.headers.get('X-Custom')).toBe('second');
    });
  });

  describe('json() eager response snapshot (IS_DENO)', () => {
    async function loadDenoContextModule() {
      vi.stubGlobal('Deno', {});
      vi.resetModules();
      const mod = await import('../context');
      return {
        DenoContextCtor: mod.DenoContext,
      };
    }

    it('serializes once and preserves pre-mutation snapshot when headers are added after ctx.json()', async () => {
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      let serializeCalls = 0;
      const payload = {
        a: 'initial',
        toJSON() {
          serializeCalls += 1;
          return { a: this.a };
        },
      };

      ctx.json(payload);
      payload.a = 'mutated';
      ctx.set('X-After', '1');

      const response = ctx.getResponse();
      expect(response.headers.get('X-After')).toBe('1');
      await expect(response.json()).resolves.toEqual({ a: 'initial' });
      expect(serializeCalls).toBe(1);
    });

    it('serializes once and preserves pre-mutation snapshot when _ensureRecord() is triggered', async () => {
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      let serializeCalls = 0;
      const payload = {
        a: 'initial',
        toJSON() {
          serializeCalls += 1;
          return { a: this.a };
        },
      };

      ctx.json(payload);
      payload.a = 'mutated';

      const record = (ctx as unknown as { _ensureRecord(): { body: string | null } })._ensureRecord();
      expect(record.body).toBe('{"a":"initial"}');
      expect(serializeCalls).toBe(1);
    });

    it('does not leak stale JSON body if serialization throws', async () => {
      const { DenoContextCtor } = await loadDenoContextModule();
      const first = new DenoContextCtor(createMockRequest('http://localhost/'));
      first.json({ a: 'first' });

      const second = new DenoContextCtor(createMockRequest('http://localhost/'));
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      expect(() => second.json(circular)).toThrow(TypeError);

      second.json({ ok: true });
      const record = (second as unknown as { _ensureRecord(): { body: string | null } })._ensureRecord();
      expect(record.body).toBe('{"ok":true}');
    });

    it('removes response headers cleanly via REMOVE_RESPONSE_HEADER_KEY on unified ResponseState', async () => {
      const { GET_RESPONSE_HEADER_KEY, REMOVE_RESPONSE_HEADER_KEY } = await import('@nextrush/http-codec/symbols');
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      ctx.set('X-Alpha', '1');
      ctx.set('X-Beta', '2');
      const carrier = ctx as unknown as Record<symbol, (name: string) => unknown>;
      expect(carrier[GET_RESPONSE_HEADER_KEY]!('x-alpha')).toBe('1');
      carrier[REMOVE_RESPONSE_HEADER_KEY]!('X-Alpha');
      carrier[REMOVE_RESPONSE_HEADER_KEY]!('X-Beta');
      expect(carrier[GET_RESPONSE_HEADER_KEY]!('x-alpha')).toBeUndefined();
      expect(carrier[GET_RESPONSE_HEADER_KEY]!('x-beta')).toBeUndefined();
      const res = ctx.getResponse();
      expect(res.headers.get('x-alpha')).toBeNull();
      expect(res.headers.get('x-beta')).toBeNull();
    });

    it('preserves overwrite and remove parity when more than 8 headers are set', async () => {
      const { GET_RESPONSE_HEADER_KEY, REMOVE_RESPONSE_HEADER_KEY } = await import('@nextrush/http-codec/symbols');
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      for (let i = 0; i < 15; i++) {
        ctx.set(`X-H-${i}`, `v${i}`);
      }
      ctx.set('x-h-3', 'updated-3');
      const carrier = ctx as unknown as Record<symbol, (name: string) => unknown>;
      expect((carrier[GET_RESPONSE_HEADER_KEY] as (n: string) => string | undefined)('X-H-3')).toBe(
        'updated-3'
      );
      (carrier[REMOVE_RESPONSE_HEADER_KEY] as (n: string) => void)('X-H-7');
      expect((carrier[GET_RESPONSE_HEADER_KEY] as (n: string) => string | undefined)('x-h-7')).toBeUndefined();
      expect((carrier[GET_RESPONSE_HEADER_KEY] as (n: string) => string | undefined)('x-h-14')).toBe('v14');
    });

    it('deduplicates SET_TRUSTED_HEADERS batches when subsequently overwritten by ctx.set()', async () => {
      const { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } = await import('@nextrush/http-codec/symbols');
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      for (let i = 0; i < 10; i++) {
        ctx.set(`X-Init-${i}`, `init-${i}`);
      }
      const batchNames = ['X-Batch-Alpha', 'X-Batch-Beta', 'X-Batch-Gamma'];
      const batchValues = ['a1', 'b1', 'c1'];
      const ctxAny = ctx as unknown as Record<symbol, (...args: unknown[]) => unknown>;
      (ctxAny[SET_TRUSTED_HEADERS] as (n: readonly string[], v: readonly string[]) => void)(
        batchNames,
        batchValues
      );
      ctx.set('x-batch-beta', 'b2');

      expect((ctxAny[GET_RESPONSE_HEADER_KEY] as (n: string) => string | undefined)('X-Batch-Beta')).toBe('b2');
      const extra = (
        ctxAny[OUTGOING_RESPONSE] as unknown as { extraHeaders(): readonly (readonly [string, string])[] }
      ).extraHeaders();
      const betaEntries = extra.filter(([k]) => k.toLowerCase() === 'x-batch-beta');
      expect(betaEntries).toHaveLength(1);
      expect(betaEntries[0]![1]).toBe('b2');
      expect(ctx.getResponse().headers.get('x-batch-beta')).toBe('b2');
    });

    it('deduplicates SET_TRUSTED_HEADERS batches crossing 8 headers on subsequent ctx.set() overwrites', async () => {
      const { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } = await import('@nextrush/http-codec/symbols');
      const { DenoContextCtor } = await loadDenoContextModule();
      const ctx = new DenoContextCtor(createMockRequest('http://localhost/'));
      for (let i = 0; i < 5; i++) {
        ctx.set(`X-Pre-${i}`, `p-${i}`);
      }
      const batchNames = ['X-Cross-0', 'X-Cross-1', 'X-Cross-2', 'X-Cross-3', 'X-Cross-4'];
      const batchValues = ['v0', 'v1', 'v2', 'v3', 'v4'];
      const ctxAny = ctx as unknown as Record<symbol, (...args: unknown[]) => unknown>;
      (ctxAny[SET_TRUSTED_HEADERS] as (n: readonly string[], v: readonly string[]) => void)(
        batchNames,
        batchValues
      );
      ctx.set('x-cross-2', 'updated');

      expect((ctxAny[GET_RESPONSE_HEADER_KEY] as (n: string) => string | undefined)('X-Cross-2')).toBe('updated');
      const extra = (
        ctxAny[OUTGOING_RESPONSE] as unknown as { extraHeaders(): readonly (readonly [string, string])[] }
      ).extraHeaders();
      expect(extra.filter(([k]) => k.toLowerCase() === 'x-cross-2')).toHaveLength(1);
    });
  });
});
