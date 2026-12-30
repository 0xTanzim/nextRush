import type { Context, Next } from '@nextrush/types';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { dispatchTestRequest } from './_test-fetch.js';
import {
  bodyParser,
  BodyParserError,
  bufferToString,
  concatBuffers,
  formatBytes,
  json,
  matchContentType,
  normalizeCharset,
  parseLimit,
  parseUrlEncoded,
  raw,
  safeDecodeURIComponent,
  setNestedValue,
  text,
  urlencoded,
  type BodyParserContext,
  type VerifyCallback,
} from '../index';

type MockContext = Omit<Context, 'headers'> & {
  headers: Record<string, string | undefined>;
  rawBody?: Buffer | Uint8Array;
};

function createBodySource(body?: string | Buffer): BodyParserContext['bodySource'] {
  let consumed = false;
  const buf =
    body !== undefined
      ? typeof body === 'string'
        ? new TextEncoder().encode(body)
        : new Uint8Array(body)
      : new Uint8Array(0);

  return {
    async text() {
      consumed = true;
      return typeof body === 'string' ? body : new TextDecoder().decode(buf);
    },
    async buffer() {
      consumed = true;
      return buf;
    },
    async json<T>() {
      consumed = true;
      return JSON.parse(new TextDecoder().decode(buf)) as T;
    },
    get consumed() {
      return consumed;
    },
    get contentLength() {
      return undefined;
    },
    get contentType() {
      return undefined;
    },
  };
}

function createMockContext(
  method = 'POST',
  contentType?: string,
  body?: string | Buffer,
  contentLength?: number
): MockContext {
  const headers: Record<string, string | undefined> = {};

  if (contentType) {
    headers['content-type'] = contentType;
  }
  if (contentLength !== undefined) {
    headers['content-length'] = String(contentLength);
  } else if (body) {
    headers['content-length'] = String(Buffer.byteLength(body));
  }

  return {
    method,
    path: '/',
    headers,
    bodySource: createBodySource(body),
  } as unknown as MockContext;
}

describe('json middleware', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  describe('basic parsing', () => {
    it('should parse JSON body', async () => {
      const ctx = createMockContext('POST', 'application/json', '{"name":"John"}');
      await json()(ctx, next);

      expect(ctx.body).toEqual({ name: 'John' });
      expect(next).toHaveBeenCalledOnce();

      const arrayCtx = createMockContext('POST', 'application/json', '[1, 2, 3]');
      await json()(arrayCtx, next);
      expect(arrayCtx.body).toEqual([1, 2, 3]);
    });

    it('should handle empty body', async () => {
      const ctx = createMockContext('POST', 'application/json', '');
      await json()(ctx, next);

      expect(ctx.body).toBeUndefined();
    });

  });

  describe('skip conditions', () => {
    it('should skip non-JSON content types', async () => {
      const ctx = createMockContext('POST', 'text/plain', '{"name":"John"}');
      await json()(ctx, next);

      expect(ctx.body).toBeUndefined();

      const noCtCtx = createMockContext('POST', undefined, '{"name":"John"}');
      await json()(noCtCtx, next);
      expect(noCtCtx.body).toBeUndefined();
    });
  });

  describe('content-type matching', () => {
    it('should parse application/json', async () => {
      const ctx = createMockContext('POST', 'application/json', '{}');
      await json()(ctx, next);

      expect(ctx.body).toEqual({});

      const charsetCtx = createMockContext('POST', 'application/json; charset=utf-8', '{}');
      await json()(charsetCtx, next);
      expect(charsetCtx.body).toEqual({});
    });

    it('should support custom content types', async () => {
      const ctx = createMockContext('POST', 'application/vnd.api+json', '{}');
      await json({ type: 'application/vnd.api+json' })(ctx, next);

      expect(ctx.body).toEqual({});
    });

    it('should support array of content types', async () => {
      const middleware = json({ type: ['application/json', 'text/json'] });

      const ctx1 = createMockContext('POST', 'application/json', '{}');
      await middleware(ctx1, next);
      expect(ctx1.body).toEqual({});

      const ctx2 = createMockContext('POST', 'text/json', '{}');
      await middleware(ctx2, next);
      expect(ctx2.body).toEqual({});
    });
  });

  describe('options', () => {
    it('should use reviver function', async () => {
      const ctx = createMockContext('POST', 'application/json', '{"date":"2023-01-01"}');
      await json({
        reviver: (key, value) => {
          if (key === 'date') return new Date(value as string);
          return value;
        },
      })(ctx, next);

      expect((ctx.body as Record<string, unknown>).date).toBeInstanceOf(Date);
    });
  });

  describe('strict mode', () => {
    it('should allow primitives when strict=false', async () => {
      const ctx = createMockContext('POST', 'application/json', '"hello"');
      await json({ strict: false })(ctx, next);

      expect(ctx.body).toBe('hello');
    });
  });

  it('should work without next function', async () => {
    const ctx = createMockContext('POST', 'application/json', '{}');
    await (json() as (ctx: Context, next?: Next) => void | Promise<void>)(ctx);
    expect(ctx.body).toEqual({});
  });
});

describe('urlencoded middleware', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  describe('basic parsing', () => {
    it('should parse URL-encoded body', async () => {
      const ctx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'name=John&age=30'
      );
      await urlencoded()(ctx, next);

      expect(ctx.body).toEqual({ name: 'John', age: '30' });
    });

    it('should handle empty body', async () => {
      const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', '');
      await urlencoded()(ctx, next);

      expect(ctx.body).toEqual({});
    });

    it('should decode URL-encoded values', async () => {
      const cases: readonly (readonly [string, Record<string, string>])[] = [
        ['message=Hello%20World', { message: 'Hello World' }],
        ['message=Hello+World', { message: 'Hello World' }],
        ['email=test%40example.com', { email: 'test@example.com' }],
      ];
      for (const [body, expected] of cases) {
        const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', body);
        await urlencoded()(ctx, next);
        expect(ctx.body).toEqual(expected);
      }
    });
  });

  describe('array handling', () => {
    it('should handle duplicate keys as arrays', async () => {
      const ctx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'color=red&color=blue'
      );
      await urlencoded()(ctx, next);

      expect(ctx.body).toEqual({ color: ['red', 'blue'] });

      const flatCtx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'color=red&color=blue&color=green'
      );
      await urlencoded({ extended: false })(flatCtx, next);
      expect((flatCtx.body as Record<string, unknown>)['color']).toEqual([
        'red',
        'blue',
        'green',
      ]);
    });
  });

  describe('extended mode', () => {
    it('should parse nested objects when extended=true', async () => {
      const ctx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'user[name]=John&user[age]=30'
      );
      await urlencoded({ extended: true })(ctx, next);

      expect(ctx.body).toEqual({ user: { name: 'John', age: '30' } });

      const arrayCtx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'items[0]=a&items[1]=b'
      );
      await urlencoded({ extended: true })(arrayCtx, next);
      expect(arrayCtx.body).toEqual({ items: ['a', 'b'] });
    });

    it('should not parse nested objects when extended=false', async () => {
      const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', 'user[name]=John');
      await urlencoded({ extended: false })(ctx, next);

      expect(ctx.body).toEqual({ 'user[name]': 'John' });
    });
  });

  describe('options', () => {
    it('should store raw body when rawBody=true', async () => {
      const body = 'name=John';
      const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', body);
      await urlencoded({ rawBody: true })(ctx, next);

      expect(ctx.rawBody).toEqual(Buffer.from(body));
    });
  });

  describe('skip conditions', () => {
    it('should skip GET requests', async () => {
      const ctx = createMockContext('GET', 'application/x-www-form-urlencoded');
      await urlencoded()(ctx, next);

      expect(ctx.body).toBeUndefined();

      const wrongTypeCtx = createMockContext('POST', 'application/json', 'name=John');
      await urlencoded()(wrongTypeCtx, next);
      expect(wrongTypeCtx.body).toBeUndefined();
    });
  });
});

describe('text middleware', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should parse text body', async () => {
    const ctx = createMockContext('POST', 'text/plain', 'Hello World');
    await text()(ctx, next);

    expect(ctx.body).toBe('Hello World');

    const skipCtx = createMockContext('POST', 'application/json', 'hello');
    await text()(skipCtx, next);
    expect(skipCtx.body).toBeUndefined();
  });

  it('should handle empty body', async () => {
    const ctx = createMockContext('POST', 'text/plain', '');
    await text()(ctx, next);

    expect(ctx.body).toBe('');
  });

  it('should store raw body when rawBody=true', async () => {
    const body = 'Hello';
    const ctx = createMockContext('POST', 'text/plain', body);
    await text({ rawBody: true })(ctx, next);

    expect(ctx.rawBody).toEqual(Buffer.from(body));
  });
});

describe('raw middleware', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should parse raw body as Buffer', async () => {
    const data = Buffer.from([0x00, 0x01, 0x02]);
    const ctx = createMockContext('POST', 'application/octet-stream', data);
    await raw()(ctx, next);

    expect(ctx.body).toBeInstanceOf(Buffer);
    expect(ctx.body).toEqual(data);

    const skipCtx = createMockContext('POST', 'application/json', '{}');
    await raw()(skipCtx, next);
    expect(skipCtx.body).toBeUndefined();

    const customCtx = createMockContext('POST', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await raw({ type: 'image/png' })(customCtx, next);
    expect(customCtx.body).toBeInstanceOf(Buffer);
  });

});

describe('bodyParser middleware', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should allow disabling JSON parsing', async () => {
    const ctx = createMockContext('POST', 'application/json', '{}');
    await bodyParser({ json: false })(ctx, next);

    expect(ctx.body).toBeUndefined();

    const formCtx = createMockContext('POST', 'application/x-www-form-urlencoded', 'name=John');
    await bodyParser({ urlencoded: false })(formCtx, next);
    expect(formCtx.body).toBeUndefined();
  });

});

describe('edge cases', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should handle wildcard content type', async () => {
    const ctx = createMockContext('POST', 'application/json', '{}');
    await json({ type: '*/*' })(ctx, next);

    expect(ctx.body).toEqual({});

    const prefixCtx = createMockContext('POST', 'application/vnd.api+json', '{}');
    await json({ type: 'application/*' })(prefixCtx, next);
    expect(prefixCtx.body).toEqual({});
  });

  it('should handle key without value in URL-encoded', async () => {
    const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', 'flag');
    await urlencoded()(ctx, next);

    expect(ctx.body).toEqual({ flag: '' });
  });

});

describe('Security: Prototype Pollution Prevention', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  describe('URL-encoded prototype pollution', () => {
    it('should reject __proto__ key', async () => {
      const payloads = [
        '__proto__[polluted]=true',
        'constructor[prototype][polluted]=true',
        'prototype[polluted]=true',
        'a[b][__proto__][polluted]=true',
        '__proto__%5Bpolluted%5D=true',
      ];
      for (const payload of payloads) {
        const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', payload);
        await expect(urlencoded({ extended: true })(ctx, next)).rejects.toMatchObject({
          code: 'INVALID_PARAMETER',
          status: 400,
        });
      }
    });

    it('should not pollute Object.prototype', async () => {
      const originalProto = Object.prototype;
      const ctx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        '__proto__[polluted]=true'
      );

      try {
        await urlencoded({ extended: true })(ctx, next);
      } catch (err) {
        expect(err).toBeInstanceOf(BodyParserError);
      }

      expect(Object.prototype).toBe(originalProto);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    });
  });

  describe('JSON prototype pollution', () => {
    it('rejects unescaped __proto__ and constructor/prototype keys with 400 INVALID_JSON', async () => {
      const ctx = createMockContext('POST', 'application/json', '{"__proto__":{"polluted":true}}');

      await expect(json()(ctx, next)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_JSON',
      });
      expect(next).not.toHaveBeenCalled();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);

      const nestedCtx = createMockContext(
        'POST',
        'application/json',
        '{"a":{"constructor":{"prototype":{"polluted":true}}}}'
      );
      await expect(json()(nestedCtx, next)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_JSON',
      });
      expect(next).not.toHaveBeenCalled();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    });
  });
});

describe('Security: DoS Prevention', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  describe('Parameter limits', () => {
    it('should reject too many URL-encoded parameters', async () => {
      const params = Array.from({ length: 1001 }, (_, i) => `k${i}=v`).join('&');
      const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', params);

      await expect(urlencoded({ parameterLimit: 1000 })(ctx, next)).rejects.toMatchObject({
        code: 'TOO_MANY_PARAMETERS',
        status: 413,
      });

      const codeCtx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'a=1&b=2&c=3&d=4&e=5&f=6'
      );
      await expect(urlencoded({ parameterLimit: 3 })(codeCtx, next)).rejects.toMatchObject({
        code: 'TOO_MANY_PARAMETERS',
      });
    });

  });

  describe('Nesting depth limits', () => {
    it('should reject deeply nested URL-encoded', async () => {
      const ctx = createMockContext(
        'POST',
        'application/x-www-form-urlencoded',
        'a[b][c][d][e][f][g]=deep'
      );

      await expect(urlencoded({ extended: true, depth: 3 })(ctx, next)).rejects.toMatchObject({
        code: 'DEPTH_EXCEEDED',
        status: 400,
      });
    });

    it('should allow nesting within depth limit', async () => {
      const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', 'a[b][c]=value');

      await urlencoded({ extended: true, depth: 5 })(ctx, next);
      expect(ctx.body).toEqual({ a: { b: { c: 'value' } } });
    });
  });
});

describe('Error Handling: Malformed Input', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  describe('Invalid JSON', () => {
    it('should reject truncated JSON', async () => {
      const payloads = [
        '{"name":',
        '{"name":"John",}',
        "{'name':'John'}",
        '{"name":"John"/* comment */}',
        '{"name":undefined}',
        'not json',
      ];
      for (const payload of payloads) {
        const ctx = createMockContext('POST', 'application/json', payload);
        await expect(json()(ctx, next)).rejects.toMatchObject({
          code: 'INVALID_JSON',
          status: 400,
        });
      }
    });
  });

  describe('Invalid URL-encoded', () => {
    it('should handle malformed percent encoding gracefully', async () => {
      const cases: readonly (readonly [string, Record<string, string>])[] = [
        ['name=%ZZ', { name: '%ZZ' }],
        ['name=test%2', { name: 'test%2' }],
        ['=value', {}],
        ['key=value=with=equals', { key: 'value=with=equals' }],
      ];
      for (const [body, expected] of cases) {
        const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', body);
        await urlencoded()(ctx, next);
        expect(ctx.body).toEqual(expected);
      }
    });
  });
});

describe('Charset Handling', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should parse utf-8 charset', async () => {
    const emojiCtx = createMockContext('POST', 'application/json; charset=utf-8', '{"emoji":"🚀"}');
    await json()(emojiCtx, next);
    expect((emojiCtx.body as Record<string, string>).emoji).toBe('🚀');

    const upperCtx = createMockContext('POST', 'application/json; charset=UTF-8', '{"name":"Test"}');
    await json()(upperCtx, next);
    expect(upperCtx.body).toEqual({ name: 'Test' });

    const defaultCtx = createMockContext('POST', 'text/plain', 'Hello 世界');
    await text({ defaultCharset: 'utf-8' })(defaultCtx, next);
    expect(defaultCtx.body).toBe('Hello 世界');

    const latinCtx = createMockContext(
      'POST',
      'text/plain; charset=latin1',
      Buffer.from('Caf\xe9', 'latin1')
    );
    await text()(latinCtx, next);
    expect(latinCtx.body).toBe('Café');
    expect(Array.from(latinCtx.body as string, (c) => c.codePointAt(0))).toEqual([67, 97, 102, 233]);

    const asciiCtx = createMockContext('POST', 'text/plain; charset=ascii', 'Hello World');
    await text()(asciiCtx, next);
    expect(asciiCtx.body).toBe('Hello World');
  });
});

describe('Special Characters', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should handle JSON with unicode', async () => {
    const unicodeCtx = createMockContext('POST', 'application/json', '{"name":"日本語","emoji":"🎉"}');
    await json()(unicodeCtx, next);
    expect((unicodeCtx.body as Record<string, string>).name).toBe('日本語');
    expect((unicodeCtx.body as Record<string, string>).emoji).toBe('🎉');

    const escapedCtx = createMockContext(
      'POST',
      'application/json',
      '{"name":"\\u0048\\u0065\\u006c\\u006c\\u006f"}'
    );
    await json()(escapedCtx, next);
    expect((escapedCtx.body as Record<string, string>).name).toBe('Hello');

    const newlineCtx = createMockContext('POST', 'application/json', '{"text":"line1\\nline2"}');
    await json()(newlineCtx, next);
    expect((newlineCtx.body as Record<string, string>).text).toBe('line1\nline2');

    const tabCtx = createMockContext('POST', 'application/json', '{"text":"col1\\tcol2"}');
    await json()(tabCtx, next);
    expect((tabCtx.body as Record<string, string>).text).toBe('col1\tcol2');

    const formCtx = createMockContext(
      'POST',
      'application/x-www-form-urlencoded',
      'name=%E6%97%A5%E6%9C%AC%E8%AA%9E'
    );
    await urlencoded()(formCtx, next);
    expect((formCtx.body as Record<string, string>).name).toBe('日本語');
  });
});

describe('Content-Type Matching', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should match application/vnd.api+json when explicitly configured', async () => {
    const vendorCtx = createMockContext('POST', 'application/vnd.api+json', '{"data":[]}');
    await json({ type: ['application/json', 'application/vnd.api+json'] })(vendorCtx, next);
    expect(vendorCtx.body).toEqual({ data: [] });

    const paramsCtx = createMockContext(
      'POST',
      'application/json; charset=utf-8; boundary=something',
      '{"test":true}'
    );
    await json()(paramsCtx, next);
    expect(paramsCtx.body).toEqual({ test: true });

    const upperCtx = createMockContext('POST', 'APPLICATION/JSON', '{"upper":true}');
    await json()(upperCtx, next);
    expect(upperCtx.body).toEqual({ upper: true });

    const partialCtx = createMockContext('POST', 'application/jsonx', '{"test":true}');
    await json()(partialCtx, next);
    expect(partialCtx.body).toBeUndefined();
  });
});

describe('Combined Parser: Content-Type Routing', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should route JSON correctly', async () => {
    const jsonCtx = createMockContext('POST', 'application/json', '{"from":"json"}');
    await bodyParser()(jsonCtx, next);
    expect(jsonCtx.body).toEqual({ from: 'json' });

    const formCtx = createMockContext(
      'POST',
      'application/x-www-form-urlencoded',
      'from=urlencoded'
    );
    await bodyParser()(formCtx, next);
    expect(formCtx.body).toEqual({ from: 'urlencoded' });
  });

  it('should route text when enabled', async () => {
    const textCtx = createMockContext('POST', 'text/plain', 'plain text');
    await bodyParser({ text: { limit: '1mb' } })(textCtx, next);
    expect(textCtx.body).toBe('plain text');

    const buffer = Buffer.from([0x01, 0x02, 0x03]);
    const rawCtx = createMockContext('POST', 'application/octet-stream', buffer);
    await bodyParser({ raw: { limit: '1mb' } })(rawCtx, next);
    expect(rawCtx.body).toEqual(buffer);

    const customCtx = createMockContext('POST', 'application/vnd.custom+json', '{"custom":true}');
    await bodyParser({ json: { type: ['application/vnd.custom+json'] } })(customCtx, next);
    expect(customCtx.body).toEqual({ custom: true });
  });
});

describe('HTTP Method Handling', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it.each(['POST', 'PUT', 'PATCH'])('should parse %s requests', async (method) => {
    const ctx = createMockContext(method, 'application/json', '{"method":"' + method + '"}');
    await json()(ctx, next);
    expect((ctx.body as Record<string, string>).method).toBe(method);
  });

  it.each(['GET', 'HEAD', 'OPTIONS', 'TRACE'])('should skip %s requests', async (method) => {
    const ctx = createMockContext(method, 'application/json', '{"method":"' + method + '"}');
    await json()(ctx, next);
    expect(ctx.body).toBeUndefined();
  });
});

describe('Raw Body Preservation', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should preserve exact bytes', async () => {
    const body = '{"spaces":"  test  "}';
    const ctx = createMockContext('POST', 'application/json', body);

    await json({ rawBody: true })(ctx, next);

    expect(ctx.rawBody?.toString()).toBe(body);
  });

});

describe('JSON maxDepth', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should accept JSON within depth limit', async () => {
    const data = { a: { b: { c: 'ok' } } };
    const ctx = createMockContext('POST', 'application/json', JSON.stringify(data));
    await json({ maxDepth: 5 })(ctx, next);

    expect(ctx.body).toEqual(data);

    const flatCtx = createMockContext('POST', 'application/json', JSON.stringify([1, 2, 3, 4, 5]));
    await json({ maxDepth: 1 })(flatCtx, next);
    expect(flatCtx.body).toEqual([1, 2, 3, 4, 5]);
  });

  it('should reject JSON exceeding depth limit', async () => {
    const data = { a: { b: { c: { d: { e: { f: 'deep' } } } } } };
    const ctx = createMockContext('POST', 'application/json', JSON.stringify(data));

    await expect(json({ maxDepth: 3 })(ctx, next)).rejects.toThrow('depth exceeded');

    const arrayCtx = createMockContext('POST', 'application/json', JSON.stringify([[[['too deep']]]]));
    await expect(json({ maxDepth: 2, strict: false })(arrayCtx, next)).rejects.toThrow('depth exceeded');
  });

  it('should allow unlimited depth when maxDepth is not set', async () => {
    let nested: Record<string, unknown> = { value: 'deep' };
    for (let i = 0; i < 50; i++) {
      nested = { child: nested };
    }
    const ctx = createMockContext('POST', 'application/json', JSON.stringify(nested));

    await json()(ctx, next);
    expect(ctx.body).toEqual(nested);
    let deepest: unknown = ctx.body;
    for (let i = 0; i < 50; i++) {
      deepest = (deepest as Record<string, unknown>).child;
    }
    expect(deepest).toEqual({ value: 'deep' });
  });

});

describe('Verify callback', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should call verify with body buffer for json', async () => {
    const cases = [
      {
        setup: () => createMockContext('POST', 'application/json', '{"name":"test"}'),
        run: (ctx: MockContext, spy: VerifyCallback) => json({ verify: spy })(ctx, next),
        assertArgs: true,
      },
      {
        setup: () => createMockContext('POST', 'application/x-www-form-urlencoded', 'key=value'),
        run: (ctx: MockContext, spy: VerifyCallback) => urlencoded({ verify: spy })(ctx, next),
        assertArgs: true,
      },
      {
        setup: () => createMockContext('POST', 'text/plain', 'hello'),
        run: (ctx: MockContext, spy: VerifyCallback) => text({ verify: spy })(ctx, next),
        assertArgs: false,
      },
      {
        setup: () =>
          createMockContext('POST', 'application/octet-stream', Buffer.from([0x01, 0x02])),
        run: (ctx: MockContext, spy: VerifyCallback) => raw({ verify: spy })(ctx, next),
        assertArgs: false,
      },
    ];
    for (const testCase of cases) {
      const verifySpy = vi.fn<VerifyCallback>();
      const ctx = testCase.setup();
      await testCase.run(ctx, verifySpy);
      expect(verifySpy).toHaveBeenCalledOnce();
      if (testCase.assertArgs) {
        expect(verifySpy).toHaveBeenCalledWith(ctx, expect.any(Buffer), 'utf-8');
      }
    }
  });

  it('should reject body when verify throws for json', async () => {
    const verify = () => {
      throw new Error('Verify failed');
    };
    const ctx = createMockContext('POST', 'application/json', '{"name":"test"}');

    await expect(json({ verify })(ctx, next)).rejects.toThrow('Verify failed');
  });

  it('should call verify once for empty body with 0-byte buffer', async () => {
    const verifySpy = vi.fn();
    const ctx = createMockContext('POST', 'application/json', '');

    await json({ verify: verifySpy })(ctx, next);

    expect(verifySpy).toHaveBeenCalledOnce();
    const [, rawBuf, encoding] = verifySpy.mock.calls[0]!;
    expect((rawBuf as Uint8Array).byteLength).toBe(0);
    expect(encoding).toBe('utf-8');
  });

  it('should support async verify', async () => {
    const verify = vi.fn().mockResolvedValue(undefined);
    const ctx = createMockContext('POST', 'application/json', '{"name":"test"}');

    await json({ verify })(ctx, next);

    expect(verify).toHaveBeenCalledOnce();
    expect(ctx.body).toEqual({ name: 'test' });
  });

});

describe('Null-prototype objects (URL-encoded)', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('exposes no Object.prototype in its chain', async () => {
    const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', 'key=value');
    await urlencoded()(ctx, next);

    const body = ctx.body as Record<string, unknown>;
    expect(body).toHaveProperty('key', 'value');
    let proto: unknown = Object.getPrototypeOf(body);
    let hops = 0;
    while (proto !== null) {
      expect(proto).not.toBe(Object.prototype);
      proto = Object.getPrototypeOf(proto as object);
      expect(++hops).toBeLessThan(10);
    }
    expect(body instanceof Object).toBe(false);

    const nestedCtx = createMockContext('POST', 'application/x-www-form-urlencoded', 'user[name]=Bob');
    await urlencoded({ extended: true })(nestedCtx, next);
    const nestedBody = nestedCtx.body as Record<string, unknown>;
    expect(nestedBody instanceof Object).toBe(false);
    const user = nestedBody['user'] as Record<string, unknown>;
    expect(user instanceof Object).toBe(false);
  });

});

describe('MAX_DEPTH increased to 20', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should allow nesting depth up to 20 by default', async () => {
    const keys = 'abcdefghijklmno'.split('');
    const key = keys.map((k, i) => (i === 0 ? k : `[${k}]`)).join('');
    const ctx = createMockContext('POST', 'application/x-www-form-urlencoded', `${key}=value`);

    await urlencoded({ extended: true })(ctx, next);
    expect(next).toHaveBeenCalledOnce();

    const deepKeys = 'abcdefghijklmnopqrstuvwxy'.split('');
    const deepKey = deepKeys.map((k, i) => (i === 0 ? k : `[${k}]`)).join('');
    const deepCtx = createMockContext(
      'POST',
      'application/x-www-form-urlencoded',
      `${deepKey}=value`
    );
    await expect(urlencoded({ extended: true })(deepCtx, next)).rejects.toThrow('depth');
  });
});

describe('parseLimit utility', () => {
  it('should return numeric value as-is', () => {
    expect(parseLimit(1024, 100)).toBe(1024);
    expect(parseLimit('10kb', 100)).toBe(10 * 1024);
    expect(parseLimit('2mb', 100)).toBe(2 * 1024 * 1024);
    expect(parseLimit('1gb', 100)).toBe(1 * 1024 * 1024 * 1024);
    expect(parseLimit('500b', 100)).toBe(500);
    expect(parseLimit('2048', 100)).toBe(2048);
    expect(parseLimit(undefined, 500)).toBe(500);
    expect(parseLimit('1KB', 100)).toBe(1024);
    expect(parseLimit('1Mb', 100)).toBe(1024 * 1024);
    expect(parseLimit('1.5kb', 100)).toBe(Math.floor(1.5 * 1024));
  });

  it('throws TypeError for invalid limit strings instead of silently falling back (AX/DX)', () => {
    expect(() => parseLimit('5TB', 100)).toThrow(TypeError);
    expect(() => parseLimit('500bad', 100)).toThrow(TypeError);
    expect(() => parseLimit('-10kb', 100)).toThrow(TypeError);
    expect(() => parseLimit('', 100)).toThrow(TypeError);
    expect(() => parseLimit(NaN, 100)).toThrow(TypeError);
    expect(() => parseLimit(-1, 100)).toThrow(TypeError);
    expect(() => parseLimit(Infinity, 100)).toThrow(TypeError);
  });
});

describe('formatBytes utility', () => {
  it('should format 0 bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(100)).toBe('100 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatBytes(1536)).toBe('1.50 KB');
  });
});

describe('concatBuffers utility', () => {
  it('should concatenate empty array', () => {
    const result = concatBuffers([], 0);
    expect(result.length).toBe(0);
  });

  it('should concatenate single buffer', () => {
    const buf = Buffer.from('hello');
    const result = concatBuffers([buf], buf.length);
    expect(Buffer.from(result).toString()).toBe('hello');
  });

  it('should concatenate multiple buffers', () => {
    const bufs = [Buffer.from('hello'), Buffer.from(' '), Buffer.from('world')];
    const totalLength = bufs.reduce((s, b) => s + b.length, 0);
    const result = concatBuffers(bufs, totalLength);
    expect(Buffer.from(result).toString()).toBe('hello world');
  });
});

describe('bufferToString utility', () => {
  it('should decode utf-8 buffer', () => {
    const buf = Buffer.from('hello world');
    expect(bufferToString(buf, 'utf-8')).toBe('hello world');
    expect(bufferToString(Buffer.from('café', 'latin1'), 'latin1')).toBe('café');
    expect(bufferToString(Buffer.from('test', 'ascii'), 'ascii')).toBe('test');
    expect(bufferToString(Buffer.alloc(0), 'utf-8')).toBe('');
  });
});

describe('matchContentType utility', () => {
  it('should match exact content types', () => {
    expect(matchContentType('application/json', ['application/json'])).toBe(true);
    expect(matchContentType('application/json; charset=utf-8', ['application/json'])).toBe(true);
    expect(matchContentType('text/plain', ['text/*'])).toBe(true);
    expect(matchContentType('text/html', ['text/*'])).toBe(true);
    expect(matchContentType('application/json', ['*/*'])).toBe(true);
    expect(matchContentType('text/plain', ['*/*'])).toBe(true);
    expect(matchContentType('text/html', ['application/json', 'text/html', 'text/plain'])).toBe(
      true
    );
    expect(matchContentType('image/png', ['image/*'])).toBe(true);
    expect(matchContentType('image/jpeg', ['image/*'])).toBe(true);
  });

  it('should not match different content types', () => {
    expect(matchContentType('text/plain', ['application/json'])).toBe(false);
    expect(matchContentType('textual/custom', ['text/*'])).toBe(false);
    expect(matchContentType(undefined, ['application/json'])).toBe(false);
    expect(matchContentType('', ['application/json'])).toBe(false);
    expect(matchContentType('imaginary/thing', ['image/*'])).toBe(false);
  });
});

describe('normalizeCharset utility', () => {
  it('should normalize utf-8 variants', () => {
    expect(normalizeCharset('utf-8', 'utf-8')).toBe('utf-8');
    expect(normalizeCharset('UTF-8', 'utf-8')).toBe('utf-8');
    expect(normalizeCharset('latin1', 'utf-8')).toBe('latin1');
    expect(normalizeCharset('windows-1252', 'utf-8')).toBe('utf-8');
    expect(normalizeCharset('', 'utf-8')).toBe('utf-8');
  });
});

describe('safeDecodeURIComponent utility', () => {
  it('should decode normal URI components', () => {
    expect(safeDecodeURIComponent('hello%20world')).toBe('hello world');
    expect(safeDecodeURIComponent('hello+world')).toBe('hello world');
  });

  it('should return original for malformed sequences', () => {
    expect(safeDecodeURIComponent('%E0%A4%A')).toBe('%E0%A4%A');
    expect(safeDecodeURIComponent('')).toBe('');
  });
});

describe('setNestedValue utility', () => {
  it('should set simple key-value', () => {
    const obj = Object.create(null);
    setNestedValue(obj, 'key', 'value', 10);
    expect(obj.key).toBe('value');

    const nestedObj = Object.create(null);
    setNestedValue(nestedObj, 'user[name]', 'John', 10);
    expect(nestedObj.user.name).toBe('John');
  });

  it('should reject array index >= 1000', () => {
    const obj = Object.create(null);
    setNestedValue(obj, 'items[1000]', 'value', 10);
    expect(obj.items?.[1000]).toBeUndefined();

    const acceptedObj = Object.create(null);
    setNestedValue(acceptedObj, 'items[999]', 'value', 10);
    expect(acceptedObj.items[999]).toBe('value');

    const negativeObj = Object.create(null) as Record<string, unknown>;
    setNestedValue(negativeObj, 'items[-1]', 'value', 10);
    expect(negativeObj.items).toEqual({ '-1': 'value' });
    expect(Array.isArray(negativeObj.items)).toBe(false);
    expect((negativeObj.items as Record<string, unknown>)['-1']).toBe('value');
  });

  it('should reject prototype pollution keys', () => {
    const obj = Object.create(null) as Record<string, unknown>;
    expect(() => setNestedValue(obj, '__proto__', 'polluted', 10)).toThrow();
    expect(() => setNestedValue(obj, 'constructor', 'polluted', 10)).toThrow();
  });

  it('should enforce depth limit', () => {
    const obj = Object.create(null) as Record<string, unknown>;
    expect(() => setNestedValue(obj, 'a[b][c][d]', 'deep', 2)).toThrow('depth');
  });
});

describe('parseUrlEncoded utility', () => {
  it('should parse simple key-value pairs', () => {
    const result = parseUrlEncoded('a=1&b=2');
    expect(result).toEqual({ a: '1', b: '2' });
    expect(parseUrlEncoded('')).toEqual({});
  });

  it('should respect parameterLimit', () => {
    const pairs = Array.from({ length: 5 }, (_, i) => `k${i}=v${i}`).join('&');
    expect(() => parseUrlEncoded(pairs, true, 3)).toThrow();
  });

  it('should parse nested values in extended mode', () => {
    const result = parseUrlEncoded('user[name]=John&user[age]=30', true);
    expect(result).toEqual({ user: { name: 'John', age: '30' } });
    expect(parseUrlEncoded('user[name]=John', false)).toEqual({ 'user[name]': 'John' });
  });

});

describe('Body re-parsing guard', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should skip JSON parsing if body already set', async () => {
    const jsonCtx = createMockContext('POST', 'application/json', '{"new":"data"}');
    jsonCtx.body = { existing: 'data' };
    await json()(jsonCtx, next);
    expect(jsonCtx.body).toEqual({ existing: 'data' });

    const formCtx = createMockContext('POST', 'application/x-www-form-urlencoded', 'new=data');
    formCtx.body = { existing: 'data' };
    await urlencoded()(formCtx, next);
    expect(formCtx.body).toEqual({ existing: 'data' });

    const textCtx = createMockContext('POST', 'text/plain', 'new text');
    textCtx.body = 'existing text';
    await text()(textCtx, next);
    expect(textCtx.body).toBe('existing text');

    const rawCtx = createMockContext('POST', 'application/octet-stream', 'new binary');
    rawCtx.body = Buffer.from('existing');
    await raw()(rawCtx, next);
    expect(rawCtx.body).toEqual(Buffer.from('existing'));

    expect(next).toHaveBeenCalledTimes(4);
  });

  it('should still parse if body is null (explicitly cleared)', async () => {
    const ctx = createMockContext('POST', 'application/json', '{"data":"fresh"}');
    ctx.body = null;

    await json()(ctx, next);

    expect(ctx.body).toBeNull();
  });
});

describe('BodyParserError class', () => {
  it('should serialize to JSON correctly', () => {
    const err = new BodyParserError('test error', 400, 'INVALID_JSON');
    const serialized = err.toJSON();

    expect(serialized).toEqual({
      schema: 'nextrush.error.v1',
      error: 'INVALID_JSON',
      name: 'BodyParserError',
      message: 'test error',
      status: 400,
      code: 'INVALID_JSON',
    });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(BodyParserError);
    expect(err.name).toBe('BodyParserError');
  });

  it('should set expose=true for 4xx status codes', () => {
    const err400 = new BodyParserError('bad request', 400, 'INVALID_JSON');
    const err413 = new BodyParserError('too large', 413, 'ENTITY_TOO_LARGE');
    const err422 = new BodyParserError('invalid', 422, 'INVALID_PARAMETER');

    expect(err400.expose).toBe(true);
    expect(err413.expose).toBe(true);
    expect(err422.expose).toBe(true);
    expect(new BodyParserError('internal', 500, 'BODY_READ_ERROR').expose).toBe(false);
  });

  it('should preserve message in stack trace', () => {
    const err = new BodyParserError('specific error message', 400, 'INVALID_JSON');

    expect(err.stack).toContain('specific error message');
  });
});

describe('JSON BOM handling', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('strips a leading UTF-8 BOM so BOM-prefixed JSON parses (runtime-agnostic decode)', async () => {
    const jsonStr = '{"name":"John"}';
    const bom = '\uFEFF';
    const bodyWithBom = bom + jsonStr;
    const encoded = new TextEncoder().encode(bodyWithBom);

    const ctx = {
      method: 'POST',
      path: '/',
      headers: {
        'content-type': 'application/json',
        'content-length': String(encoded.byteLength),
      },
      bodySource: {
        async text() {
          return bodyWithBom;
        },
        async buffer() {
          return encoded;
        },
        async json() {
          return JSON.parse(jsonStr);
        },
        get consumed() {
          return false;
        },
        get contentLength() {
          return encoded.byteLength;
        },
        get contentType() {
          return 'application/json';
        },
      },
    } as unknown as MockContext;

    await expect(json()(ctx, next)).resolves.toBeUndefined();
    expect(ctx.body).toEqual({ name: 'John' });
  });
});

describe('Combined parser edge cases', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should pass through when all parsers are disabled', async () => {
    const middleware = bodyParser({
      json: false,
      urlencoded: false,
      text: false,
      raw: false,
    });

    const ctx = createMockContext('POST', 'application/json', '{"name":"John"}');
    await middleware(ctx, next);

    expect(ctx.body).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

});

describe('Raw parser edge cases', () => {
  let next: ReturnType<typeof vi.fn<Next>>;

  beforeEach(() => {
    next = vi.fn<Next>().mockResolvedValue(undefined);
  });

  it('should handle empty body as empty buffer', async () => {
    const ctx = createMockContext('POST', 'application/octet-stream', '');
    await raw()(ctx, next);

    expect(ctx.body).toBeInstanceOf(Buffer);
    expect((ctx.body as Buffer).length).toBe(0);
    expect(next).toHaveBeenCalledOnce();
  });

  it('should always set rawBody on context', async () => {
    const ctx = createMockContext(
      'POST',
      'application/octet-stream',
      Buffer.from([0x00, 0x01, 0x02])
    );

    await raw()(ctx, next);

    expect(ctx.rawBody).toEqual(Buffer.from([0x00, 0x01, 0x02]));
    expect(ctx.body).toEqual(Buffer.from([0x00, 0x01, 0x02]));
    expect(ctx.rawBody).toEqual(ctx.body);
  });
});

describe('Exact error, limit, charset and prototype contracts', () => {
  async function errorOf(promise: unknown): Promise<BodyParserError> {
    try {
      await promise;
    } catch (err) {
      return err as BodyParserError;
    }
    throw new Error('expected rejection');
  }

  function errorShape(err: BodyParserError): [string, number, string, string, boolean] {
    return [err.name, err.status, err.code, err.message, err.expose];
  }

  it('reports oversized bodies with exact 413 shapes (Content-Length and streaming)', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const byHeader = await errorOf(json({ limit: 100 })(createMockContext('POST', 'application/json', '{}', 999999), next));
    expect(errorShape(byHeader)).toEqual(['BodyParserError', 413, 'ENTITY_TOO_LARGE', 'Request body too large (999999 bytes exceeds 100 byte limit)', true]);
    const streamedCtx = createMockContext('POST', 'application/json', `{"data":"${'x'.repeat(200)}"}`);
    delete streamedCtx.headers['content-length'];
    const streamed = await errorOf(json({ limit: 100 })(streamedCtx, next));
    expect(errorShape(streamed)).toEqual(['BodyParserError', 413, 'ENTITY_TOO_LARGE', 'Request body too large (exceeds 100 byte limit)', true]);
    expect(next).not.toHaveBeenCalled();
  });

  it('reports malformed JSON and strict primitives with exact 400 shapes', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const malformed = await errorOf(json()(createMockContext('POST', 'application/json', '{invalid}'), next));
    expect(errorShape(malformed)).toEqual(['BodyParserError', 400, 'INVALID_JSON', 'Invalid JSON', true]);
    expect(typeof (malformed as { cause?: unknown }).cause).toBe('string');
    for (const body of ['"just a string"', '42', 'true', 'null']) {
      const err = await errorOf(json({ strict: true })(createMockContext('POST', 'application/json', body), next));
      expect(errorShape(err)).toEqual(['BodyParserError', 400, 'STRICT_MODE_VIOLATION', 'Request body must be a JSON object or array in strict mode', true]);
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('passes at-limit bodies and fails limit+1 with exact received byte counts', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const atLimit = createMockContext('POST', 'application/json', '{"a":1}');
    await json({ limit: 7 })(atLimit, next);
    expect(atLimit.body).toEqual({ a: 1 });
    expect(next).toHaveBeenCalledTimes(1);

    const overLimit = createMockContext('POST', 'application/json', '{"a":1}');
    const err = await errorOf(json({ limit: 6 })(overLimit, next));
    expect(errorShape(err)).toEqual(['BodyParserError', 413, 'ENTITY_TOO_LARGE', 'Request body too large (7 bytes exceeds 6 byte limit)', true]);
    expect(next).toHaveBeenCalledTimes(1);

    const textAtLimit = createMockContext('POST', 'text/plain', 'hello');
    await text({ limit: 5 })(textAtLimit, next);
    expect(textAtLimit.body).toBe('hello');

    const textOver = createMockContext('POST', 'text/plain', 'hello');
    const textErr = await errorOf(text({ limit: 4 })(textOver, next));
    expect(textErr.message).toBe('Request body too large (5 bytes exceeds 4 byte limit)');
    expect([textErr.status, textErr.code]).toEqual([413, 'ENTITY_TOO_LARGE']);
  });

  it('passes at parameterLimit and fails limit+1 with exact TOO_MANY_PARAMETERS shape', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const atLimit = createMockContext('POST', 'application/x-www-form-urlencoded', 'a=1&b=2&c=3');
    await urlencoded({ parameterLimit: 3 })(atLimit, next);
    expect(atLimit.body).toEqual({ a: '1', b: '2', c: '3' });
    expect(next).toHaveBeenCalledTimes(1);

    const over = createMockContext('POST', 'application/x-www-form-urlencoded', 'a=1&b=2&c=3&d=4');
    const err = await errorOf(urlencoded({ parameterLimit: 3 })(over, next));
    expect(errorShape(err)).toEqual(['BodyParserError', 413, 'TOO_MANY_PARAMETERS', 'Too many parameters (4 exceeds 3 limit)', true]);
  });

  it('decodes utf-16le text and falls back to utf-8 for unsupported charsets exactly', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const utf16 = createMockContext(
      'POST',
      'text/plain; charset=utf-16le',
      Buffer.from('héllo', 'utf16le'),
    );
    await text()(utf16, next);
    expect(utf16.body).toBe('héllo');

    const unsupported = createMockContext('POST', 'text/plain; charset=cp500', 'hello');
    await text()(unsupported, next);
    expect(unsupported.body).toBe('hello');
    expect(next).toHaveBeenCalledTimes(2);

    const jsonLatinDeclared = createMockContext(
      'POST',
      'application/json; charset=iso-8859-1',
      JSON.stringify({ name: 'café' }),
    );
    await json()(jsonLatinDeclared, next);
    expect(jsonLatinDeclared.body).toEqual({ name: 'café' });
  });

  it('rejects unicode-escaped prototype smuggling at any depth (seeded hostile property)', async () => {
    const escapedKeys = ['\\u005f\\u005fproto\\u005f\\u005f', '\\u0063onstructor', 'cons\\u0074ructor', '\\u0070rototype', '_\\u005fproto__'];
    const beforeProto = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));
    await fc.assert(
      fc.property(fc.constantFrom(...escapedKeys), fc.nat({ max: 4 }), fc.string({ maxLength: 16 }), async (key, depth, safe) => {
        let payload = `{"${key}":{"polluted":true}}`;
        for (let i = 0; i < depth; i++) payload = i % 2 === 0 ? `{"nested":${payload}}` : `[${payload}]`;
        if (depth === 0 && safe.length > 0) payload = payload.replace('{', `{"safe":${JSON.stringify(safe)},`);
        const next = vi.fn().mockResolvedValue(undefined);
        const err = await errorOf(json()(createMockContext('POST', 'application/json', payload), next));
        expect([err.status, err.code, err.message]).toEqual([400, 'INVALID_JSON', 'Invalid JSON']);
        expect((err as { cause?: unknown }).cause).toBe('Forbidden prototype key in escaped JSON property');
        expect(next).not.toHaveBeenCalled();
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      }),
      { seed: 20261214, numRuns: 100 },
    );
    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(beforeProto);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('rejects uppercase hex escapes and raw prototype keys paired with unrelated escapes while allowing harmless escapes', async () => {
    const blockedPayloads = [
      '{"\\u005f_proto__":{"polluted":true}}',
      '{"\\u005F_proto__":{"polluted":true}}',
      '{"\\u0063onstructor":{"prototype":{"polluted":true}}}',
      '{"\\u0070rototype":{"polluted":true}}',
      '{"__proto__":{"polluted":true},"note":"\\u4e2d"}',
      '{"__proto__":{"polluted":true},"note":"a\\"b"}',
    ];
    for (const payload of blockedPayloads) {
      const next = vi.fn().mockResolvedValue(undefined);
      const err = await errorOf(json()(createMockContext('POST', 'application/json', payload), next));
      expect([err.status, err.code, err.message]).toEqual([400, 'INVALID_JSON', 'Invalid JSON']);
      expect((err as { cause?: unknown }).cause).toBe('Forbidden prototype key in escaped JSON property');
      expect(next).not.toHaveBeenCalled();
    }

    const benignUnicode = createMockContext('POST', 'application/json', '{"note":"\\u0041","ok":true}');
    const nextUnicode = vi.fn().mockResolvedValue(undefined);
    await json()(benignUnicode, nextUnicode);
    expect(benignUnicode.body).toEqual({ note: 'A', ok: true });
    expect(nextUnicode).toHaveBeenCalledTimes(1);

    const benignQuote = createMockContext('POST', 'application/json', '{"note":"a\\"b","ok":true}');
    const nextQuote = vi.fn().mockResolvedValue(undefined);
    await json()(benignQuote, nextQuote);
    expect(benignQuote.body).toEqual({ note: 'a"b', ok: true });
    expect(nextQuote).toHaveBeenCalledTimes(1);
  });

  it('allows flat object arrays exceeding maxDepth element count while rejecting truly nested arrays', async () => {
    const flat33 = JSON.stringify(Array.from({ length: 33 }, () => ({})));
    const ctx33 = createMockContext('POST', 'application/json', flat33);
    const next33 = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: 32 })(ctx33, next33);
    expect(ctx33.body).toHaveLength(33);
    expect(next33).toHaveBeenCalledTimes(1);

    const flat65 = JSON.stringify(Array.from({ length: 65 }, () => ({})));
    const ctx65 = createMockContext('POST', 'application/json', flat65);
    const next65 = vi.fn().mockResolvedValue(undefined);
    await json()(ctx65, next65);
    expect(ctx65.body).toHaveLength(65);
    expect(next65).toHaveBeenCalledTimes(1);

    const flat100 = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: i })));
    const ctx100 = createMockContext('POST', 'application/json', flat100);
    const next100 = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: 32 })(ctx100, next100);
    expect(ctx100.body).toHaveLength(100);
    expect(next100).toHaveBeenCalledTimes(1);

    const nested33 = '['.repeat(33) + ']'.repeat(33);
    const nextNested = vi.fn().mockResolvedValue(undefined);
    const nestedErr = await errorOf(json({ maxDepth: 32 })(createMockContext('POST', 'application/json', nested33), nextNested));
    expect([nestedErr.status, nestedErr.code]).toEqual([400, 'JSON_DEPTH_EXCEEDED']);
    expect(nextNested).not.toHaveBeenCalled();

    const quoteMasked = '{"a":"' + '}'.repeat(80) + '","b":' + '['.repeat(33) + '1' + ']'.repeat(33) + '}';
    const nextMasked = vi.fn().mockResolvedValue(undefined);
    const maskedErr = await errorOf(json({ maxDepth: 32 })(createMockContext('POST', 'application/json', quoteMasked), nextMasked));
    expect([maskedErr.status, maskedErr.code]).toEqual([400, 'JSON_DEPTH_EXCEEDED']);
    expect(nextMasked).not.toHaveBeenCalled();
  });

  it('parses 50k-char hostile bodies within 100ms under CI coverage (ReDoS/DoS bound)', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const bigString = `{"v":"${'a'.repeat(50_000)}"}`;
    const t0 = performance.now();
    const ctx = createMockContext('POST', 'application/json', bigString);
    await json({ limit: 1_000_000 })(ctx, next);
    expect(performance.now() - t0).toBeLessThan(100);
    expect((ctx.body as { v: string }).v).toHaveLength(50_000);

    const brackets = '['.repeat(50_000);
    const t1 = performance.now();
    const err = await errorOf(json()(createMockContext('POST', 'application/json', brackets), next));
    expect(performance.now() - t1).toBeLessThan(100);
    expect([err.status, err.code]).toEqual([400, 'JSON_DEPTH_EXCEEDED']);
  });

  it('round-trips arbitrary JSON bodies against the JSON.parse oracle (seeded property)', async () => {
    const capped = fc.jsonValue({ maxDepth: 4 }).filter((value) => {
      const serialized = JSON.stringify(value);
      if (serialized.length > 512) return false;
      if (
        serialized.includes('__proto__') ||
        serialized.includes('"constructor"') ||
        serialized.includes('"prototype"')
      ) {
        return false;
      }
      if (new TextDecoder().decode(new TextEncoder().encode(serialized)) !== serialized) {
        return false;
      }
      return JSON.stringify(JSON.parse(serialized)) === serialized;
    });
    await fc.assert(
      fc.property(capped, async (value) => {
        const serialized = JSON.stringify(value) as string;
        const ctx = createMockContext('POST', 'application/json', serialized);
        const next = vi.fn().mockResolvedValue(undefined);
        await json({ strict: false, limit: 4096 })(ctx, next);
        expect(ctx.body).toEqual(JSON.parse(serialized));
        expect(JSON.stringify(ctx.body)).toBe(serialized);
        expect(next).toHaveBeenCalledTimes(1);
      }),
      { seed: 20261214, numRuns: 100 },
    );
  });
});

describe('Exact app.fetch boundary contracts', () => {
  function errorFields(body: Record<string, unknown>): Record<string, unknown> {
    return {
      schema: body.schema,
      error: body.error,
      code: body.code,
      message: body.message,
      status: body.status,
    };
  }

  it('serves parsed JSON and exact error bodies over app.fetch', async () => {
    const app = createApp({ router: createRouter() });
    app.use(bodyParser({ json: { limit: 6 } }));
    app.post('/echo', (ctx) => {
      ctx.json({ body: ctx.body ?? null });
    });
    await app.ready();

    const ok = await dispatchTestRequest(app,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      }),
    );
    expect(ok.status).toBe(413);
    expect(errorFields((await ok.json()) as Record<string, unknown>)).toEqual({ schema: 'nextrush.error.v1', error: 'BodyParserError', code: 'ENTITY_TOO_LARGE', message: 'Request body too large (exceeds 6 byte limit)', status: 413 });

    await app.close();

    const app2 = createApp({ router: createRouter() });
    app2.use(bodyParser());
    app2.post('/echo', (ctx) => {
      ctx.json({ body: ctx.body ?? null });
    });
    await app2.ready();

    const parsed = await dispatchTestRequest(app2,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      }),
    );
    expect(parsed.status).toBe(200);
    expect(await parsed.text()).toBe('{"body":{"a":1}}');

    const malformed = await dispatchTestRequest(app2,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid}',
      }),
    );
    expect(malformed.status).toBe(400);
    const malformedBody = (await malformed.json()) as Record<string, unknown>;
    expect(errorFields(malformedBody)).toEqual({ schema: 'nextrush.error.v1', error: 'BodyParserError', code: 'INVALID_JSON', message: 'Invalid JSON', status: 400 });
    const causeChain = malformedBody.causeChain as { relation: string }[];
    expect(causeChain).toHaveLength(1);
    expect(causeChain[0]?.relation).toBe('root');

    const wrongType = await dispatchTestRequest(app2,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'hi',
      }),
    );
    expect(wrongType.status).toBe(200);
    expect(await wrongType.text()).toBe('{"body":null}');

    const multipart = await dispatchTestRequest(app2,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'multipart/form-data; boundary=x' },
        body: 'hi',
      }),
    );
    expect(multipart.status).toBe(415);
    expect(errorFields((await multipart.json()) as Record<string, unknown>)).toEqual({ schema: 'nextrush.error.v1', error: 'BodyParserError', code: 'UNSUPPORTED_CONTENT_TYPE', message: 'Unsupported content type: "multipart/form-data". Use a dedicated multipart parser package for file uploads', status: 415 });

    await app2.close();
  });

  it('keeps 50 concurrent interleaved JSON bodies exact over app.fetch', async () => {
    const app = createApp({ router: createRouter() });
    app.use(bodyParser());
    app.post('/echo', async (ctx) => {
      const body = ctx.body as { id: number };
      await new Promise<void>((r) => setTimeout(r, body.id % 5));
      ctx.json({ id: body.id, doubled: body.id * 2 });
    });
    await app.ready();
    const responses = await Promise.all(
      Array.from({ length: 50 }, async (_, id) =>
        dispatchTestRequest(app,
          new Request('http://localhost/echo', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id }),
          }),
        ),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array.from({ length: 50 }, () => 200));
    const bodies = await Promise.all(responses.map(async (r) => r.json()));
    expect(bodies).toEqual(Array.from({ length: 50 }, (_, id) => ({ id, doubled: id * 2 })));
    await app.close();
  });
});
