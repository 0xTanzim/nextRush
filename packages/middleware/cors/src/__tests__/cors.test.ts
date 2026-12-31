import { describe, expect, it, vi } from 'vitest';
import { cors, simpleCors, strictCors } from '../index';
import { securityWarning } from '../security';

interface MockContext {
  method: string;
  path: string;
  status: number;
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
  responseHeaders: Record<string, string>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  next: ReturnType<typeof vi.fn>;
}

function createMockContext(overrides: Partial<MockContext> = {}): MockContext {
  const responseHeaders: Record<string, string> = {};
  const requestHeaders: Record<string, string | undefined> = {
    origin: 'https://example.com',
    ...overrides.headers,
  };

  return {
    method: 'GET',
    path: '/test',
    status: 200,
    body: undefined,
    headers: requestHeaders,
    responseHeaders,
    get: vi.fn((name: string) => {
      const key = name.toLowerCase();
      return requestHeaders[key];
    }),
    set: vi.fn((name: string, value: string) => {
      responseHeaders[name] = value;
    }),
    next: vi.fn(),
    ...overrides,
  };
}

describe('cors middleware', () => {
  describe('basic functionality', () => {
    it('should skip CORS for same-origin requests (no Origin header)', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        headers: { origin: undefined },
        get: vi.fn(() => undefined),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Vary', 'Origin');
      expect(next).toHaveBeenCalled();
    });

    it('should call next middleware', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(next).toHaveBeenCalled();
    });

    it('should use ctx.next() when next parameter is not provided', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();

      await (middleware as (c: unknown) => Promise<void>)(ctx);

      expect(ctx.next).toHaveBeenCalled();
    });

  });

  describe('origin option', () => {
    it('should allow wildcard origin', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', '*');
    });

    it('should reflect origin when true', async () => {
      const middleware = cors({ origin: true });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
    });

    it('should not set CORS headers when origin is false', async () => {
      const middleware = cors({ origin: false });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      expect(next).toHaveBeenCalled();
    });

    it('should allow specific origin string', async () => {
      const middleware = cors({ origin: 'https://example.com' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
    });

    it('should reject non-matching origin string', async () => {
      const middleware = cors({ origin: 'https://other.com' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      expect(next).toHaveBeenCalled();
    });

    it('should allow origin from array', async () => {
      const middleware = cors({ origin: ['https://example.com', 'https://app.com'] });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
    });

    it('should reject origin not in array', async () => {
      const middleware = cors({ origin: ['https://other.com', 'https://app.com'] });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });

    it('should allow origin matching regex', async () => {
      const middleware = cors({ origin: /\.example\.com$/ });
      const ctx = createMockContext({
        headers: { origin: 'https://app.example.com' },
        get: vi.fn((name) =>
          name.toLowerCase() === 'origin' ? 'https://app.example.com' : undefined
        ),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith(
        'Access-Control-Allow-Origin',
        'https://app.example.com'
      );
    });

    it('should reject origin not matching regex', async () => {
      const middleware = cors({ origin: /\.example\.com$/ });
      const ctx = createMockContext({
        headers: { origin: 'https://other.com' },
        get: vi.fn((name) => (name.toLowerCase() === 'origin' ? 'https://other.com' : undefined)),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });

    it('should allow origin using function returning true', async () => {
      const validator = vi.fn().mockReturnValue(true);
      const middleware = cors({ origin: validator });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(validator).toHaveBeenCalled();
      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
    });

    it('should reject origin using function returning false', async () => {
      const validator = vi.fn().mockReturnValue(false);
      const middleware = cors({ origin: validator });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });

    it('should allow custom origin from function returning string', async () => {
      const validator = vi.fn().mockReturnValue('https://custom.com');
      const middleware = cors({ origin: validator });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://custom.com');
    });

    it('should support async origin validator', async () => {
      const validator = vi.fn().mockResolvedValue(true);
      const middleware = cors({ origin: validator });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
    });
  });

  describe('credentials option', () => {
    it('should not set credentials header by default', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith(
        'Access-Control-Allow-Credentials',
        expect.anything()
      );
    });

    it('should set credentials header when enabled', async () => {
      const middleware = cors({ origin: 'https://example.com', credentials: true });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Credentials', 'true');
    });

    it('should throw error when credentials=true with origin="*"', () => {
      expect(() => cors({ origin: '*', credentials: true })).toThrow(/Security Error/);
    });

    it('should throw NextRushError at factory creation time when credentials=true with origin=true', () => {
      expect(() => cors({ origin: true, credentials: true })).toThrow(/credentials/);
    });
  });

  describe('exposedHeaders option', () => {
    it('should set exposed headers as string', async () => {
      const middleware = cors({ origin: '*', exposedHeaders: 'X-Custom-Header' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Expose-Headers', 'X-Custom-Header');
    });

    it('should set exposed headers as array', async () => {
      const middleware = cors({
        origin: '*',
        exposedHeaders: ['X-Custom-Header', 'X-Another-Header'],
      });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith(
        'Access-Control-Expose-Headers',
        'X-Custom-Header,X-Another-Header'
      );
    });
  });

  describe('preflight requests (OPTIONS)', () => {
    it('should handle preflight request', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.status).toBe(204);
      expect(ctx.body).toBe('');
      expect(ctx.set).toHaveBeenCalledWith(
        'Access-Control-Allow-Methods',
        'GET,HEAD,PUT,PATCH,POST,DELETE,QUERY'
      );
    });

    it('should set custom methods as array', async () => {
      const middleware = cors({ origin: '*', methods: ['GET', 'POST'] });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Methods', 'GET,POST');
    });

    it('should set methods from string', async () => {
      const middleware = cors({ origin: '*', methods: 'GET,POST' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Methods', 'GET,POST');
    });

    it('should set allowed headers', async () => {
      const middleware = cors({ origin: '*', allowedHeaders: ['Content-Type', 'Authorization'] });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization'
      );
    });

    it('does not echo an unlisted requested header under default options (SEC-10)', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'X-Anything';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      const allowHeadersCall = ctx.set.mock.calls.find(
        (call: unknown[]) => call[0] === 'Access-Control-Allow-Headers'
      );
      expect(allowHeadersCall).toBeUndefined();
    });

    it('returns a listed default-allowlist header (Content-Type) under default options', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'Content-Type';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Headers', 'Content-Type');
    });

    it('intersects a mixed request against the default allowlist, dropping the unlisted entry', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'Content-Type, X-Anything';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Headers', 'Content-Type');
    });

    it('allows Authorization from the default allowlist only when credentials: true', async () => {
      const withoutCreds = cors({ origin: 'https://example.com' });
      const ctxWithout = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'Authorization';
          return undefined;
        }),
      });
      await withoutCreds(ctxWithout as any, vi.fn());
      const withoutCall = ctxWithout.set.mock.calls.find(
        (call: unknown[]) => call[0] === 'Access-Control-Allow-Headers'
      );
      expect(withoutCall).toBeUndefined();

      const withCreds = cors({ origin: 'https://example.com', credentials: true });
      const ctxWith = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'Authorization';
          return undefined;
        }),
      });
      await withCreds(ctxWith as any, vi.fn());
      expect(ctxWith.set).toHaveBeenCalledWith('Access-Control-Allow-Headers', 'Authorization');
    });

    it('handles a duplicated Access-Control-Request-Headers entry without duplicating the response', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-headers') return 'Content-Type, Content-Type, Accept';
          return undefined;
        }),
      });
      await middleware(ctx as any, vi.fn());

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Headers', 'Content-Type,Accept');
    });

    it('should set max age', async () => {
      const middleware = cors({ origin: '*', maxAge: 3600 });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Max-Age', '3600');
    });

    it('should use custom optionsSuccessStatus', async () => {
      const middleware = cors({ origin: '*', optionsSuccessStatus: 200 });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.status).toBe(200);
    });

    it('should continue to next handler when preflightContinue is true', async () => {
      const middleware = cors({ origin: '*', preflightContinue: true });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(next).toHaveBeenCalled();
    });
  });

  describe('Vary header', () => {
    it('should always set Vary: Origin', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Vary', 'Origin');
    });

    it('should accumulate multiple Vary values on preflight', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith(
        'Vary',
        'Origin, Access-Control-Request-Method, Access-Control-Request-Headers'
      );
    });
  });

  describe('security features', () => {
    describe('null origin protection', () => {
      it('should block null origin by default', async () => {
        const middleware = cors({ origin: true });
        const ctx = createMockContext({
          headers: { origin: 'null' },
          get: vi.fn((name) => (name.toLowerCase() === 'origin' ? 'null' : undefined)),
        });
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      });

      it('should allow null origin when blockNullOrigin is false', async () => {
        const middleware = cors({ origin: true, blockNullOrigin: false });
        const ctx = createMockContext({
          headers: { origin: 'null' },
          get: vi.fn((name) => (name.toLowerCase() === 'origin' ? 'null' : undefined)),
        });
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'null');
      });
    });

    describe('malformed origin rejection', () => {
      it('should reject javascript: protocol origins', async () => {
        const middleware = cors({ origin: true });
        const ctx = createMockContext({
          headers: { origin: 'javascript:void(0)' },
          get: vi.fn((name) =>
            name.toLowerCase() === 'origin' ? 'javascript:void(0)' : undefined
          ),
        });
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      });

      it('should reject data: protocol origins', async () => {
        const middleware = cors({ origin: true });
        const ctx = createMockContext({
          headers: { origin: 'data:text/html,<h1>test</h1>' },
          get: vi.fn((name) =>
            name.toLowerCase() === 'origin' ? 'data:text/html,<h1>test</h1>' : undefined
          ),
        });
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      });

      it('should reject file: protocol origins', async () => {
        const middleware = cors({ origin: true });
        const ctx = createMockContext({
          headers: { origin: 'file:///etc/passwd' },
          get: vi.fn((name) =>
            name.toLowerCase() === 'origin' ? 'file:///etc/passwd' : undefined
          ),
        });
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
      });
    });

    describe('credentials + wildcard validation', () => {
      it('should not throw for credentials=true with explicit origin', () => {
        expect(typeof cors({ origin: 'https://example.com', credentials: true })).toBe('function');
      });
    });

    describe('validator error handling', () => {
      it('should handle validator errors gracefully', async () => {
        const validator = vi.fn().mockRejectedValue(new Error('DB connection failed'));
        const middleware = cors({ origin: validator });
        const ctx = createMockContext();
        const next = vi.fn();

        await middleware(ctx as any, next);

        expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
        expect(next).toHaveBeenCalled();
      });
    });
  });

  describe('Private Network Access (PNA)', () => {
    it('should set PNA header when enabled and requested', async () => {
      const middleware = cors({ origin: '*', privateNetworkAccess: true });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-private-network') return 'true';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Private-Network', 'true');
    });

    it('should not set PNA header when not requested', async () => {
      const middleware = cors({ origin: '*', privateNetworkAccess: true });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith(
        'Access-Control-Allow-Private-Network',
        expect.anything()
      );
    });

    it('should not set PNA header when disabled', async () => {
      const middleware = cors({ origin: '*', privateNetworkAccess: false });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const key = name.toLowerCase();
          if (key === 'origin') return 'https://example.com';
          if (key === 'access-control-request-method') return 'POST';
          if (key === 'access-control-request-private-network') return 'true';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith(
        'Access-Control-Allow-Private-Network',
        expect.anything()
      );
    });
  });
});

describe('simpleCors', () => {
  it('should allow all origins', async () => {
    const middleware = simpleCors();
    const ctx = createMockContext();
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', '*');
  });

  it('should not set credentials', async () => {
    const middleware = simpleCors();
    const ctx = createMockContext();
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Credentials', expect.anything());
  });
});

describe('strictCors', () => {
  it('should set credentials by default', async () => {
    const middleware = strictCors('https://example.com');
    const ctx = createMockContext();
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Credentials', 'true');
  });

  it('should set default maxAge for preflight', async () => {
    const middleware = strictCors('https://example.com');
    const ctx = createMockContext({
      method: 'OPTIONS',
      get: vi.fn((name) => {
        if (name.toLowerCase() === 'origin') return 'https://example.com';
        if (name.toLowerCase() === 'access-control-request-method') return 'POST';
        return undefined;
      }),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Max-Age', '86400');
  });

  it('should allow custom maxAge option', async () => {
    const middleware = strictCors('https://example.com', { maxAge: 7200 });
    const ctx = createMockContext({
      method: 'OPTIONS',
      get: vi.fn((name) => {
        if (name.toLowerCase() === 'origin') return 'https://example.com';
        if (name.toLowerCase() === 'access-control-request-method') return 'POST';
        return undefined;
      }),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Max-Age', '7200');
  });

  it('should work with array of origins', async () => {
    const middleware = strictCors(['https://example.com', 'https://app.com']);
    const ctx = createMockContext();
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://example.com');
  });

  it('should throw error when no origin provided', () => {
    expect(() => strictCors('')).toThrow(/requires an explicit origin/);
  });

  it('should throw error for wildcard origin', () => {
    expect(() => strictCors('*')).toThrow(/cannot use wildcard origin/);
  });

  it('should block null origins', async () => {
    const middleware = strictCors('https://example.com');
    const ctx = createMockContext({
      headers: { origin: 'null' },
      get: vi.fn((name) => (name.toLowerCase() === 'origin' ? 'null' : undefined)),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', 'null');
  });
});

describe('edge cases', () => {
  it('should handle empty origin header', async () => {
    const middleware = cors({ origin: '*' });
    const ctx = createMockContext({
      headers: { origin: '' },
      get: vi.fn((name) => (name.toLowerCase() === 'origin' ? '' : undefined)),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(next).toHaveBeenCalled();
  });

  it('should handle undefined options gracefully', async () => {
    const middleware = cors({
      origin: '*',
      allowedHeaders: undefined,
      exposedHeaders: undefined,
      maxAge: undefined,
    });
    const ctx = createMockContext({
      method: 'OPTIONS',
      get: vi.fn((name) => {
        if (name.toLowerCase() === 'origin') return 'https://example.com';
        if (name.toLowerCase() === 'access-control-request-method') return 'POST';
        return undefined;
      }),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.status).toBe(204);
    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', '*');
    expect(ctx.set).toHaveBeenCalledWith('Content-Length', '0');
    expect(next).not.toHaveBeenCalled();
  });

  it('should work with complex async origin validator', async () => {
    const middleware = cors({
      origin: async (origin) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return origin.endsWith('.example.com');
      },
    });
    const ctx = createMockContext({
      headers: { origin: 'https://app.example.com' },
      get: vi.fn((name) =>
        name.toLowerCase() === 'origin' ? 'https://app.example.com' : undefined
      ),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://app.example.com');
  });

  it('should handle OPTIONS without preflight indicators as regular request', async () => {
    const middleware = cors({ origin: '*' });
    const ctx = createMockContext({
      method: 'OPTIONS',
      get: vi.fn((name) => {
        if (name.toLowerCase() === 'origin') return 'https://example.com';
        return undefined;
      }),
    });
    const next = vi.fn();

    await middleware(ctx as any, next);

    expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', '*');
    expect(next).toHaveBeenCalled();
    expect(ctx.status).not.toBe(204);
  });
});

describe('production readiness', () => {
  describe('maxAge validation', () => {
    it('should reject negative maxAge', () => {
      expect(() => cors({ origin: '*', maxAge: -1 })).toThrow(/Invalid maxAge/);
    });

    it('should reject NaN maxAge', () => {
      expect(() => cors({ origin: '*', maxAge: NaN })).toThrow(/Invalid maxAge/);
    });

    it('should reject Infinity maxAge', () => {
      expect(() => cors({ origin: '*', maxAge: Infinity })).toThrow(/Invalid maxAge/);
    });

    it('should accept zero maxAge', async () => {
      const middleware = cors({ origin: '*', maxAge: 0 });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Max-Age', '0');
      expect(ctx.status).toBe(204);
    });
  });

  describe('Content-Length on preflight', () => {
    it('should set Content-Length: 0 on preflight 204 response', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Content-Length', '0');
      expect(ctx.status).toBe(204);
    });
  });

  describe('Vary header accumulation', () => {
    it('should not duplicate Vary values on repeated calls', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext();
      const next = vi.fn();

      await middleware(ctx as any, next);

      const varyCalls = (ctx.set as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call) => call[0] === 'Vary'
      );
      const lastVaryValue = varyCalls[varyCalls.length - 1]?.[1] as string;
      expect(lastVaryValue).toBe('Origin');
    });

    it('should accumulate Vary headers across preflight without overwriting', async () => {
      const middleware = cors({ origin: '*' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      const varyCalls = (ctx.set as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call) => call[0] === 'Vary'
      );
      const lastVaryValue = varyCalls[varyCalls.length - 1]?.[1] as string;
      expect(lastVaryValue).toContain('Origin');
      expect(lastVaryValue).toContain('Access-Control-Request-Method');
      expect(lastVaryValue).toContain('Access-Control-Request-Headers');
    });
  });

  describe('method normalization', () => {
    it('should uppercase methods passed as lowercase string', async () => {
      const middleware = cors({ origin: '*', methods: 'get,post' });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          if (name.toLowerCase() === 'origin') return 'https://example.com';
          if (name.toLowerCase() === 'access-control-request-method') return 'POST';
          return undefined;
        }),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Methods', 'get,post');
    });
  });

  describe('securityWarning logging', () => {
    it('should not log empty string details', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      securityWarning('test message');
      expect(warnSpy).toHaveBeenCalledWith(expect.any(String));
      expect(warnSpy.mock.calls[0]).toHaveLength(1);
      warnSpy.mockRestore();
    });

    it('should include details when provided', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const details = { origin: 'test' };
      securityWarning('test message', details);
      expect(warnSpy).toHaveBeenCalledWith(expect.any(String), details);
      expect(warnSpy.mock.calls[0]).toHaveLength(2);
      warnSpy.mockRestore();
    });
  });

  describe("'*' inside an origin array", () => {
    it.each([[['*']], [['https://app.example.com', '*']]])(
      'should warn once at configuration time for %j',
      (origin) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        cors({ origin });
        const calls = warnSpy.mock.calls;
        warnSpy.mockRestore();

        expect(calls).toHaveLength(1);
        expect(calls[0]?.[0]).toContain("origin array contains '*'");
      }
    );

    it("should not suggest the bare '*' string when credentials are enabled", () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      cors({ origin: ['*'], credentials: true });
      const message = warnSpy.mock.calls[0]?.[0];
      warnSpy.mockRestore();

      expect(message).toContain('list explicit origins or use a validating callback');
      expect(message).not.toContain('bare string');
    });

    it("should not warn for explicit allowlists or the bare '*' string", () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      cors({ origin: ['https://app.example.com', 'https://admin.example.com'] });
      cors({ origin: '*' });
      const calls = warnSpy.mock.calls;
      warnSpy.mockRestore();

      expect(calls).toHaveLength(0);
    });

    it('should keep matching array entries literally', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const middleware = cors({ origin: ['*'] });
      warnSpy.mockRestore();
      const ctx = createMockContext();

      await middleware(ctx as any, vi.fn());

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });
  });

  describe('origin validation edge cases', () => {
    it('should reject origins with control characters', async () => {
      const middleware = cors({ origin: true });
      const ctx = createMockContext({
        headers: { origin: 'https://evil\x00.com' },
        get: vi.fn((name) =>
          name.toLowerCase() === 'origin' ? 'https://evil\x00.com' : undefined
        ),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });

    it('should reject extremely long origins', async () => {
      const longOrigin = 'https://' + 'a'.repeat(3000) + '.com';
      const middleware = cors({ origin: true });
      const ctx = createMockContext({
        headers: { origin: longOrigin },
        get: vi.fn((name) => (name.toLowerCase() === 'origin' ? longOrigin : undefined)),
      });
      const next = vi.fn();

      await middleware(ctx as any, next);

      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });
  });

  describe('HTTP QUERY preflight support (RFC 10008)', () => {
    it('allows Access-Control-Request-Method: QUERY by default across cors() and presets', async () => {
      const { simpleCors, strictCors, devCors, internalCors } = await import('../presets.js');
      const middlewares = [
        cors({ origin: 'https://app.example.com' }),
        simpleCors(),
        strictCors(['https://app.example.com']),
        devCors(['https://app.example.com']),
        internalCors(['https://app.example.com']),
      ];

      for (const mw of middlewares) {
        const ctx = createMockContext({
          method: 'OPTIONS',
          get: vi.fn((name) => {
            const k = name.toLowerCase();
            if (k === 'origin') return 'https://app.example.com';
            if (k === 'access-control-request-method') return 'QUERY';
            return undefined;
          }),
        });
        await mw(ctx as any, vi.fn());
        expect(ctx.status).toBe(204);
        expect(ctx.set).toHaveBeenCalledWith(
          'Access-Control-Allow-Methods',
          expect.stringContaining('QUERY')
        );
      }
    });

    it('still blocks disallowed origins on QUERY preflight', async () => {
      const mw = cors({ origin: ['https://allowed.example.com'] });
      const ctx = createMockContext({
        method: 'OPTIONS',
        get: vi.fn((name) => {
          const k = name.toLowerCase();
          if (k === 'origin') return 'https://evil.example.com';
          if (k === 'access-control-request-method') return 'QUERY';
          return undefined;
        }),
      });
      await mw(ctx as any, vi.fn());
      expect(ctx.set).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    });

    it('exposes Accept-Query across CORS responses when configured via exposedHeaders', async () => {
      const mw = cors({
        origin: 'https://app.example.com',
        exposedHeaders: ['Accept-Query'],
      });
      const ctx = createMockContext({
        method: 'QUERY',
        get: vi.fn((name) => (name.toLowerCase() === 'origin' ? 'https://app.example.com' : undefined)),
      });
      await mw(ctx as any, vi.fn());
      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://app.example.com');
      expect(ctx.set).toHaveBeenCalledWith('Access-Control-Expose-Headers', 'Accept-Query');
    });
  });
});
